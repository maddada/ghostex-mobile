// Which of the last chats run before they are opened (`readAhead.ts`).
import { expect, test } from 'bun:test';

import { nextStep } from './readAhead';

const MINUTE = 60_000;
const chats = (...keys) => keys.map((key) => ({ key, reachable: true }));
const running = (...keys) => new Map(keys.map((key) => [key, { since: 0, release: () => undefined }]));

test('the three newest chats start one after the other, and no fourth', () => {
  const [wanted, kept] = [chats('a', 'b', 'c', 'd'), running()];
  for (let next = nextStep(wanted, kept, 0, -Infinity); next !== null; next = nextStep(wanted, kept, 0, -Infinity)) {
    kept.set(next.start, { since: 0, release: () => undefined });
  }
  expect([...kept.keys()]).toEqual(['a', 'b', 'c']);
});

test('a new chat takes the place of the one furthest back at once, the next only after a minute', () => {
  expect(nextStep(chats('d', 'a', 'c', 'b'), running('a', 'b', 'c'), 5, -Infinity)).toEqual({ end: 'b', swap: true });
  expect(nextStep(chats('d', 'a', 'c', 'b'), running('a', 'c'), 5, 5)).toEqual({ start: 'd' });
  expect(nextStep(chats('e', 'd', 'a', 'c'), running('d', 'a', 'c'), 10_005, 5)).toEqual({ waitMs: 50_000 });
  expect(nextStep(chats('e', 'd', 'a', 'c'), running('d', 'a', 'c'), MINUTE + 5, 5)).toEqual({ end: 'c', swap: true });
});

test('a new order among the same three changes nothing', () => {
  expect(nextStep(chats('c', 'a', 'b', 'd'), running('a', 'b', 'c'), 9 * MINUTE, -Infinity)).toBeNull();
});

test('a chat that is gone or asleep ends at once', () => {
  expect(nextStep(chats('a', 'c'), running('a', 'b'), 1, 0)).toEqual({ end: 'b' });
  expect(nextStep([], running('a'), 1, 0)).toEqual({ end: 'a' });
});

test('while its computer is out of reach a chat runs on, and none starts there', () => {
  const away = [{ key: 'a', reachable: false }, { key: 'b', reachable: false }, ...chats('c')];
  expect(nextStep(away, running('a', 'c'), 9 * MINUTE, -Infinity)).toBeNull();
  expect(nextStep(away, running('a'), 1, 0)).toEqual({ start: 'c' });
});

test('a chat that could not run is tried again after three minutes', () => {
  const kept = new Map([['a', { since: 0, release: null }]]);
  expect(nextStep(chats('a'), kept, MINUTE, -Infinity)).toBeNull();
  expect(nextStep(chats('a'), kept, 3 * MINUTE, -Infinity)).toEqual({ end: 'a' });
});
