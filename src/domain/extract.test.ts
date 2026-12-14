import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, detect, mergeRuns } from './extract.ts';
import type { TextRun } from './types.ts';

const kind = (s: string) => classify(s)?.feature.kind ?? null;

test('recognizes common callouts', () => {
  assert.equal(kind('Ø12.00 ±0.05'), 'diameter');
  assert.equal(kind('2X ⌀6.5 THRU'), 'diameter');
  assert.equal(kind('R5'), 'radius');
  assert.equal(kind('4X R2.5 TYP'), 'radius');
  assert.equal(kind('M8x1.25 - 6H'), 'thread');
  assert.equal(kind('1/4-20 UNC'), 'thread');
  assert.equal(kind('45°'), 'angle');
  assert.equal(kind('Ra 1.6'), 'surface-finish');
  assert.equal(kind('50.00 ±0.10'), 'linear');
  assert.equal(kind('25.4 +0.1/-0.0'), 'linear');
  assert.equal(kind('NOTES:'), 'note');
});

test('parses nominal and symmetric tolerance', () => {
  const f = classify('Ø12.00 ±0.05')!.feature;
  assert.equal(f.nominal, 12);
  assert.deepEqual(f.tolerance, { plus: 0.05, minus: -0.05 });
});

test('parses asymmetric tolerance', () => {
  const f = classify('25.4 +0.1/-0.0')!.feature;
  assert.equal(f.nominal, 25.4);
  assert.deepEqual(f.tolerance, { plus: 0.1, minus: -0 });
});

test('recognizes GD&T by symbol and by word', () => {
  const bySymbol = classify('⌖ ⌀0.10 A B C')!.feature;
  assert.equal(bySymbol.kind, 'gdt');
  assert.equal(bySymbol.characteristic, 'position');
  assert.equal(bySymbol.nominal, 0.1);

  const byWord = classify('FLATNESS 0.05')!.feature;
  assert.equal(byWord.characteristic, 'flatness');
  assert.equal(byWord.nominal, 0.05);
});

test('ignores text that is not a callout', () => {
  assert.equal(classify('BRACKET, MOUNTING'), null);
  assert.equal(classify('2026'), null);
  assert.equal(classify('   '), null);
});

test('toleranced values score higher than bare ones', () => {
  assert.ok(classify('50.00 ±0.10')!.confidence > classify('50.00')!.confidence);
});

const run = (text: string, x: number, y: number, w: number, page = 1): TextRun => ({
  page, text, rect: { x, y, w, h: 10 },
});

test('merges fragments on the same line and keeps distant text apart', () => {
  const merged = mergeRuns([
    run('Ø12.00', 100, 50, 30),
    run('±0.05', 133, 50, 25),
    run('R5', 300, 50, 10),
    run('45°', 100, 200, 15),
  ]);
  assert.deepEqual(merged.map((r) => r.text), ['Ø12.00 ±0.05', 'R5', '45°']);
  assert.deepEqual(merged[0].rect, { x: 100, y: 50, w: 58, h: 10 });
});

test('never merges across pages', () => {
  const merged = mergeRuns([run('Ø12.00', 100, 50, 30, 1), run('±0.05', 131, 50, 25, 2)]);
  assert.equal(merged.length, 2);
});

test('detect returns padded boxes with features', () => {
  const found = detect([run('Ø12.00', 100, 50, 30), run('±0.05', 133, 50, 25), run('TITLE', 400, 400, 40)]);
  assert.equal(found.length, 1);
  assert.equal(found[0].feature.kind, 'diameter');
  assert.deepEqual(found[0].rect, { x: 98, y: 48, w: 62, h: 14 });
});
