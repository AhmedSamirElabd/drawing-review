import {
  forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState,
} from 'react';
import type { PDFDocumentProxy, PageSize } from './pdf.ts';
import { AnnotationOverlay } from './AnnotationOverlay.tsx';
import type { Annotation, Rect } from '../domain/types.ts';

export type Tool = 'select' | 'draw';

export interface PdfViewerHandle {
  scrollToAnnotation(a: Annotation): void;
}

interface Props {
  doc: PDFDocumentProxy;
  sizes: PageSize[];
  scale: number;
  onScaleChange(scale: number): void;
  annotationsByPage: Map<number, Annotation[]>;
  selectedId: string | null;
  tool: Tool;
  onSelect(id: string | null): void;
  onDraw(page: number, rect: Rect): void;
}

const PAGE_GAP = 16;
/** Keeps a single page canvas under ~32 MP so deep zoom cannot exhaust GPU memory. */
const MAX_CANVAS_PIXELS = 32_000_000;
export const MIN_SCALE = 0.25;
export const MAX_SCALE = 8;

export const PdfViewer = forwardRef<PdfViewerHandle, Props>(function PdfViewer(props, ref) {
  const { doc, sizes, scale, onScaleChange } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef(new Map<number, HTMLDivElement>());
  const [visible, setVisible] = useState<Set<number>>(() => new Set([1]));

  // Only pages near the viewport get a canvas. Everything else is an empty
  // box of the right size, so a 500-page set scrolls as fast as a 1-page one.
  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        setVisible((prev) => {
          const next = new Set(prev);
          for (const e of entries) {
            const n = Number((e.target as HTMLElement).dataset.page);
            if (e.isIntersecting) next.add(n);
            else next.delete(n);
          }
          return next;
        });
      },
      { root, rootMargin: '100% 0px' },
    );
    for (const el of pageRefs.current.values()) io.observe(el);
    return () => io.disconnect();
  }, [sizes]);

  // Ctrl/Cmd + wheel zooms around the cursor, like CAD tools and browsers do.
  const pendingAnchor = useRef<{ px: number; py: number; ratio: number } | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const next = clamp(scale * Math.exp(-e.deltaY * 0.002), MIN_SCALE, MAX_SCALE);
      if (next === scale) return;
      const box = el.getBoundingClientRect();
      pendingAnchor.current = { px: e.clientX - box.left, py: e.clientY - box.top, ratio: next / scale };
      onScaleChange(next);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [scale, onScaleChange]);

  const prevScale = useRef(scale);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || prevScale.current === scale) return;
    const anchor = pendingAnchor.current ?? {
      px: el.clientWidth / 2, py: el.clientHeight / 2, ratio: scale / prevScale.current,
    };
    el.scrollLeft = (el.scrollLeft + anchor.px) * anchor.ratio - anchor.px;
    el.scrollTop = (el.scrollTop + anchor.py) * anchor.ratio - anchor.py;
    pendingAnchor.current = null;
    prevScale.current = scale;
  }, [scale]);

  useImperativeHandle(ref, () => ({
    scrollToAnnotation(a) {
      const el = scrollRef.current;
      const pageEl = pageRefs.current.get(a.page);
      if (!el || !pageEl) return;
      const top = pageEl.offsetTop + a.rect.y * scale - el.clientHeight / 3;
      const left = pageEl.offsetLeft + a.rect.x * scale - el.clientWidth / 3;
      el.scrollTo({ top, left, behavior: 'smooth' });
    },
  }), [scale]);

  const setPageRef = useCallback((n: number, el: HTMLDivElement | null) => {
    if (el) pageRefs.current.set(n, el);
    else pageRefs.current.delete(n);
  }, []);

  return (
    <div className="pdf-scroll" ref={scrollRef} onClick={(e) => e.target === e.currentTarget && props.onSelect(null)}>
      <div className="pdf-pages" style={{ gap: PAGE_GAP }}>
        {sizes.map((size, i) => {
          const n = i + 1;
          return (
            <Page
              key={n}
              doc={doc}
              pageNumber={n}
              size={size}
              scale={scale}
              render={visible.has(n)}
              setRef={setPageRef}
              annotations={props.annotationsByPage.get(n) ?? EMPTY}
              selectedId={props.selectedId}
              tool={props.tool}
              onSelect={props.onSelect}
              onDraw={props.onDraw}
            />
          );
        })}
      </div>
    </div>
  );
});

const EMPTY: Annotation[] = [];

interface PageProps {
  doc: PDFDocumentProxy;
  pageNumber: number;
  size: PageSize;
  scale: number;
  render: boolean;
  setRef(n: number, el: HTMLDivElement | null): void;
  annotations: Annotation[];
  selectedId: string | null;
  tool: Tool;
  onSelect(id: string | null): void;
  onDraw(page: number, rect: Rect): void;
}

const Page = memo(function Page(p: PageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<'idle' | 'rendering' | 'done' | 'error'>('idle');
  const cssW = Math.floor(p.size.width * p.scale);
  const cssH = Math.floor(p.size.height * p.scale);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!p.render) {
      // Release the backing store of off-screen pages.
      canvas.width = 0;
      canvas.height = 0;
      setStatus('idle');
      return;
    }

    let cancelled = false;
    let task: { cancel(): void; promise: Promise<void> } | null = null;
    setStatus('rendering');

    (async () => {
      try {
        const page = await p.doc.getPage(p.pageNumber);
        if (cancelled) return;
        const dpr = window.devicePixelRatio || 1;
        const wanted = p.size.width * p.size.height * (p.scale * dpr) ** 2;
        const pixelScale = p.scale * dpr * Math.min(1, Math.sqrt(MAX_CANVAS_PIXELS / wanted));
        const viewport = page.getViewport({ scale: pixelScale });
        // Render to an offscreen canvas first so the old image stays on screen
        // until the new one is ready; zooming never flashes white.
        const off = document.createElement('canvas');
        off.width = Math.floor(viewport.width);
        off.height = Math.floor(viewport.height);
        const ctx = off.getContext('2d', { alpha: false });
        if (!ctx) throw new Error('Canvas 2D context unavailable');
        task = page.render({ canvasContext: ctx, viewport, canvas: off } as Parameters<typeof page.render>[0]);
        await task.promise;
        if (cancelled) return;
        canvas.width = off.width;
        canvas.height = off.height;
        canvas.getContext('2d', { alpha: false })?.drawImage(off, 0, 0);
        setStatus('done');
      } catch (err) {
        if (cancelled || (err instanceof Error && err.name === 'RenderingCancelledException')) return;
        console.error(`Page ${p.pageNumber} failed to render`, err);
        setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [p.doc, p.pageNumber, p.render, p.scale, p.size.width, p.size.height]);

  const setRef = p.setRef;
  const n = p.pageNumber;
  const refCb = useCallback((el: HTMLDivElement | null) => setRef(n, el), [setRef, n]);

  const style = useMemo(() => ({ width: cssW, height: cssH }), [cssW, cssH]);

  return (
    <div className="pdf-page" data-page={p.pageNumber} ref={refCb} style={style}>
      <canvas ref={canvasRef} className="pdf-canvas" style={style} aria-label={`Page ${p.pageNumber}`} />
      {status === 'error' && <div className="pdf-page-error">Page {p.pageNumber} could not be rendered</div>}
      <AnnotationOverlay
        page={p.pageNumber}
        size={p.size}
        annotations={p.annotations}
        selectedId={p.selectedId}
        tool={p.tool}
        onSelect={p.onSelect}
        onDraw={p.onDraw}
      />
    </div>
  );
});

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}
