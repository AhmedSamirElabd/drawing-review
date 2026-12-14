import { memo, useRef, useState, type PointerEvent } from 'react';
import type { Annotation, Rect } from '../domain/types.ts';
import type { PageSize } from './pdf.ts';
import type { Tool } from './PdfViewer.tsx';

interface Props {
  page: number;
  size: PageSize;
  annotations: Annotation[];
  selectedId: string | null;
  tool: Tool;
  onSelect(id: string | null): void;
  onDraw(page: number, rect: Rect): void;
}

/** Boxes smaller than this (in page units) are treated as stray clicks, not drawings. */
const MIN_DRAW = 4;

/**
 * SVG layer drawn in page units through the viewBox, so zooming only changes
 * one transform on the <svg> element and never re-lays out thousands of boxes.
 */
export const AnnotationOverlay = memo(function AnnotationOverlay(p: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);

  const toPage = (e: PointerEvent) => {
    const box = svgRef.current!.getBoundingClientRect();
    return {
      x: ((e.clientX - box.left) / box.width) * p.size.width,
      y: ((e.clientY - box.top) / box.height) * p.size.height,
    };
  };

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (p.tool !== 'draw' || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { x, y } = toPage(e);
    setDraft({ x0: x, y0: y, x1: x, y1: y });
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!draft) return;
    const { x, y } = toPage(e);
    setDraft({ ...draft, x1: x, y1: y });
  };
  const onPointerUp = () => {
    if (!draft) return;
    const r = normalize(draft);
    setDraft(null);
    if (r.w >= MIN_DRAW && r.h >= MIN_DRAW) p.onDraw(p.page, r);
  };

  return (
    <svg
      ref={svgRef}
      className={`overlay tool-${p.tool}`}
      viewBox={`0 0 ${p.size.width} ${p.size.height}`}
      preserveAspectRatio="none"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setDraft(null)}
    >
      {p.annotations.map((a) => (
        <Box key={a.id} a={a} selected={a.id === p.selectedId} interactive={p.tool === 'select'} onSelect={p.onSelect} />
      ))}
      {draft && <rect className="ann draft" vectorEffect="non-scaling-stroke" {...toAttrs(normalize(draft))} />}
    </svg>
  );
});

const Box = memo(function Box(props: {
  a: Annotation;
  selected: boolean;
  interactive: boolean;
  onSelect(id: string): void;
}) {
  const { a } = props;
  return (
    <rect
      className={`ann status-${a.status} by-${a.createdBy.type}${props.selected ? ' selected' : ''}`}
      vectorEffect="non-scaling-stroke"
      {...toAttrs(a.rect)}
      style={{ pointerEvents: props.interactive ? 'all' : 'none' }}
      onClick={(e) => {
        e.stopPropagation();
        props.onSelect(a.id);
      }}
    >
      <title>{`${a.feature.kind}: ${a.feature.text} (${a.status})`}</title>
    </rect>
  );
});

function normalize(d: { x0: number; y0: number; x1: number; y1: number }): Rect {
  return { x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1), w: Math.abs(d.x1 - d.x0), h: Math.abs(d.y1 - d.y0) };
}

function toAttrs(r: Rect) {
  return { x: r.x, y: r.y, width: r.w, height: r.h };
}
