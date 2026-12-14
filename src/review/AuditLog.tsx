import { useRef } from 'react';
import type { ReviewEvent } from '../domain/types.ts';

interface Props {
  log: ReviewEvent[];
  documentName: string;
  onImport(log: ReviewEvent[]): void;
  onError(message: string): void;
}

const VISIBLE = 300;

function describe(e: ReviewEvent): string {
  switch (e.type) {
    case 'proposed': return `proposed ${e.annotation.feature.kind} “${e.annotation.feature.text}” on p.${e.annotation.page}`;
    case 'created': return `drew ${e.annotation.feature.kind} on p.${e.annotation.page}`;
    case 'accepted': return `accepted ${e.id}`;
    case 'rejected': return `rejected ${e.id}${e.reason ? ` (${e.reason})` : ''}`;
    case 'corrected': return `corrected ${e.id}: “${e.before.text}” → “${e.after.text}”`;
    case 'moved': return `moved ${e.id}`;
    case 'pinned': return `pinned ${e.id} at (${e.after.map((v) => v.toFixed(1)).join(', ')})`;
    case 'reopened': return `reopened ${e.id}`;
  }
}

/** Every action, newest first, with export and import of the raw event log. */
export function AuditLog(p: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const recent = p.log.slice(-VISIBLE).reverse();

  const exportLog = () => {
    const blob = new Blob([JSON.stringify({ document: p.documentName, events: p.log }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${p.documentName.replace(/\.[^.]+$/, '')}-review.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importLog = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text());
      const events = Array.isArray(parsed) ? parsed : parsed?.events;
      if (!Array.isArray(events)) throw new Error('No events array in file');
      p.onImport(events as ReviewEvent[]);
    } catch (err) {
      p.onError(`Could not read ${file.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <section className="audit">
      <header className="audit-head">
        <span>{p.log.length} events</span>
        <div>
          <button onClick={exportLog} disabled={!p.log.length}>Export JSON</button>
          <button onClick={() => fileRef.current?.click()}>Import</button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void importLog(f);
              e.target.value = '';
            }}
          />
        </div>
      </header>
      <ol className="events">
        {recent.map((e, i) => (
          <li key={p.log.length - i}>
            <time>{new Date(e.at).toLocaleTimeString()}</time>
            <span className={`who who-${e.by.type}`}>{e.by.type === 'agent' ? e.by.id : 'you'}</span>
            <span>{describe(e)}</span>
          </li>
        ))}
      </ol>
      {p.log.length > VISIBLE && <p className="hint">Showing the latest {VISIBLE}. Export for the full history.</p>}
    </section>
  );
}
