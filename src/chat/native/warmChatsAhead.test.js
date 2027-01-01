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
mock.module('react', () => ({ ...real.react, ...hooks }));
mock.module('react-native', () => ({ ...reactNative, AppState: { currentState: 'active' } }));
mock.module('../rust/besideAhead', () => ({
  ...real.beside,
  besideMayLoad: () => line === 'fine',
  besideLoadsInSwipe: () => line !== 'slow',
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
const beside = ['c', 'a'].map((key) => ({ sessionKey: key, chat: chat(key), ahead: true }));
const finger = { at: 0, swipe: null };
let screen;
/** Draws until nothing changes; what is mounted, and which tabs only have an empty place. */
const draw = () => {
  do {
    [at, dirty, effects] = [0, false, []];
    const tree = WarmChats({
      active: chat('b'),
      activeIsNew: false,
      selectedKey: 'b',
      shown: true,
      beside,
      openKeys: ['a', 'b', 'c'],
      pager: {},
      pan: {},
      finger,
      render: (target) => ({ mounted: target.sessionKey }),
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
  [cells, line, opening, finger.at, finger.swipe] = [[], 'fine', false, 0, null];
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
