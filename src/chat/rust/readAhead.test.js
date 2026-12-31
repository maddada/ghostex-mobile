// Which of the last chats run before they are opened (`readAhead.ts`).
import { expect, test } from 'bun:test';

import { nextStep } from './readAhead';

const MINUTE = 60_000;
const running = (...keys) => new Map(keys.map((key) => [key, { since: 0 }]));

test('the three newest chats start one after the other, and no fourth', () => {
  const kept = new Map();
  for (let next = nextStep(['a', 'b', 'c', 'd'], kept, 0); next !== null; next = nextStep(['a', 'b', 'c', 'd'], kept, 0))
    kept.set(next.start, { since: 0 });
  expect([...kept.keys()]).toEqual(['a', 'b', 'c']);
});

test('a chat keeps its place for three minutes, however the order changes', () => {
  const now = ['d', 'a', 'b', 'c'];
  expect(nextStep(now, running('a', 'b', 'c'), MINUTE)).toBeNull();
  expect(nextStep(now, running('a', 'b', 'c'), 3 * MINUTE)).toEqual({ end: 'c' });
  expect(nextStep(now, running('a', 'b'), 3 * MINUTE)).toEqual({ start: 'd' });
});

test('a chat that is gone, asleep or out of reach ends at once', () => {
  expect(nextStep(['a', 'c'], running('a', 'b'), 1)).toEqual({ end: 'b' });
  expect(nextStep([], running('a'), 1)).toEqual({ end: 'a' });
});
