import type { Feature, FeatureKind, Rect, TextRun } from './types.ts';

/**
 * Heuristic callout recognition for engineering drawings.
 *
 * This is deliberately a small, transparent baseline: the review UI is built
 * so a stronger model (an LLM or a vision model) can replace it behind the
 * same Agent interface, and the precision number in the summary tells you
 * whether the replacement is actually better.
 */

const NUM = String.raw`\d+(?:\.\d+)?|\.\d+`;
const TOL = String.raw`(?:\s*(?:±\s*(?<pm>${NUM})|\+\s*(?<plus>${NUM})\s*\/?\s*-\s*(?<minus>${NUM})))?`;

const GDT_SYMBOLS: Record<string, string> = {
  '⌖': 'position',
  '⏥': 'flatness',
  '⏤': 'straightness',
  '○': 'circularity',
  '⌭': 'cylindricity',
  '⌒': 'profile of a line',
  '⌓': 'profile of a surface',
  '⊥': 'perpendicularity',
  '∥': 'parallelism',
  '∠': 'angularity',
  '↗': 'circular runout',
  '⌰': 'total runout',
  '◎': 'concentricity',
  '⌯': 'symmetry',
};
const GDT_WORDS = [
  'position', 'flatness', 'straightness', 'circularity', 'cylindricity', 'perpendicularity',
  'parallelism', 'angularity', 'runout', 'concentricity', 'symmetry', 'profile',
];

interface Rule {
  kind: FeatureKind;
  re: RegExp;
  confidence: number;
}

// Order matters: the first rule that matches wins.
const RULES: Rule[] = [
  { kind: 'thread', re: new RegExp(String.raw`^(?:\d+X\s+)?(?:M(?<nom>${NUM})\s*[xX×]\s*${NUM}|\d+\/\d+-\d+\s*UN[CFE]?)(?:\s*-\s*\d[a-zA-Z]+)?\b`), confidence: 0.9 },
  { kind: 'diameter', re: new RegExp(String.raw`^(?:\d+X\s+)?(?:[ØøⲐ⌀]|DIA\.?\s*)\s*(?<nom>${NUM})${TOL}`), confidence: 0.85 },
  { kind: 'radius', re: new RegExp(String.raw`^(?:\d+X\s+)?R\s*(?<nom>${NUM})${TOL}(?:\s+TYP\.?)?$`), confidence: 0.8 },
  { kind: 'angle', re: new RegExp(String.raw`^(?<nom>${NUM})\s*°${TOL}`), confidence: 0.8 },
  { kind: 'surface-finish', re: new RegExp(String.raw`^R[az]\s*(?<nom>${NUM})\b`), confidence: 0.85 },
  { kind: 'linear', re: new RegExp(String.raw`^(?<nom>${NUM})${TOL}$`), confidence: 0.55 },
  { kind: 'note', re: /^(?:NOTES?:?|\d+\.\s+[A-Z])/, confidence: 0.5 },
];

function parseTolerance(groups: Record<string, string | undefined>): Feature['tolerance'] {
  if (groups.pm !== undefined) {
    const v = Number(groups.pm);
    return { plus: v, minus: -v };
  }
  if (groups.plus !== undefined && groups.minus !== undefined) {
    return { plus: Number(groups.plus), minus: -Number(groups.minus) };
  }
  return undefined;
}

function parseGdt(text: string): Feature | null {
  for (const [symbol, characteristic] of Object.entries(GDT_SYMBOLS)) {
    if (text.includes(symbol)) return gdtFeature(text, characteristic);
  }
  const lower = text.toLowerCase();
  const word = GDT_WORDS.find((w) => lower.startsWith(w));
  return word ? gdtFeature(text, word) : null;
}

function gdtFeature(text: string, characteristic: string): Feature {
  const tol = text.match(new RegExp(String.raw`[ØøⲐ⌀]?\s*(${NUM})`));
  return { kind: 'gdt', characteristic, nominal: tol ? Number(tol[1]) : undefined, text };
}

export interface Classification {
  feature: Feature;
  confidence: number;
}

/** Recognizes a single callout string. Returns null for text that is not a callout. */
export function classify(raw: string): Classification | null {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return null;

  const gdt = parseGdt(text);
  if (gdt) return { feature: gdt, confidence: 0.9 };

  for (const rule of RULES) {
    const m = text.match(rule.re);
    if (!m) continue;
    const g = m.groups ?? {};
    const tolerance = parseTolerance(g);
    // A bare integer is far more often a title-block value or a view label
    // than a dimension, so only accept untoleranced linear values with decimals.
    if (rule.kind === 'linear' && !tolerance && !text.includes('.')) return null;
    const feature: Feature = {
      kind: rule.kind,
      text,
      ...(g.nom !== undefined ? { nominal: Number(g.nom) } : {}),
      ...(tolerance ? { tolerance } : {}),
    };
    // A stated tolerance is strong evidence that this is a real dimension.
    const confidence = Math.min(0.99, rule.confidence + (tolerance ? 0.1 : 0));
    return { feature, confidence };
  }
  return null;
}

/**
 * PDFs often split one callout into several text runs (one per glyph group or
 * font change). Joins runs that sit on the same baseline with a small gap.
 */
export function mergeRuns(runs: readonly TextRun[]): TextRun[] {
  const byPage = new Map<number, TextRun[]>();
  for (const r of runs) {
    if (!r.text.trim()) continue;
    const list = byPage.get(r.page) ?? [];
    list.push(r);
    byPage.set(r.page, list);
  }

  const out: TextRun[] = [];
  for (const [page, list] of byPage) {
    list.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
    let current: TextRun | null = null;
    for (const run of list) {
      if (current && sameLine(current.rect, run.rect) && gap(current.rect, run.rect) <= run.rect.h * 0.6) {
        const spacer: string = gap(current.rect, run.rect) > run.rect.h * 0.15 ? ' ' : '';
        current = { page, text: current.text + spacer + run.text, rect: union(current.rect, run.rect) };
      } else {
        if (current) out.push(current);
        current = { ...run };
      }
    }
    if (current) out.push(current);
  }
  return out;
}

function sameLine(a: Rect, b: Rect): boolean {
  const ca = a.y + a.h / 2;
  const cb = b.y + b.h / 2;
  return Math.abs(ca - cb) < Math.min(a.h, b.h) * 0.5;
}

function gap(a: Rect, b: Rect): number {
  return b.x - (a.x + a.w);
}

export function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export interface Detection {
  page: number;
  rect: Rect;
  feature: Feature;
  confidence: number;
}

/** Runs the full pipeline over one or more pages of text. */
export function detect(runs: readonly TextRun[], minConfidence = 0.5): Detection[] {
  const detections: Detection[] = [];
  for (const run of mergeRuns(runs)) {
    const c = classify(run.text);
    if (c && c.confidence >= minConfidence) {
      detections.push({ page: run.page, rect: pad(run.rect, 2), ...c });
    }
  }
  return detections;
}

function pad(r: Rect, p: number): Rect {
  return { x: r.x - p, y: r.y - p, w: r.w + p * 2, h: r.h + p * 2 };
}
