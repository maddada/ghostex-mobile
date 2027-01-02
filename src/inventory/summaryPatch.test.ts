/** Run with `bun test src/inventory/summaryPatch.test.ts`: a list that goes on from where the last socket left it. */

import { foldListFrame, type ListState } from './summaryPatch';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => {
  toBe(value: unknown): void;
  toBeUndefined(): void;
  toEqual(value: unknown): void;
};

const row = (sessionId: string, title = sessionId) => ({ projectId: 'P', sessionId, title });
const whole = (seq: number, sessions: unknown[], more: object = {}) => ({
  type: 'sessionsListSummary',
  seq,
  summary: { sessions, hud: 1 },
  ...more,
});
function changed(state: ListState | null, frame: unknown, from: ListState | null = null): ListState {
  const result = foldListFrame(state, frame, from);
  if (result.kind !== 'changed') throw new Error(result.kind);
  return result.state;
}

test('a new socket goes on from the list the last one left', () => {
  const position = { epoch: 'a1', version: 7 };
  const held = changed(null, whole(3, [row('A'), row('B')], { position }));
  expect(held.position).toEqual(position);
  const resumed = changed(
    null,
    {
      type: 'sessionsListResumed',
      seq: 1,
      position: { epoch: 'a1', version: 9 },
      set: { hud: 2 },
      upsert: [row('B', 'renamed'), row('C')],
      remove: [['P', 'A']],
    },
    held,
  );
  expect(resumed.summary).toEqual({ sessions: [row('B', 'renamed'), row('C')], hud: 2 });
  expect(resumed.seq).toBe(1);
  // Later patches of the new socket follow its own numbers.
  const next = changed(resumed, { type: 'sessionsListPatch', seq: 2, position: { epoch: 'a1', version: 10 }, remove: [['P', 'C']] });
  expect(next.summary.sessions).toEqual([row('B', 'renamed')]);
  expect(next.position).toEqual({ epoch: 'a1', version: 10 });
  // What the first socket held is untouched.
  expect(held.summary.sessions).toEqual([row('A'), row('B')]);
});

test('nothing changed while the phone was away: the same list, at the new socket', () => {
  const held = changed(null, whole(5, [row('A')], { position: { epoch: 'a1', version: 7 } }));
  const resumed = changed(null, { type: 'sessionsListResumed', seq: 1, position: held.position }, held);
  expect(resumed.summary).toEqual(held.summary);
});

test('a computer that does not know the position sends its whole list, which wins', () => {
  const held = changed(null, whole(5, [row('A')], { position: { epoch: 'before-restart', version: 7 } }));
  const fresh = changed(null, whole(1, [row('Z')], { position: { epoch: 'after', version: 1 } }), held);
  expect(fresh.summary.sessions).toEqual([row('Z')]);
});

test('a resumed frame without a list to build on, or in the middle of a stream, asks for the whole list', () => {
  const frame = { type: 'sessionsListResumed', seq: 1, upsert: [row('B')] };
  expect(foldListFrame(null, frame).kind).toBe('resync');
  const live = changed(null, whole(1, [row('A')]));
  expect(foldListFrame(live, frame, live).kind).toBe('resync');
});

test('an older computer names no position, and its frames fold as before', () => {
  const first = changed(null, whole(1, [row('A')]));
  expect(first.position).toBeUndefined();
  const patched = changed(first, { type: 'sessionsListPatch', seq: 2, upsert: [row('B')] });
  expect(patched.position).toBeUndefined();
  expect(patched.summary.sessions).toEqual([row('A'), row('B')]);
  expect(foldListFrame(patched, { type: 'sessionsListAlive', seq: 2 }).kind).toBe('same');
});
