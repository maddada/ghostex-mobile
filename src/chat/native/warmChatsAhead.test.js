// Which chats beside the open one `WarmChats.tsx` mounts before anybody goes there, and when. There is no React renderer
// in this repo's test setup, so its hooks run on a small one below.
import { afterAll, afterEach, beforeEach, expect, jest, mock, test } from 'bun:test';
import { reactNative } from '../../../test/setup';

const real = {
  react: { ...(await import('react')) },
  beside: { ...(await import('../rust/besideAhead')) },
  host: { ...(await import('../rust/host')) },
};
let cells = [];
let at = 0;
let dirty = false;
let effects = [];
const cell = (make) => {
  if (at === cells.length) cells.push(make());
  return cells[at++];
};
const useEffect = (run, deps) => {
  const own = cell(() => ({}));
  if (own.deps !== undefined && deps !== undefined && deps.every((value, index) => Object.is(value, own.deps[index]))) return;
  effects.push(() => {
    own.cleanup?.();
    Object.assign(own, { deps, cleanup: run() });
  });
};
const hooks = {
  useRef: (value) => cell(() => ({ current: value })),
  useState: (value) => {
    const own = cell(() => ({ value }));
    const set = (next) => {
      const to = typeof next === 'function' ? next(own.value) : next;
      if (!Object.is(to, own.value)) [own.value, dirty] = [to, true];
    };
    return [own.value, set];
  },
  useEffect,
  useLayoutEffect: useEffect,
  startTransition: (run) => run(),
};
/** What the line allows: every chat beside, or only in a swipe, or none. */
let line = 'fine';
let opening = false;
/** The chats the phone keeps rows of. */
let rows = [];
/** The chats whose line is slow while the others' is not. */
let slowOnes = [];
/** The chats that run, as every one that was selected does while it is mounted. */
let runs = [];
const free = (key) => runs.includes(key);
mock.module('react', () => ({ ...real.react, ...hooks }));
mock.module('react-native', () => ({ ...reactNative, AppState: { currentState: 'active' } }));
mock.module('../rust/besideAhead', () => ({
  ...real.beside,
  besideMayLoad: ({ sessionId }) => free(sessionId) || (line === 'fine' && !slowOnes.includes(sessionId)),
  besideLoadsInSwipe: ({ sessionId }) => free(sessionId) || (line !== 'slow' && !slowOnes.includes(sessionId)),
  besideHasRows: ({ sessionId }) => rows.includes(sessionId),
}));
mock.module('../rust/host', () => ({ ...real.host, anyRustChatOpening: () => opening }));
const { default: WarmChats } = await import('./WarmChats');
afterAll(() => {
  mock.module('react', () => real.react);
  mock.module('react-native', () => reactNative);
  mock.module('../rust/besideAhead', () => real.beside);
  mock.module('../rust/host', () => real.host);
});

const chat = (key) => ({ sessionKey: key, machine: { id: 'one', name: 'One' }, projectId: 'p', sessionId: key });
const tabsBeside = (...keys) => keys.map((key) => ({ sessionKey: key, chat: chat(key), ahead: true }));
const besides = { b: tabsBeside('c', 'a'), c: tabsBeside('d', 'b') };
const finger = { at: 0, swipe: null };
let selected;
let screen;
/** Draws until nothing changes: the chats that are mounted (`c held`: without loading), and the tabs with an empty place. */
const draw = () => {
  do {
    [at, dirty, effects] = [0, false, []];
    const tree = WarmChats({
      active: chat(selected),
      activeIsNew: false,
      selectedKey: selected,
      shown: true,
      beside: besides[selected],
      openKeys: ['a', 'b', 'c', 'd'],
      pager: {},
      pan: {},
      finger,
      render: (target, _parked, held) => ({ mounted: held ? `${target.sessionKey} held` : target.sessionKey }),
      renderEmpty: (tab) => ({ empty: tab.sessionKey }),
    });
    for (const effect of effects) effect();
    const inside = tree.props.children.flat().map((sheet) => sheet.props.children);
    screen = {
      mounted: inside.flatMap(({ mounted }) => mounted ?? []),
      empty: inside.flatMap(({ empty }) => empty ?? []),
    };
  } while (dirty);
  return screen;
};
const pass = (ms) => {
  for (let left = ms; left > 0; left -= 50) {
    jest.advanceTimersByTime(50);
    if (dirty) draw();
  }
  return screen;
};
beforeEach(() => {
  jest.useFakeTimers();
  [cells, line, opening, rows, slowOnes, selected] = [[], 'fine', false, [], [], 'b'];
  Object.assign(finger, { at: 0, swipe: null });
  runs = ['b'];
  draw();
});
afterEach(() => jest.useRealTimers());

test('on a normal line the two beside come one after the other, once the open chat is there', () => {
  expect(pass(650)).toEqual({ mounted: ['b'], empty: ['c', 'a'] });
  expect(pass(150).mounted).toEqual(['b', 'c']);
  expect(pass(300).mounted).toEqual(['b', 'c', 'a']);
  expect(screen.empty).toEqual([]);
});

test('none comes while a chat opens or a finger is there', () => {
  opening = true;
  expect(pass(3_000).mounted).toEqual(['b']);
  opening = false;
  finger.at = Infinity;
  expect(pass(3_000).mounted).toEqual(['b']);
});

test('over a slow line none comes, however long nobody does anything, nor in a swipe', () => {
  line = 'slow';
  expect(pass(60_000).mounted).toEqual(['b']);
  finger.swipe();
  expect(pass(1_000)).toEqual({ mounted: ['b'], empty: ['c', 'a'] });
  // It got faster.
  line = 'fine';
  expect(pass(2_000).mounted).toEqual(['b', 'c', 'a']);
});

test('while a line is tried a swipe has both at once', () => {
  line = 'untried';
  expect(pass(3_000).mounted).toEqual(['b']);
  finger.swipe();
  expect(pass(50).mounted).toEqual(['b', 'c', 'a']);
});

test('over a slow line a chat the phone keeps rows of shows them, and loads once its tab is selected', () => {
  line = 'slow';
  rows = ['c'];
  expect(pass(3_000)).toEqual({ mounted: ['b', 'c held'], empty: ['a'] });
  // Its rows came meanwhile.
  rows = ['a', 'c'];
  expect(pass(1_100)).toEqual({ mounted: ['b', 'c held', 'a held'], empty: [] });
  selected = 'c';
  runs = ['b', 'c'];
  draw();
  // The one left behind doesn't load now that it is no longer beside the selected one.
  expect(screen).toEqual({ mounted: ['b', 'c', 'a held'], empty: ['d'] });
  expect(pass(20_000)).toEqual({ mounted: ['b', 'c', 'a held'], empty: ['d'] });
  selected = 'b';
  draw();
  expect(screen.mounted).toEqual(['b', 'c', 'a held']);
  line = 'fine';
  expect(pass(2_000).mounted).toEqual(['b', 'c', 'a']);
});

test('a swipe that begins early shows the rows at once, and the place is empty again when they are gone', () => {
  line = 'slow';
  rows = ['a', 'c'];
  finger.swipe();
  expect(pass(50).mounted).toEqual(['b', 'c held', 'a held']);
  rows = ['a'];
  // It stays one that doesn't load.
  expect(pass(2_000)).toEqual({ mounted: ['b', 'a held'], empty: ['c'] });
  rows = [];
  expect(pass(2_000)).toEqual({ mounted: ['b'], empty: ['c', 'a'] });
});

test('the chat of a computer with a fast line loads beside one with a slow line', () => {
  slowOnes = ['c'];
  rows = ['c'];
  pass(3_000);
  expect([...screen.mounted].sort()).toEqual(['a', 'b', 'c held']);
});
