import type { Rect } from './types.ts';

/**
 * Axis-aligned bounds of a text run, given its glyph-space-to-viewport matrix
 * [a, b, c, d, e, f] and its advance width in viewport units.
 *
 * (a, b) points along the baseline, (c, d) points from the baseline toward
 * the top of the glyphs with a length equal to the font size, and (e, f) is
 * the baseline origin. Working from the vectors rather than assuming
 * horizontal text keeps rotated callouts (vertical dimensions are common on
 * drawings) boxed correctly.
 */
export function textBounds(m: readonly number[], width: number): Rect {
  const [a, b, c, d, e, f] = m;
  const len = Math.hypot(a, b) || 1;
  const ax = (a / len) * width;
  const ay = (b / len) * width;
  const xs = [e, e + ax, e + c, e + ax + c];
  const ys = [f, f + ay, f + d, f + ay + d];
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
