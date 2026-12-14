import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textBounds } from './geometry.ts';

const close = (actual: Record<string, number>, expected: Record<string, number>) => {
  for (const k of Object.keys(expected)) assert.ok(Math.abs(actual[k] - expected[k]) < 1e-9, `${k}: ${actual[k]} != ${expected[k]}`);
};

test('horizontal text sits above its baseline', () => {
  // Viewport flips y, so a 10pt font has c,d = 0,-10.
  close({ ...textBounds([10, 0, 0, -10, 100, 200], 50) }, { x: 100, y: 190, w: 50, h: 10 });
});

test('text rotated 90° counter-clockwise reads bottom to top', () => {
  // Baseline points up the page (0,-1); glyph tops point left (-10,0).
  close({ ...textBounds([0, -10, -10, 0, 100, 200], 50) }, { x: 90, y: 150, w: 10, h: 50 });
});
