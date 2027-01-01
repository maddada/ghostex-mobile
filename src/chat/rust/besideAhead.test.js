// When the chats of the tabs beside the open one may load before anybody goes there (`besideAhead.ts`).
import { afterAll, beforeEach, expect, jest, mock, test } from 'bun:test';

const real = {
  host: { ...(await import('./host')) },
  lineSpeed: { ...(await import('./lineSpeed')) },
  readAhead: { ...(await import('./readAhead')) },
};
/** What is known of each line, what runs, and how long nobody waited for anything. */
let stands = {};
let rests = 0;
let running = [];
let quietFor = 10_000;
let tries = [];
/** What a try finds out: null for nothing. */
let proves = null;
/** The chats whose kept rows are old, and the ones they were read anew of. */
let old = [];
let read = [];
let busy = false;
mock.module('./host', () => ({
  ...real.host,
  runningRustChatHost: ({ sessionId }) => (running.includes(sessionId) ? {} : null),
}));
mock.module('./lineSpeed', () => ({
  ...real.lineSpeed,
  lineStands: (id) => stands[id] ?? 'untried',
  lineRestsFor: () => rests,
  tryLine: async ({ machine, sessionId }, stopped) => {
    tries.push([sessionId, stopped()]);
    if (proves !== null) stands[machine.id] = proves;
  },
}));
mock.module('./readAhead', () => ({
  ...real.readAhead,
  somebodyWaits: (quietMs) => quietFor < quietMs,
  inTurn: (work) => (busy ? null : work()),
  keepLastRows: ({ sessionId }) => (busy || !old.includes(sessionId) ? null : (read.push(sessionId), Promise.resolve())),
}));
const { besideLoadsInSwipe, besideMayLoad } = await import('./besideAhead');
afterAll(() => {
  mock.module('./host', () => real.host);
  mock.module('./lineSpeed', () => real.lineSpeed);
  mock.module('./readAhead', () => real.readAhead);
});

let computers = 0;
let id;
beforeEach(() => {
  id = `beside-${(computers += 1)}`;
  [stands, rests, running, quietFor, tries, proves] = [{}, 0, [], 10_000, [], null];
  [old, read, busy] = [[], [], false];
});
const chat = (sessionId = 's') => ({ machine: { id, name: 'One' }, projectId: 'p', sessionId });
const look = async (target = chat()) => {
  const may = besideMayLoad(target);
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  return may;
};

test('on a normal line they load as before', async () => {
  stands[id] = 'fine';
  expect(await look()).toBe(true);
  expect(besideLoadsInSwipe(chat())).toBe(true);
  expect(tries).toEqual([]);
});

test('on a slow line none does, not in a swipe either, but one that runs already may', async () => {
  stands[id] = 'slow';
  rests = 50_000;
  expect(await look()).toBe(false);
  expect(besideLoadsInSwipe(chat())).toBe(false);
  expect(tries).toEqual([]);
  running = ['runs'];
  expect(await look(chat('runs'))).toBe(true);
  expect(besideLoadsInSwipe(chat('runs'))).toBe(true);
});

test('a slow line is tried again after its rest, once nobody waits for anything, and they load when it got faster', async () => {
  stands[id] = 'slow';
  quietFor = 2_000;
  expect(await look()).toBe(false);
  expect(tries).toEqual([]);
  quietFor = 3_000;
  expect(await look()).toBe(false);
  expect(tries).toEqual([['s', false]]);
  proves = 'fine';
  expect(await look()).toBe(false);
  expect(await look()).toBe(true);
});

test('a line nothing is known of is tried first, but a swipe does not wait for that', async () => {
  expect(besideLoadsInSwipe(chat())).toBe(true);
  quietFor = 300;
  expect(await look()).toBe(false);
  expect(tries).toEqual([]);
  quietFor = 500;
  proves = 'slow';
  expect(await look()).toBe(false);
  expect(tries.length).toBe(1);
  rests = 60_000;
  for (let time = 0; time < 9; time += 1) expect(await look()).toBe(false);
  expect(tries.length).toBe(1);
});

test('a line no try can tell anything about stays unknown, and is tried every two seconds', async () => {
  jest.useFakeTimers();
  try {
    for (let time = 0; time < 40; time += 1) {
      expect(await look()).toBe(false);
      jest.advanceTimersByTime(250);
    }
    expect(tries.length).toBe(5);
    // A swipe has them all the same.
    expect(besideLoadsInSwipe(chat())).toBe(true);
    proves = 'fine';
    await look();
    expect(await look()).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

test('over a slow line the last rows are read once nobody waits, before the line is tried again', async () => {
  stands[id] = 'slow';
  old = ['s'];
  quietFor = 2_000;
  expect(await look()).toBe(false);
  expect(read).toEqual([]);
  quietFor = 3_000;
  expect(await look()).toBe(false);
  expect([read, tries]).toEqual([['s'], []]);
  // While the line rests from its tries as well.
  rests = 60_000;
  await look();
  expect(read).toEqual(['s', 's']);
  // On a good line nothing of the kind, the whole chat loads.
  stands[id] = 'fine';
  expect(await look()).toBe(true);
  expect(read.length).toBe(2);
});

test('nothing is tried while something else comes ahead', async () => {
  busy = true;
  old = ['s'];
  for (const line of ['slow', 'untried']) {
    stands[id] = line;
    expect(await look()).toBe(false);
  }
  expect([read, tries]).toEqual([[], []]);
});
