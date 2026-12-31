// Which of the last chats run before they are opened (`readAhead.ts`).
import { expect, test } from 'bun:test';

import { fastLine, likelyFirst, nextStep, nextText, nextWork } from './readAhead';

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
  expect(nextStep(chats('a'), kept, MINUTE, -Infinity)).toEqual({ waitMs: 2 * MINUTE });
  expect(nextStep(chats('a'), kept, 3 * MINUTE, -Infinity)).toEqual({ end: 'a' });
});

const listed = (key, more = {}) => ({ key, reachable: true, asleep: false, news: false, working: false, running: false, activity: '1', ...more });
const order = (chats, opened = [], kept = new Map()) => likelyFirst(chats, opened, kept).map(({ key }) => key).join('');

test('the two opened last come first, then news, then work, then the others opened before, then the latest', () => {
  const list = [
    listed('a', { activity: '9' }),
    listed('b', { activity: '8' }),
    listed('w', { working: true, activity: '7' }),
    listed('n', { news: true, activity: '2' }),
    listed('x'),
    listed('y'),
    listed('z'),
  ];
  expect(order(list, ['x', 'y', 'z'])).toBe('xynwzab');
  expect(order(list)).toBe('nwabxyz');
});

test('a chat that was opened and is gone or asleep leaves its place to the one opened before it', () => {
  expect(order([listed('a', { news: true }), listed('y'), listed('z')], ['gone', 'y', 'z'])).toBe('yza');
});

test('agents at work do not push each other out by taking turns, but news does', () => {
  const list = [listed('v', { working: true, activity: '9' }), listed('w', { working: true, activity: '3' })];
  expect(order(list)).toBe('vw');
  expect(order(list, [], running('w'))).toBe('wv');
  expect(order([...list, listed('n', { news: true, activity: '1' })], [], running('w'))).toBe('nwv');
});

test('the chat just opened is kept at once, without using up the swap of that minute', () => {
  const [first, ...others] = chats('d', 'a', 'b', 'c');
  expect(nextStep([{ ...first, running: true }, ...others], running('a', 'b', 'c'), 10, 5)).toEqual({ end: 'c' });
});

test("a chat's rows are read when something happened since, at most every five minutes, and not while it runs", () => {
  const list = [listed('r', { running: true }), listed('a', { activity: '2' }), listed('b', { reachable: false }), listed('c')];
  const read = new Map();
  const texts = (at, entries) => new Map(Object.entries(entries).map(([key, activity]) => [key, { activity, at }]));
  expect(nextText(list, new Map(), read, 0)).toEqual({ text: 'a' });
  expect(nextText(list, texts(0, { a: '2' }), read, 0)).toEqual({ text: 'c' });
  expect(nextText(list, texts(0, { a: '2', c: '1' }), read, 0)).toBeNull();
  // The phone clears old rows away after a week.
  expect(nextText(list, texts(0, { a: '2', c: '1' }), read, 4 * 24 * 60 * MINUTE)).toEqual({ text: 'a' });
  // Its agent wrote on.
  const old = texts(0, { a: '1', c: '1' });
  expect(nextText(list, old, new Map([['a', { at: 0, kept: true }]]), 4 * MINUTE)).toEqual({ waitMs: MINUTE });
  expect(nextText(list, old, new Map([['a', { at: 0, kept: true }]]), 5 * MINUTE)).toEqual({ text: 'a' });
  // Its agent is done.
  list[1].news = true;
  expect(nextText(list, old, new Map([['a', { at: 0, kept: true }]]), 19_000)).toEqual({ waitMs: 1_000 });
  expect(nextText(list, old, new Map([['a', { at: 0, kept: true }]]), 20_000)).toEqual({ text: 'a' });
  // Its computer didn't manage it the last time.
  expect(nextText(list, old, new Map([['a', { at: 0, kept: false }]]), 20_000)).toEqual({ waitMs: 5 * MINUTE - 20_000 });
});

test('the likeliest chat starts, then the rows of the others are read, then two more start', () => {
  expect(nextWork({ start: 'a' }, { text: 'b' }, 0)).toEqual({ start: 'a' });
  expect(nextWork({ start: 'c' }, { text: 'b' }, 1)).toEqual({ text: 'b' });
  expect(nextWork({ start: 'c' }, null, 1)).toEqual({ start: 'c' });
  expect(nextWork({ start: 'c', open: true }, { text: 'b' }, 1)).toEqual({ start: 'c', open: true });
  expect(nextWork({ end: 'a' }, { text: 'b' }, 3)).toEqual({ end: 'a' });
  expect(nextWork({ waitMs: 5 }, { text: 'b' }, 3)).toEqual({ text: 'b' });
  expect(nextWork(null, null, 3)).toBeNull();
  // Nothing to read yet: whatever comes first.
  expect(nextWork(null, { waitMs: 9 }, 3)).toEqual({ waitMs: 9 });
  expect(nextWork({ waitMs: 5 }, { waitMs: 9 }, 3)).toEqual({ waitMs: 5 });
  expect(nextWork({ start: 'c' }, { waitMs: 9 }, 1)).toEqual({ start: 'c' });
});

test('no whole chat comes over a line that is slow or not tried yet, and rows try it', () => {
  // Others are due.
  for (const line of ['unknown', 'slow']) {
    expect(nextWork({ start: 'a' }, { text: 'b' }, 0, line, 'a')).toEqual({ text: 'b' });
    expect(nextWork({ end: 'c', swap: true }, { text: 'b' }, 3, line, 'a')).toEqual({ text: 'b' });
    // It costs nothing, or goes anyway.
    expect(nextWork({ start: 'a', open: true }, { text: 'b' }, 0, line, 'a')).toEqual({ start: 'a', open: true });
    expect(nextWork({ end: 'c' }, { text: 'b' }, 3, line, 'a')).toEqual({ end: 'c' });
  }
  // None are, as at the second start of the app: its own.
  for (const text of [null, { waitMs: 9 }]) {
    expect(nextWork({ start: 'a' }, text, 0, 'unknown', 'a')).toEqual({ text: 'a' });
    expect(nextWork({ end: 'c', swap: true }, text, 3, 'unknown', 'a')).toEqual({ text: 'a' });
    expect(nextWork({ start: 'a' }, text, 0, 'slow', 'a')).toEqual({ waitMs: 60_000 });
  }
});

test('a line is fast when a whole chat would take half a second, however large the rows that tried it', () => {
  const kbits = (rate, kilobytes, roundTripMs) => fastLine(kilobytes * 4_000, roundTripMs + (kilobytes * 8_000) / rate, roundTripMs);
  for (const kilobytes of [3, 9]) {
    for (const roundTripMs of [5, 150, 600]) {
      expect(kbits(30, kilobytes, roundTripMs)).toBe(false);
      expect(kbits(100, kilobytes, roundTripMs)).toBe(false);
      expect(kbits(400, kilobytes, roundTripMs)).toBe(false);
      expect(kbits(1_000, kilobytes, roundTripMs)).toBe(true);
    }
  }
  // Hardly any rows, and the computer took a moment.
  expect(fastLine(200, 40, 5)).toBe(true);
  expect(fastLine(0, 40, 5)).toBe(false);
});
