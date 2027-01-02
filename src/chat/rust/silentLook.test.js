// When an open question makes the app look at its connection (`silentLook.ts`), on a clock and a line of its own.
import { afterAll, afterEach, beforeEach, expect, jest, mock, test } from 'bun:test';

const native = { ...(await import('../../../modules/ghostex-native/src')) };
let linkStats;
mock.module('../../../modules/ghostex-native/src', () => ({
  ...native,
  GhostexNative: {
    get linkStats() {
      return linkStats;
    },
  },
}));
const { lookWhenSilent } = await import('./silentLook');
afterAll(() => mock.module('../../../modules/ghostex-native/src', () => native));

const flush = globalThis.setImmediate;
let bytesIn;
let heardAt;
let counts;
let looks;
let begun;
let stop;
const ask = () => {
  begun = Date.now();
  stop = lookWhenSilent('one', {
    heardAt: () => heardAt,
    counts: () => counts,
    suspect: () => looks.push(Date.now() - begun),
  });
};
/** Lets `ms` pass while `perSecond` bytes come in every second. */
const pass = async (ms, perSecond = 0) => {
  for (let left = ms; left > 0; left -= 50) {
    bytesIn += perSecond / 20;
    jest.advanceTimersByTime(50);
    await new Promise(flush);
  }
};
/** An answer to something else: a check's is small. */
const hears = (bytes = 200) => {
  bytesIn += bytes;
  heardAt = Date.now();
};
/** A line of 400 kbit/s. */
const SLOW = 50_000;
beforeEach(() => {
  jest.useFakeTimers();
  [bytesIn, heardAt, counts, looks] = [5_000, 0, true, []];
  linkStats = async () => ({ bytesIn });
});
afterEach(() => {
  stop();
  expect(jest.getTimerCount()).toBe(0);
  jest.useRealTimers();
});

test('a question that gets nothing back is looked after once, a second later', async () => {
  ask();
  await pass(15_000);
  expect(looks).toEqual([1_000]);
});

test('a sign of life in that second does not use the look up', async () => {
  // As in the lab: the answer to an earlier check, rows for another 0.6 s, then silence.
  ask();
  await pass(100, SLOW);
  hears();
  await pass(600, SLOW);
  await pass(10_000);
  expect(looks.length).toBe(1);
  expect(looks[0]).toBeGreaterThanOrEqual(1_700);
  expect(looks[0]).toBeLessThanOrEqual(2_250);
});

test('a line that falls silent after it was found alive is looked at again', async () => {
  ask();
  await pass(1_000, SLOW);
  expect(looks).toEqual([1_000]);
  await pass(400, SLOW);
  hears();
  await pass(2_000, SLOW);
  await pass(8_000);
  expect(looks.length).toBe(2);
  expect(looks[1]).toBeGreaterThanOrEqual(4_400);
  expect(looks[1]).toBeLessThanOrEqual(4_950);
});

test('a slow line that works is not asked again and again, nor a computer that takes its time', async () => {
  ask();
  await pass(12_000, SLOW);
  expect(looks).toEqual([1_000]);
  stop();

  looks = [];
  ask();
  // Each look is answered, and nothing else comes.
  for (let second = 0; second < 15; second += 1) {
    await pass(1_000);
    if (looks.length > 0) hears();
  }
  expect(looks).toEqual([1_000]);
});

test('it ends with the answer, with the connection, and after twenty seconds', async () => {
  ask();
  await pass(500, SLOW);
  stop();
  await pass(5_000);
  expect(looks).toEqual([]);

  ask();
  await pass(700, SLOW);
  hears();
  counts = false;
  await pass(5_000);
  expect(looks).toEqual([]);

  counts = true;
  ask();
  await pass(21_000, SLOW);
  looks = [];
  await pass(5_000);
  expect(looks).toEqual([]);
});

test('without a count of what came in there is one look, as before', async () => {
  linkStats = undefined;
  ask();
  await pass(10_000);
  expect(looks).toEqual([1_000]);
  ask();
  looks = [];
  await pass(100);
  hears();
  await pass(10_000);
  expect(looks).toEqual([]);

  // A count that never comes, or fails, changes nothing about the first one.
  const fails = async () => Promise.reject(new Error('gone'));
  for (const none of [async () => null, fails, () => new Promise(() => undefined)]) {
    linkStats = none;
    [looks, heardAt] = [[], 0];
    ask();
    await pass(5_000);
    expect(looks).toEqual([1_000]);
    stop();
  }
});
