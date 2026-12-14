import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply, emptyReview, replay, ReviewError, summarize } from './review.ts';
import type { Annotation, Author, ReviewEvent } from './types.ts';

const agent: Author = { type: 'agent', id: 'heuristic-v1' };
const user: Author = { type: 'user', id: 'ahmed' };

const ann = (id: string): Annotation => ({
  id,
  page: 1,
  rect: { x: 0, y: 0, w: 10, h: 10 },
  feature: { kind: 'diameter', nominal: 12, text: 'Ø12' },
  status: 'proposed',
  createdBy: agent,
  confidence: 0.9,
});

const run = (events: ReviewEvent[]) => events.reduce(apply, emptyReview());

test('agent proposals start as proposed and can be accepted', () => {
  const s = run([
    { type: 'proposed', at: 1, by: agent, annotation: ann('a') },
    { type: 'accepted', at: 2, by: user, id: 'a' },
  ]);
  assert.equal(s.annotations.get('a')!.status, 'accepted');
  assert.equal(s.log.length, 2);
});

test('corrections record before and after and stay marked as corrected', () => {
  const before = ann('a').feature;
  const after = { ...before, nominal: 12.5, text: 'Ø12.5' };
  const s = run([
    { type: 'proposed', at: 1, by: agent, annotation: ann('a') },
    { type: 'corrected', at: 2, by: user, id: 'a', before, after },
    { type: 'accepted', at: 3, by: user, id: 'a' },
  ]);
  const a = s.annotations.get('a')!;
  assert.equal(a.status, 'corrected');
  assert.equal(a.feature.nominal, 12.5);
  assert.equal(a.createdBy.type, 'agent');
});

test('rejected annotations must be reopened before acceptance', () => {
  const s = run([
    { type: 'proposed', at: 1, by: agent, annotation: ann('a') },
    { type: 'rejected', at: 2, by: user, id: 'a', reason: 'title block' },
  ]);
  assert.throws(() => apply(s, { type: 'accepted', at: 3, by: user, id: 'a' }), ReviewError);
  const reopened = apply(s, { type: 'reopened', at: 3, by: user, id: 'a' });
  assert.equal(reopened.annotations.get('a')!.status, 'proposed');
});

test('user-created annotations are accepted immediately', () => {
  const s = run([{ type: 'created', at: 1, by: user, annotation: { ...ann('u'), createdBy: user } }]);
  assert.equal(s.annotations.get('u')!.status, 'accepted');
});

test('apply never mutates its input', () => {
  const s1 = run([{ type: 'proposed', at: 1, by: agent, annotation: ann('a') }]);
  const s2 = apply(s1, { type: 'rejected', at: 2, by: user, id: 'a' });
  assert.equal(s1.annotations.get('a')!.status, 'proposed');
  assert.equal(s1.log.length, 1);
  assert.notEqual(s1, s2);
});

test('rejects duplicate ids and unknown ids', () => {
  const s = run([{ type: 'proposed', at: 1, by: agent, annotation: ann('a') }]);
  assert.throws(() => apply(s, { type: 'proposed', at: 2, by: agent, annotation: ann('a') }), ReviewError);
  assert.throws(() => apply(s, { type: 'accepted', at: 2, by: user, id: 'nope' }), ReviewError);
});

test('replaying the log reproduces the state', () => {
  const s = run([
    { type: 'proposed', at: 1, by: agent, annotation: ann('a') },
    { type: 'proposed', at: 1, by: agent, annotation: ann('b') },
    { type: 'accepted', at: 2, by: user, id: 'a' },
    { type: 'pinned', at: 3, by: user, id: 'a', after: [1, 2, 3] },
  ]);
  const r = replay(s.log);
  assert.deepEqual([...r.annotations.entries()], [...s.annotations.entries()]);
});

test('summary reports agent precision over decided proposals only', () => {
  const s = run([
    { type: 'proposed', at: 1, by: agent, annotation: ann('a') },
    { type: 'proposed', at: 1, by: agent, annotation: ann('b') },
    { type: 'proposed', at: 1, by: agent, annotation: ann('c') },
    { type: 'accepted', at: 2, by: user, id: 'a' },
    { type: 'rejected', at: 2, by: user, id: 'b' },
  ]);
  const sum = summarize(s);
  assert.equal(sum.proposed, 1);
  assert.equal(sum.agentPrecision, 0.5);
  assert.equal(summarize(emptyReview()).agentPrecision, null);
});
