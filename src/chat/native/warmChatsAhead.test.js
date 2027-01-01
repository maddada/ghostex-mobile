// Which chats beside the open one `WarmChats.tsx` mounts and starts before anybody goes there, and when. There is no React renderer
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
  useCallback: (run, deps) => {
    const own = cell(() => ({}));
    if (own.deps === undefined || !deps.every((value, index) => Object.is(value, own.deps[index]))) Object.assign(own, { deps, run });
    return own.run;
  },
  useEffect,
  useLayoutEffect: useEffect,
  startTransition: (run) => run(),
};
/** What is known of the line. */
let line = 'fine';
let opening = false;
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
  lineIsSlow: ({ sessionId }) => !free(sessionId) && (line === 'slow' || slowOnes.includes(sessionId)),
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
const besides = { b: tabsBeside('c', 'a'), c: tabsBeside('d', 'b'), d: tabsBeside('e', 'c') };
const open = ['a', 'b', 'c', 'd', 'e'];
const finger = { at: 0, swipe: null };
let selected;
let screen;
/** Draws until nothing changes: the chats that are mounted (`c waits`: not started), and the tabs with an empty place. */
const draw = () => {
  do {
    [at, dirty, effects] = [0, false, []];
    const tree = WarmChats({
      active: chat(selected),
      activeIsNew: false,
      selectedKey: selected,
      shown: true,
      beside: besides[selected],
      openKeys: open,
      pager: {},
      pan: {},
      finger,
      render: (target, parked, starts) => ({
        mounted: starts || !parked ? target.sessionKey : `${target.sessionKey} waits`,
      }),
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
  [cells, line, opening, slowOnes, selected] = [[], 'fine', false, [], 'b'];
  Object.assign(finger, { at: 0, swipe: null });
  runs = ['b'];
  draw();
});
afterEach(() => jest.useRealTimers());

const go = (key) => {
  [selected, runs] = [key, [...runs, key]];
  draw();
};

test('on a normal line the two beside are mounted, then start, one after the other', () => {
  expect(pass(650)).toEqual({ mounted: ['b'], empty: ['c', 'a'] });
  expect(pass(50).mounted).toEqual(['b', 'c waits']);
  expect(pass(100).mounted).toEqual(['b', 'c waits', 'a waits']);
  expect(pass(100).mounted).toEqual(['b', 'c', 'a waits']);
  expect(pass(100)).toEqual({ mounted: ['b', 'c', 'a'], empty: [] });
  // Nothing is left to look for.
  expect(jest.getTimerCount()).toBe(0);
});

test('while a chat opens they are mounted and do not start, with a finger there neither', () => {
  opening = true;
  expect(pass(3_000).mounted).toEqual(['b', 'c waits', 'a waits']);
  opening = false;
  finger.at = Infinity;
  expect(pass(3_000).mounted).toEqual(['b', 'c waits', 'a waits']);
  finger.at = 0;
  expect(pass(500).mounted).toEqual(['b', 'c', 'a']);
});

test('over a slow line they do not start, however long nobody does anything, nor in a swipe', () => {
  line = 'slow';
  finger.swipe();
  expect(pass(50)).toEqual({ mounted: ['b', 'c waits', 'a waits'], empty: [] });
  expect(pass(60_000).mounted).toEqual(['b', 'c waits', 'a waits']);
  // It got faster.
  line = 'fine';
  expect(pass(2_000).mounted).toEqual(['b', 'c', 'a']);
});

test('over a slow line one starts once its tab is selected, and the one left behind does not', () => {
  line = 'slow';
  pass(3_000);
  go('c');
  expect(screen.mounted).toEqual(['b', 'c', 'a waits']);
  // It has started for good, however short it was selected.
  go('b');
  expect(screen.mounted).toEqual(['b', 'c', 'a waits']);
  go('c');
  expect(pass(20_000).mounted).toEqual(['b', 'c', 'a waits', 'd waits']);
  go('b');
  expect(pass(20_000).mounted).toEqual(['b', 'c', 'a waits', 'd waits']);
  line = 'fine';
  expect(pass(3_000).mounted).toEqual(['b', 'c', 'a', 'd']);
});

test('one left behind starts while nothing is known of the line, as it did before', () => {
  line = 'untried';
  expect(pass(3_000).mounted).toEqual(['b', 'c waits', 'a waits']);
  go('c');
  expect(pass(2_000).mounted).toEqual(['b', 'c', 'a', 'd waits']);
});

test('one that is no longer mounted is not waited for, and waits again when it comes back', () => {
  line = 'slow';
  pass(3_000);
  go('c');
  pass(3_000);
  go('d');
  // Four at most.
  expect(pass(3_000).mounted).toEqual(['b', 'c', 'd', 'e waits']);
  go('c');
  go('b');
  expect(pass(3_000).mounted).toEqual(['b', 'c', 'd', 'a waits']);
});

test('the chat of a computer with a fast line starts beside one with a slow line', () => {
  slowOnes = ['c'];
  expect(pass(3_000).mounted).toEqual(['b', 'c waits', 'a']);
});
