// Where the chats beside each other stand during a swipe (`chatPagerPlace.ts`), and which stay mounted (`WarmChats.tsx`).
import { expect, test } from 'bun:test';

import { stripRest, stripScrollOffset } from '../../components/terminal/tabStrip';
import { arrivalMs, pillPlace, sheetPlace } from './chatPagerPlace';
import { WARM_CHAT_LIMIT, warmEntries } from './WarmChats';

const keys = ['a', 'b', 'c', 'd'];
const places = (front, shift) =>
  Object.fromEntries(keys.map((key) => [key, sheetPlace(key, front, shift, 100, keys)]));

test('at rest only the chat in front is there', () => {
  const at = places('b', 0);
  expect(at.b).toEqual({ x: 0, shown: true });
  for (const key of ['a', 'c', 'd']) {
    expect(at[key].shown).toBe(false);
    // Out of the window: no touch reaches a chat that is not in front.
    expect(at[key].x).toBeGreaterThanOrEqual(200);
  }
});

test('a swipe brings the one beside it along, edge to edge, and no other', () => {
  expect(places('b', -30)).toMatchObject({
    a: { shown: false },
    b: { x: -30, shown: true },
    c: { x: 70, shown: true },
    d: { shown: false },
  });
  expect(places('b', 30)).toMatchObject({ b: { x: 30, shown: true }, a: { x: -70, shown: true }, c: { shown: false } });
});

test('the last frame of a swipe and the first one after it look the same', () => {
  const before = places('b', -100);
  const after = places('c', 0);
  expect(before.c).toEqual(after.c);
  expect(pillPlace('b', -100, 100, keys)).toBe(pillPlace('c', 0, 100, keys));
});

test('past the first and the last tab there is nothing beside', () => {
  expect(Object.values(places('a', 20)).filter(({ shown }) => shown)).toHaveLength(1);
  expect(Object.values(places('d', -20)).filter(({ shown }) => shown)).toHaveLength(1);
  expect(pillPlace('a', 20, 100, keys)).toBe(0);
  expect(pillPlace('d', -20, 100, keys)).toBe(3);
  // Before the strip knows its tabs, or without a selected one.
  expect(pillPlace(null, 0, 100, keys)).toBe(-1);
  expect(Object.values(places(null, 0)).some(({ shown }) => shown)).toBe(false);
});

test('the chat goes on as fast as the finger was, within limits', () => {
  expect(arrivalMs(300, 0)).toBe(260);
  expect(arrivalMs(300, 10_000)).toBe(120);
  expect(arrivalMs(200, -3_000)).toBe(200);
});

test('the strip scrolls along between the two places it rests at', () => {
  const rest = (index) => stripScrollOffset(index, 8, 120, 380);
  for (const index of keys.keys()) expect(stripRest(index, 8, 120, 380)).toBe(rest(index));
  expect(stripRest(1.5, 8, 120, 380)).toBe((rest(1) + rest(2)) / 2);
  expect(stripRest(7, 8, 120, 380)).toBe(rest(7));
});

const chat = (sessionKey) => ({ sessionKey, sessionId: sessionKey, projectId: 'p', machine: { id: 'm' } });
/** What stays mounted as tabs are selected one after the other, each with its neighbours ready. */
function walk() {
  let recent = [];
  let order = 0;
  return (active, beside, open = 'abcdefgh') => {
    const isOpen = (key) => open.includes(key);
    const result = warmEntries(recent, chat(active), beside.map(chat), isOpen, WARM_CHAT_LIMIT, () => order++);
    recent = result.recent;
    return result.entries.map(({ target }) => target.sessionKey);
  };
}

test('the two chats beside the selected one stay mounted before the ones selected earlier, four at most', () => {
  const select = walk();
  expect(select('a', [])).toEqual(['a']);
  expect(select('d', ['e', 'c'])).toEqual(['d', 'e', 'c', 'a']);
  expect(select('e', ['f', 'd'])).toEqual(['e', 'f', 'd', 'a']);
  // The one selected last before stays, not the one that was only beside.
  expect(select('h', [])).toEqual(['h', 'e', 'd', 'a']);
});

test('a chat whose tab closed goes at once', () => {
  const select = walk();
  select('b', ['c', 'a']);
  expect(select('b', ['c'], 'bc')).toEqual(['b', 'c']);
});

test('a chat keeps its place among the native views while it stays mounted', () => {
  let recent = [];
  let order = 0;
  const orders = [];
  for (const [active, beside] of [['a', ['b']], ['b', ['c', 'a']], ['a', ['b']]]) {
    const result = warmEntries(recent, chat(active), beside.map(chat), () => true, 4, () => order++);
    recent = result.recent;
    orders.push(Object.fromEntries(result.entries.map((entry) => [entry.target.sessionKey, entry.order])));
  }
  expect(orders[1]).toMatchObject(orders[0]);
  expect(orders[2]).toMatchObject(orders[1]);
});
