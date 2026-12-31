// Which of the last chats run before they are opened (`readAhead.ts`).
import { expect, test } from 'bun:test';

import { nextStep } from './readAhead';

const MINUTE = 60_000;
const chats = (...keys) => keys.map((key) => ({ key, reachable: true }));
const running = (...keys) => new Map(keys.map((key) => [key, { since: 0, release: () => undefined }]));

test('the three newest chats start one after the other, and no fourth', () => {
  const [wanted, kept] = [chats('a', 'b', 'c', 'd'), running()];
  for (let next = nextStep(wanted, kept, 0); next !== null; next = nextStep(wanted, kept, 0)) {
    kept.set(next.start, { since: 0, release: () => undefined });
  }
  expect([...kept.keys()]).toEqual(['a', 'b', 'c']);
});

test('a chat keeps its place for three minutes, however the order changes', () => {
  const now = chats('d', 'a', 'b', 'c');
  expect(nextStep(now, running('a', 'b', 'c'), MINUTE)).toBeNull();
  expect(nextStep(now, running('a', 'b', 'c'), 3 * MINUTE)).toEqual({ end: 'c' });
  expect(nextStep(now, running('a', 'b'), 3 * MINUTE)).toEqual({ start: 'd' });
});

test('a chat that is gone or asleep ends at once', () => {
  expect(nextStep(chats('a', 'c'), running('a', 'b'), 1)).toEqual({ end: 'b' });
  expect(nextStep([], running('a'), 1)).toEqual({ end: 'a' });
});

test('while its computer is out of reach a chat runs on, and none starts there', () => {
  const away = [{ key: 'a', reachable: false }, { key: 'b', reachable: false }, ...chats('c')];
  expect(nextStep(away, running('a', 'c'), 9 * MINUTE)).toBeNull();
  expect(nextStep(away, running('a'), 1)).toEqual({ start: 'c' });
});

test('a chat that could not run is tried again after three minutes', () => {
  const kept = new Map([['a', { since: 0, release: null }]]);
  expect(nextStep(chats('a'), kept, MINUTE)).toBeNull();
  expect(nextStep(chats('a'), kept, 3 * MINUTE)).toEqual({ end: 'a' });
});
