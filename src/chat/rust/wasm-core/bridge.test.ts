import { reactNative } from '../../../../test/setup';
import { PAGE_RETRY_AFTER_GIVE_UP_MS, PAGE_SILENCE_FORGET_MS, PAGE_SILENCE_LIMITS_MS } from './pageLoad';

// The repo has no types for `bun:test`.
declare const require: (name: string) => any;
const { afterAll, afterEach, beforeEach, expect, jest, mock, test } = require('bun:test');

const appState = { currentState: 'active', changed: [] as (() => void)[] };
mock.module('react-native', () => ({
  ...reactNative,
  AppState: {
    get currentState() {
      return appState.currentState;
    },
    addEventListener: (_event: string, listener: () => void) => {
      appState.changed.push(listener);
      return { remove: () => undefined };
    },
  },
}));
/** The id of every request the page got. */
const posted: number[] = [];
const realNative = { ...require('../../../../modules/ghostex-native/src') };
mock.module('../../../../modules/ghostex-native/src', () => ({
  ...realNative,
  GhostexNative: {
    postToWebView: (_tag: number, script: string) => void posted.push(JSON.parse(script.slice(script.indexOf('{'), -1)).id),
  },
}));
afterAll(() => {
  mock.module('react-native', () => reactNative);
  mock.module('../../../../modules/ghostex-native/src', () => realNative);
});

const { wasmCoreBridge } = require('./bridge');
type Bridge = typeof import('./bridge').wasmCoreBridge;

const realNow = performance.now.bind(performance);
let clock = 0;
let bridge: Bridge;

/** Time passes for the timers and for both clocks, a second at a time. */
function pass(ms: number): void {
  for (let left = ms; left > 0; left -= 1_000) {
    const step = Math.min(left, 1_000);
    clock += step;
    jest.advanceTimersByTime(step);
  }
}

function pageUp(): void {
  bridge.mounted();
  bridge.receive('{"type":"ready"}');
  bridge.attach(1, null);
}

const settled = async () => {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
};

/** Asks the page something and answers what becomes of it. */
async function ask(op = 'new', options?: { timeoutMs?: number }): Promise<{ id: number; end: () => string }> {
  let end = 'waiting';
  bridge.call({ op }, options).then(
    () => (end = 'answered'),
    (error: { code: string }) => (end = error.code),
  );
  await settled();
  return { id: posted[posted.length - 1], end: () => end };
}

const answer = (id: number) => bridge.receive(JSON.stringify({ id, ok: true, result: 1 }));

function inFront(front: boolean): void {
  appState.currentState = front ? 'active' : 'background';
  for (const listener of appState.changed) listener();
}

/** The page is asked, says nothing for `ms`, and comes up again when it was restarted. */
async function staysSilent(ms: number): Promise<boolean> {
  const before = bridge.reloadKey();
  const asked = await ask();
  pass(ms - 1_000);
  expect(bridge.reloadKey()).toBe(before);
  expect(bridge.currentPage()).not.toBeNull();
  pass(1_000);
  await settled();
  expect(asked.end()).toBe('lost');
  pass(1_000);
  if (bridge.reloadKey() === before) return false;
  pageUp();
  return true;
}

beforeEach(() => {
  jest.useFakeTimers();
  performance.now = () => clock;
  appState.currentState = 'active';
  appState.changed = [];
  bridge = new (wasmCoreBridge.constructor as new () => Bridge)();
  pageUp();
});

afterEach(() => {
  jest.useRealTimers();
  performance.now = realNow;
});

test('a page that stops answering is started again, and answers again', async () => {
  let lost = 0;
  bridge.onLost(() => (lost += 1));
  expect(await staysSilent(PAGE_SILENCE_LIMITS_MS[0])).toBe(true);
  expect(lost).toBe(1);
  const again = await ask();
  answer(again.id);
  await settled();
  expect(again.end()).toBe('answered');
});

test('a slow page that still says something is left alone', async () => {
  const key = bridge.reloadKey();
  const slow = await ask('query');
  for (let turn = 0; turn < 10; turn += 1) {
    const other = await ask();
    pass(PAGE_SILENCE_LIMITS_MS[0] - 5_000);
    answer(other.id);
  }
  answer(slow.id);
  await settled();
  expect(slow.end()).toBe('answered');
  pass(10 * PAGE_SILENCE_LIMITS_MS[0]);
  expect(bridge.reloadKey()).toBe(key);
});

test('each restart waits longer, and then the page is left alone until a chat opens a while later', async () => {
  const last = PAGE_SILENCE_LIMITS_MS.length - 1;
  for (const limit of PAGE_SILENCE_LIMITS_MS.slice(0, last)) expect(await staysSilent(limit)).toBe(true);
  expect(await staysSilent(PAGE_SILENCE_LIMITS_MS[last])).toBe(false);
  const key = bridge.reloadKey();
  const failure = await bridge.ready().then(
    () => null,
    (error: { code: string; message: string }) => error,
  );
  expect(failure?.code).toBe('unavailable');
  expect(failure?.message).toContain('stopped answering 3 times');

  pass(PAGE_RETRY_AFTER_GIVE_UP_MS);
  expect(bridge.reloadKey()).toBe(key);
  const up = bridge.ready();
  expect(bridge.reloadKey()).toBe(key + 1);
  pageUp();
  await up;
  expect(await staysSilent(PAGE_SILENCE_LIMITS_MS[0])).toBe(true);
});

test('a restart long ago no longer makes the wait longer', async () => {
  expect(await staysSilent(PAGE_SILENCE_LIMITS_MS[0])).toBe(true);
  const later = Date.now() + PAGE_SILENCE_FORGET_MS;
  jest.setSystemTime(later);
  expect(await staysSilent(PAGE_SILENCE_LIMITS_MS[0])).toBe(true);
});

test('the time stands still while the app is away', async () => {
  const key = bridge.reloadKey();
  const asked = await ask();
  pass(PAGE_SILENCE_LIMITS_MS[0] - 1_000);
  inFront(false);
  pass(20 * PAGE_SILENCE_LIMITS_MS[0]);
  await ask();
  pass(20 * PAGE_SILENCE_LIMITS_MS[0]);
  inFront(true);
  pass(PAGE_SILENCE_LIMITS_MS[0] - 1_000);
  await settled();
  expect(asked.end()).toBe('waiting');
  expect(bridge.currentPage()).not.toBeNull();
  pass(2_000);
  await settled();
  expect(asked.end()).toBe('lost');
  expect(bridge.reloadKey()).toBe(key + 1);
});

test('answers that came while the app itself was held up count', async () => {
  const key = bridge.reloadKey();
  const asked = await ask();
  pass(PAGE_SILENCE_LIMITS_MS[0] - 1_000);
  clock += 10_000;
  jest.advanceTimersByTime(1_000);
  expect(bridge.currentPage()).not.toBeNull();
  answer(asked.id);
  await settled();
  expect(asked.end()).toBe('answered');
  pass(10 * PAGE_SILENCE_LIMITS_MS[0]);
  expect(bridge.reloadKey()).toBe(key);
});

test('a page nobody waits for is not watched', async () => {
  const key = bridge.reloadKey();
  const asked = await ask('query', { timeoutMs: 5_000 });
  pass(10 * PAGE_SILENCE_LIMITS_MS[0]);
  await settled();
  expect(asked.end()).toBe('timeout');
  expect(bridge.reloadKey()).toBe(key);
});
