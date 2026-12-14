import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { Annotation, AnnotationStatus, Feature, FeatureKind } from '../domain/types.ts';
import type { ReviewSummary } from '../domain/review.ts';

const KINDS: FeatureKind[] = ['diameter', 'radius', 'linear', 'angle', 'thread', 'gdt', 'surface-finish', 'note'];
type Filter = 'open' | 'all' | AnnotationStatus;

interface Props {
  annotations: Annotation[];
  summary: ReviewSummary;
  selectedId: string | null;
  onSelect(id: string | null): void;
  onAccept(id: string): void;
  onReject(id: string): void;
  onReopen(id: string): void;
  onCorrect(id: string, after: Feature): void;
  onPinRequest(id: string): void;
  pinningId: string | null;
}

/**
 * The review queue. Built for keyboard-first work through hundreds of items:
 * J/K to move, A to accept, R to reject, E to edit, P to pin in 3D.
 */
export function ReviewPanel(p: Props) {
  const [filter, setFilter] = useState<Filter>('open');
  const [editingId, setEditingId] = useState<string | null>(null);
  const listRef = useRef<HTMLOListElement>(null);

  const rows = useMemo(() => {
    const sorted = [...p.annotations].sort((a, b) => a.page - b.page || a.rect.y - b.rect.y || a.rect.x - b.rect.x);
    if (filter === 'all') return sorted;
    if (filter === 'open') return sorted.filter((a) => a.status === 'proposed');
    return sorted.filter((a) => a.status === filter);
  }, [p.annotations, filter]);

  const selectedIndex = rows.findIndex((a) => a.id === p.selectedId);

  // Keep the selected row in view as the user moves through the queue.
  useEffect(() => {
    if (!p.selectedId) return;
    listRef.current?.querySelector(`[data-id="${CSS.escape(p.selectedId)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [p.selectedId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
      const current = rows[selectedIndex];
      const move = (delta: number) => {
        if (!rows.length) return;
        const i = selectedIndex < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, selectedIndex + delta));
        p.onSelect(rows[i].id);
      };
      // After a decision in the "open" view the row disappears, so select the
      // one that slides into its place rather than jumping to the top.
      const advanceAfter = (id: string) => {
        const next = rows[selectedIndex + 1] ?? rows[selectedIndex - 1];
        if (filter === 'open') p.onSelect(next && next.id !== id ? next.id : null);
        else move(1);
      };
      switch (e.key.toLowerCase()) {
        case 'j': move(1); break;
        case 'k': move(-1); break;
        case 'a':
          if (current && current.status !== 'rejected') { p.onAccept(current.id); advanceAfter(current.id); }
          break;
        case 'r':
          if (current && current.status !== 'rejected') { p.onReject(current.id); advanceAfter(current.id); }
          break;
        case 'e': if (current) setEditingId(current.id); break;
        case 'p': if (current) p.onPinRequest(current.id); break;
        case 'escape': setEditingId(null); p.onSelect(null); break;
        default: return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rows, selectedIndex, filter, p]);

  const s = p.summary;
  return (
    <section className="review">
      <header className="review-head">
        <div className="stats">
          <Stat label="Open" value={s.proposed} />
          <Stat label="Accepted" value={s.accepted} />
          <Stat label="Corrected" value={s.corrected} />
          <Stat label="Rejected" value={s.rejected} />
          <Stat label="Agent precision" value={s.agentPrecision === null ? '—' : `${Math.round(s.agentPrecision * 100)}%`} />
        </div>
        <div className="filters" role="tablist">
          {(['open', 'all', 'accepted', 'corrected', 'rejected'] as Filter[]).map((f) => (
            <button key={f} role="tab" aria-selected={filter === f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
              {f}
            </button>
          ))}
        </div>
      </header>

      {rows.length === 0 ? (
        <p className="empty">
          {filter === 'open' ? 'Nothing waiting for review. Run the agent or draw a box on the drawing.' : 'No items here.'}
        </p>
      ) : (
        <ol className="rows" ref={listRef}>
          {rows.map((a) => (
            <Row
              key={a.id}
              a={a}
              selected={a.id === p.selectedId}
              editing={a.id === editingId}
              pinning={a.id === p.pinningId}
              onSelect={p.onSelect}
              onAccept={p.onAccept}
              onReject={p.onReject}
              onReopen={p.onReopen}
              onEdit={setEditingId}
              onPin={p.onPinRequest}
              onSave={(after) => { p.onCorrect(a.id, after); setEditingId(null); }}
              onCancel={() => setEditingId(null)}
            />
          ))}
        </ol>
      )}
      <footer className="hint">J/K move · A accept · R reject · E edit · P pin in 3D</footer>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="stat">
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  );
}

interface RowProps {
  a: Annotation;
  selected: boolean;
  editing: boolean;
  pinning: boolean;
  onSelect(id: string): void;
  onAccept(id: string): void;
  onReject(id: string): void;
  onReopen(id: string): void;
  onEdit(id: string): void;
  onPin(id: string): void;
  onSave(after: Feature): void;
  onCancel(): void;
}

const Row = memo(function Row(r: RowProps) {
  const { a } = r;
  return (
    <li data-id={a.id} className={`row status-${a.status}${r.selected ? ' selected' : ''}`} onClick={() => r.onSelect(a.id)}>
      <div className="row-main">
        <span className={`kind kind-${a.feature.kind}`}>{a.feature.kind}</span>
        <span className="text">{a.feature.text}</span>
        {a.confidence !== undefined && a.createdBy.type === 'agent' && (
          <span className="conf" title="Agent confidence">{Math.round(a.confidence * 100)}%</span>
        )}
        {a.pin && <span className="pin-badge" title="Pinned on 3D model">3D</span>}
      </div>
      <div className="row-meta">
        p.{a.page} · {a.createdBy.type === 'agent' ? 'agent' : 'you'} · {a.status}
        {a.feature.nominal !== undefined && ` · nominal ${a.feature.nominal}`}
        {a.feature.tolerance && ` · +${a.feature.tolerance.plus}/${a.feature.tolerance.minus}`}
        {a.feature.characteristic && ` · ${a.feature.characteristic}`}
      </div>
      {r.editing ? (
        <FeatureEditor feature={a.feature} onSave={r.onSave} onCancel={r.onCancel} />
      ) : (
        r.selected && (
          <div className="row-actions" onClick={(e) => e.stopPropagation()}>
            {a.status === 'rejected' ? (
              <button onClick={() => r.onReopen(a.id)}>Reopen</button>
            ) : (
              <>
                {a.status === 'proposed' && <button className="accept" onClick={() => r.onAccept(a.id)}>Accept</button>}
                <button onClick={() => r.onEdit(a.id)}>Correct</button>
                <button className="reject" onClick={() => r.onReject(a.id)}>Reject</button>
              </>
            )}
            <button className={r.pinning ? 'on' : ''} onClick={() => r.onPin(a.id)}>
              {r.pinning ? 'Click the model…' : a.pin ? 'Re-pin in 3D' : 'Pin in 3D'}
            </button>
          </div>
        )
      )}
    </li>
  );
});

function FeatureEditor(props: { feature: Feature; onSave(f: Feature): void; onCancel(): void }) {
  const f = props.feature;
  const [kind, setKind] = useState<FeatureKind>(f.kind);
  const [text, setText] = useState(f.text);
  const [nominal, setNominal] = useState(f.nominal?.toString() ?? '');
  const [plus, setPlus] = useState(f.tolerance?.plus.toString() ?? '');
  const [minus, setMinus] = useState(f.tolerance?.minus.toString() ?? '');
  const [characteristic, setCharacteristic] = useState(f.characteristic ?? '');

  const num = (s: string) => (s.trim() === '' ? undefined : Number(s));
  const invalid = [nominal, plus, minus].some((s) => s.trim() !== '' && !Number.isFinite(Number(s)))
    || (plus.trim() === '') !== (minus.trim() === '');

  const save = () => {
    if (invalid) return;
    const after: Feature = { kind, text: text.trim() || f.text };
    const n = num(nominal);
    if (n !== undefined) after.nominal = n;
    if (plus.trim() && minus.trim()) after.tolerance = { plus: Number(plus), minus: -Math.abs(Number(minus)) };
    if (kind === 'gdt' && characteristic.trim()) after.characteristic = characteristic.trim();
    props.onSave(after);
  };

  return (
    <form
      className="editor"
      onClick={(e) => e.stopPropagation()}
      onSubmit={(e) => { e.preventDefault(); save(); }}
      onKeyDown={(e) => e.key === 'Escape' && props.onCancel()}
    >
      <label>Kind
        <select value={kind} onChange={(e) => setKind(e.target.value as FeatureKind)} autoFocus>
          {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
      </label>
      <label className="wide">Text<input value={text} onChange={(e) => setText(e.target.value)} /></label>
      <label>Nominal<input inputMode="decimal" value={nominal} onChange={(e) => setNominal(e.target.value)} /></label>
      <label>+ Tol<input inputMode="decimal" value={plus} onChange={(e) => setPlus(e.target.value)} /></label>
      <label>− Tol<input inputMode="decimal" value={minus} onChange={(e) => setMinus(e.target.value)} /></label>
      {kind === 'gdt' && (
        <label className="wide">Characteristic<input value={characteristic} onChange={(e) => setCharacteristic(e.target.value)} /></label>
      )}
      {invalid && <p className="form-error">Numbers only, and give both tolerances or neither.</p>}
      <div className="editor-actions">
        <button type="submit" className="accept" disabled={invalid}>Save correction</button>
        <button type="button" onClick={props.onCancel}>Cancel</button>
      </div>
    </form>
  );
}
