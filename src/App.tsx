import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { heuristicAgent } from './agent/agent.ts';
import type { Detection } from './domain/extract.ts';
import { summarize } from './domain/review.ts';
import type { Annotation, Author, Feature, Rect, ReviewEvent, TextRun, Vec3 } from './domain/types.ts';
import { openPdf, pageSizes, textRuns, type PageSize, type PDFDocumentProxy } from './pdf/pdf.ts';
import { MAX_SCALE, MIN_SCALE, PdfViewer, type PdfViewerHandle, type Tool } from './pdf/PdfViewer.tsx';
import { AuditLog } from './review/AuditLog.tsx';
import { ReviewPanel } from './review/ReviewPanel.tsx';
import { useReview } from './state/useReview.ts';
import { ModelViewer } from './three/ModelViewer.tsx';

const USER: Author = { type: 'user', id: 'local-user' };
const SAMPLE_PDF = '/samples/bracket-drawing.pdf';
const SAMPLE_STL = '/samples/bracket.stl';

interface LoadedDoc {
  name: string;
  key: string;
  pdf: PDFDocumentProxy;
  sizes: PageSize[];
}

const newId = () => crypto.randomUUID().slice(0, 8);

export function App() {
  const [doc, setDoc] = useState<LoadedDoc | null>(null);
  const [model, setModel] = useState<ArrayBuffer | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scale, setScale] = useState(1.25);
  const [tool, setTool] = useState<Tool>('select');
  const [view, setView] = useState<'drawing' | 'model'>('drawing');
  const [side, setSide] = useState<'review' | 'log'>('review');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pinningId, setPinningId] = useState<string | null>(null);
  const [agentRun, setAgentRun] = useState<{ done: number; total: number; abort: AbortController } | null>(null);

  const review = useReview(doc?.key ?? null);
  const { record } = review;
  const viewerRef = useRef<PdfViewerHandle>(null);
  const textCache = useRef(new Map<number, Promise<TextRun[]>>());
  const docRef = useRef<LoadedDoc | null>(null);

  const loadPdf = useCallback(async (name: string, data: ArrayBuffer) => {
    try {
      const pdf = await openPdf(data);
      const sizes = await pageSizes(pdf);
      textCache.current.clear();
      setSelectedId(null);
      const prev = docRef.current;
      docRef.current = { name, key: pdf.fingerprints[0] ?? name, pdf, sizes };
      setDoc(docRef.current);
      void prev?.pdf.destroy();
      setLoadError(null);
    } catch (err) {
      setLoadError(`Could not open ${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, []);

  // Start with the bundled sample so the app is useful on first load.
  useEffect(() => {
    const ctrl = new AbortController();
    (async () => {
      try {
        const [pdf, stl] = await Promise.all([
          fetch(SAMPLE_PDF, { signal: ctrl.signal }).then((r) => (r.ok ? r.arrayBuffer() : null)),
          fetch(SAMPLE_STL, { signal: ctrl.signal }).then((r) => (r.ok ? r.arrayBuffer() : null)),
        ]);
        if (pdf) await loadPdf('bracket-drawing.pdf', pdf);
        if (stl) setModel(stl);
      } catch {
        // No samples (or aborted); the empty state explains what to do.
      }
    })();
    return () => ctrl.abort();
  }, [loadPdf]);

  const annotations = useMemo(() => [...review.state.annotations.values()], [review.state.annotations]);
  const annotationsByPage = useMemo(() => {
    const m = new Map<number, Annotation[]>();
    for (const a of annotations) {
      const list = m.get(a.page) ?? [];
      list.push(a);
      m.set(a.page, list);
    }
    return m;
  }, [annotations]);
  const summary = useMemo(() => summarize(review.state), [review.state]);

  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    const a = id ? review.stateRef.current.annotations.get(id) : null;
    if (a && view === 'drawing') viewerRef.current?.scrollToAnnotation(a);
  }, [review.stateRef, view]);

  const runAgent = useCallback(async () => {
    if (!doc || agentRun) return;
    const abort = new AbortController();
    setAgentRun({ done: 0, total: doc.pdf.numPages, abort });
    const by: Author = { type: 'agent', id: heuristicAgent.id };
    let buffer: ReviewEvent[] = [];
    const flush = () => {
      if (buffer.length) record(buffer);
      buffer = [];
    };
    try {
      await heuristicAgent.run({
        pageCount: doc.pdf.numPages,
        signal: abort.signal,
        getText: (page) => {
          let t = textCache.current.get(page);
          if (!t) {
            t = textRuns(doc.pdf, page);
            textCache.current.set(page, t);
          }
          return t;
        },
        existing: (page) => [...review.stateRef.current.annotations.values()].filter((a) => a.page === page),
        propose: (d: Detection) => {
          buffer.push({
            type: 'proposed', at: Date.now(), by,
            annotation: {
              id: newId(), page: d.page, rect: d.rect, feature: d.feature,
              confidence: d.confidence, status: 'proposed', createdBy: by,
            },
          });
        },
        // Commit one page at a time: results appear progressively without a
        // re-render per detection.
        progress: (done, total) => {
          flush();
          setAgentRun((r) => (r ? { ...r, done, total } : r));
        },
      });
      flush();
    } catch (err) {
      review.clearError();
      setLoadError(`Agent failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setAgentRun(null);
    }
  }, [doc, agentRun, record, review]);

  const onDraw = useCallback((page: number, rect: Rect) => {
    const id = newId();
    const feature: Feature = { kind: 'note', text: 'New callout' };
    record({ type: 'created', at: Date.now(), by: USER, annotation: { id, page, rect, feature, status: 'accepted', createdBy: USER } });
    setTool('select');
    setSelectedId(id);
  }, [record]);

  const onAccept = useCallback((id: string) => record({ type: 'accepted', at: Date.now(), by: USER, id }), [record]);
  const onReject = useCallback((id: string) => record({ type: 'rejected', at: Date.now(), by: USER, id }), [record]);
  const onReopen = useCallback((id: string) => record({ type: 'reopened', at: Date.now(), by: USER, id }), [record]);
  const onCorrect = useCallback((id: string, after: Feature) => {
    const before = review.stateRef.current.annotations.get(id)?.feature;
    if (before) record({ type: 'corrected', at: Date.now(), by: USER, id, before, after });
  }, [record, review.stateRef]);
  const onPinRequest = useCallback((id: string) => {
    setSelectedId(id);
    setPinningId((cur) => (cur === id ? null : id));
    setView('model');
  }, []);
  const onPin = useCallback((id: string, at: Vec3) => {
    const before = review.stateRef.current.annotations.get(id)?.pin;
    record({ type: 'pinned', at: Date.now(), by: USER, id, before, after: at });
    setPinningId(null);
  }, [record, review.stateRef]);

  const openFile = async (file: File) => {
    const data = await file.arrayBuffer();
    if (/\.stl$/i.test(file.name)) {
      setModel(data);
      setView('model');
    } else if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
      await loadPdf(file.name, data);
      setView('drawing');
    } else {
      setLoadError(`${file.name} is not a PDF or STL file`);
    }
  };

  const error = loadError ?? review.error;

  return (
    <div
      className="app"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        for (const f of e.dataTransfer.files) void openFile(f);
      }}
    >
      <header className="toolbar">
        <strong className="brand">Drawing Review</strong>
        <label className="btn">
          Open PDF / STL
          <input type="file" accept=".pdf,.stl,application/pdf" multiple hidden
            onChange={(e) => { for (const f of e.target.files ?? []) void openFile(f); e.target.value = ''; }} />
        </label>
        <span className="doc-name">{doc?.name ?? 'No drawing loaded'}</span>

        <div className="seg" role="tablist" aria-label="View">
          <button role="tab" aria-selected={view === 'drawing'} className={view === 'drawing' ? 'on' : ''} onClick={() => setView('drawing')}>Drawing</button>
          <button role="tab" aria-selected={view === 'model'} className={view === 'model' ? 'on' : ''} onClick={() => setView('model')}>3D model</button>
        </div>

        {view === 'drawing' && (
          <>
            <div className="seg" aria-label="Tool">
              <button className={tool === 'select' ? 'on' : ''} onClick={() => setTool('select')} title="Select (V)">Select</button>
              <button className={tool === 'draw' ? 'on' : ''} onClick={() => setTool('draw')} title="Draw a callout box">Draw box</button>
            </div>
            <div className="zoom">
              <button onClick={() => setScale((s) => Math.max(MIN_SCALE, s / 1.25))} aria-label="Zoom out">−</button>
              <span>{Math.round(scale * 100)}%</span>
              <button onClick={() => setScale((s) => Math.min(MAX_SCALE, s * 1.25))} aria-label="Zoom in">+</button>
            </div>
          </>
        )}

        <div className="spacer" />
        {agentRun ? (
          <button className="btn" onClick={() => agentRun.abort.abort()}>
            Stop agent ({agentRun.done}/{agentRun.total} pages)
          </button>
        ) : (
          <button className="btn primary" onClick={runAgent} disabled={!doc}>Run agent</button>
        )}
      </header>

      {error && (
        <div className="error-bar" role="alert">
          {error}
          <button onClick={() => { setLoadError(null); review.clearError(); }} aria-label="Dismiss">×</button>
        </div>
      )}

      <main className="workspace">
        <div className="stage">
          <div className="stage-pane" hidden={view !== 'drawing'}>
            {doc ? (
              <PdfViewer
                ref={viewerRef}
                doc={doc.pdf}
                sizes={doc.sizes}
                scale={scale}
                onScaleChange={setScale}
                annotationsByPage={annotationsByPage}
                selectedId={selectedId}
                tool={tool}
                onSelect={select}
                onDraw={onDraw}
              />
            ) : (
              <div className="empty-stage">Drop a PDF drawing here, or use Open.</div>
            )}
          </div>
          <div className="stage-pane" hidden={view !== 'model'}>
            <ModelViewer
              model={model}
              annotations={annotations}
              selectedId={selectedId}
              pinningId={pinningId}
              onPin={onPin}
              onSelect={select}
            />
          </div>
        </div>

        <aside className="side">
          <div className="seg side-tabs" role="tablist">
            <button role="tab" aria-selected={side === 'review'} className={side === 'review' ? 'on' : ''} onClick={() => setSide('review')}>
              Review ({summary.proposed})
            </button>
            <button role="tab" aria-selected={side === 'log'} className={side === 'log' ? 'on' : ''} onClick={() => setSide('log')}>
              Audit log
            </button>
          </div>
          {side === 'review' ? (
            <ReviewPanel
              annotations={annotations}
              summary={summary}
              selectedId={selectedId}
              onSelect={select}
              onAccept={onAccept}
              onReject={onReject}
              onReopen={onReopen}
              onCorrect={onCorrect}
              onPinRequest={onPinRequest}
              pinningId={pinningId}
            />
          ) : (
            <AuditLog
              log={review.state.log}
              documentName={doc?.name ?? 'review'}
              onImport={review.importLog}
              onError={setLoadError}
            />
          )}
        </aside>
      </main>
    </div>
  );
}
