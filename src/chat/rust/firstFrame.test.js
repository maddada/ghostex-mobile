// Whether the read of all rows waits for a chat's first frame, and for how long (`firstFrame.ts`).
import { afterAll, afterEach, beforeEach, expect, jest, mock, test } from 'bun:test';

const real = {
  native: { ...(await import('../../../modules/ghostex-native/src')) },
  link: { ...(await import('./machine-link')) },
  budget: { ...(await import('../../remote/channelBudget')) },
};
let generation = 1;
mock.module('../../remote/channelBudget', () => ({ ...real.budget, connectionGeneration: () => generation }));
let bytesIn = 0;
let asked = 0;
let linkStats;
let way = 'ssh';
/** Answers a round trip over SSH; undefined in an app build that has none. */
let ping;
let pings = 0;
/** Each look at the connection that was begun, and whether it was called off again. */
let looks = [];
mock.module('../../../modules/ghostex-native/src', () => ({
  ...real.native,
  GhostexNative: {
    get linkStats() {
      return linkStats;
    },
    get pingConnection() {
      return ping === undefined ? undefined : (...args) => ((pings += 1), ping(...args));
    },
  },
}));
mock.module('./machine-link', () => ({
  ...real.link,
  chatMachineLink: () => ({
    socketWay: () => way,
    suspectUnlessAnswered: () => {
      const look = { at: Date.now(), off: false };
      looks.push(look);
      return () => (look.off = true);
    },
  }),
}));
const { FirstFrame } = await import('./firstFrame');
afterAll(() => {
  mock.module('../../../modules/ghostex-native/src', () => real.native);
  mock.module('./machine-link', () => real.link);
  mock.module('../../remote/channelBudget', () => real.budget);
});

const flush = globalThis.setImmediate;
/** Lets `ms` pass while `perSecond` bytes come in every second. */
const pass = async (ms, perSecond = 0) => {
  for (let left = ms; left > 0; left -= 50) {
    bytesIn += perSecond / 20;
    jest.advanceTimersByTime(50);
    await new Promise(flush);
  }
};
let frame;
/** What became of the read of all rows: `waits`, `goes` or `came`, and after how long. */
const hold = () => {
  const since = Date.now();
  const read = { is: 'waits' };
  const held = frame.hold();
  if (held === null) return { is: 'goes', after: 0 };
  void held.then(() => Object.assign(read, { is: frame.owed() ? 'goes' : 'came', after: Date.now() - since }));
  return read;
};
/** A line of 400 kbit/s. */
const SLOW = 50_000;
beforeEach(() => {
  jest.useFakeTimers();
  [bytesIn, asked, way, looks, ping, pings] = [5_000, 0, 'ssh', [], undefined, 0];
  linkStats = async () => (asked++, { rttMs: 300, silentMs: 0, bytesIn, bytesOut: 0 });
  frame = new FirstFrame({ id: 'one' });
});
afterEach(() => {
  frame.stop();
  expect(jest.getTimerCount()).toBe(0);
  jest.useRealTimers();
});

test('while rows come in the read waits, and is not needed once the frame is here', async () => {
  frame.expect();
  await pass(2_500, SLOW);
  const read = hold();
  await pass(3_000, SLOW);
  expect(read.is).toBe('waits');
  frame.came();
  await pass(50);
  expect(read.is).toBe('came');
  expect(frame.owed()).toBe(false);
  expect(looks).toEqual([{ at: expect.any(Number), off: true }]);
});

test('where nothing comes the read goes out at once, as it always did', async () => {
  frame.expect();
  await pass(2_500);
  expect(hold()).toEqual({ is: 'goes', after: 0 });
});

test('a connection that dies before the read is looked at when it always was', async () => {
  // Asleep, so that the read is let go before the look.
  frame = new FirstFrame({ id: 'one' }, () => true);
  frame.expect();
  frame.answered({ epoch: 0 });
  await pass(1_200, SLOW);
  await pass(1_300);
  const at = Date.now();
  const read = hold();
  // The read itself would have begun this look now.
  expect(looks).toEqual([{ at, off: false }]);
  // Nothing came, so it still takes place, however soon the read was let go. Those after it are the read's own.
  await pass(1_000);
  expect(looks).toEqual([{ at, off: false }]);
  await pass(1_000);
  expect(looks).toEqual([{ at, off: true }]);
  expect(read.is).toBe('goes');
  expect(read.after).toBeLessThanOrEqual(500);
});

test('the read goes out as soon as another connection takes the place of one that died', async () => {
  frame.expect();
  await pass(2_500, SLOW);
  const read = hold();
  await pass(4_000, SLOW);
  await pass(1_800);
  expect(read.is).toBe('waits');
  generation += 1;
  await pass(300);
  expect(read.is).toBe('goes');
});

test('without another one it goes three seconds after the last rows', async () => {
  frame.expect();
  await pass(2_500, SLOW);
  const read = hold();
  await pass(4_000, SLOW);
  await pass(2_700);
  expect(read.is).toBe('waits');
  await pass(600);
  expect(read.is).toBe('goes');
});

test('a packet lost on a very slow line does not let it go', async () => {
  // As at 200 kbit/s in the lab: nothing from 2.0 to 4.4 s.
  frame.expect();
  await pass(2_000, 25_000);
  await pass(600);
  const read = hold();
  await pass(1_800);
  expect(read.is).toBe('waits');
  await pass(3_000, 25_000);
  frame.came();
  await pass(50);
  expect(read.is).toBe('came');
});

test('of a chat that sleeps it goes as soon as before', async () => {
  frame = new FirstFrame({ id: 'one' }, () => true);
  frame.expect();
  await pass(1_000, SLOW);
  frame.answered({ epoch: 0 });
  await pass(1_500, SLOW);
  const read = hold();
  await pass(1_200);
  expect(read.is).toBe('waits');
  await pass(600);
  expect(read.is).toBe('goes');
});

test('a short standstill is not the end, and the checks of the connection are not rows', async () => {
  frame.expect();
  await pass(2_500, SLOW);
  const read = hold();
  for (let round = 0; round < 3; round += 1) {
    await pass(1_200);
    await pass(300, SLOW);
  }
  expect(read.is).toBe('waits');
  await pass(3_500, 200);
  expect(read.is).toBe('goes');
});

test('other answers on the line do not hold the read back for ever, and less where no frame may come', async () => {
  frame.expect();
  frame.answered({ epoch: 17 });
  await pass(2_500, SLOW);
  const followed = hold();
  await pass(19_900, SLOW);
  expect(followed.is).toBe('waits');
  await pass(400, SLOW);
  expect(followed.is).toBe('goes');

  frame = new FirstFrame({ id: 'one' }, () => true);
  frame.expect();
  await pass(1_000, SLOW);
  frame.answered({ epoch: 0 });
  await pass(1_500, SLOW);
  const asleep = hold();
  await pass(3_900, SLOW);
  expect(asleep.is).toBe('waits');
  await pass(400, SLOW);
  expect(asleep.is).toBe('goes');
});

test('without a count of what came in, or beside SSH, the read goes out at once', async () => {
  linkStats = undefined;
  frame.expect();
  expect(frame.owed()).toBe(true);
  await pass(2_500, SLOW);
  expect(hold().after).toBe(0);

  for (const none of [async () => null, async () => Promise.reject(new Error('gone')), () => new Promise(() => undefined)]) {
    linkStats = none;
    frame = new FirstFrame({ id: 'one' });
    frame.expect();
    await pass(2_500, SLOW);
    expect(hold().after).toBe(0);
    frame.stop();
  }

  linkStats = async () => ({ bytesIn });
  way = 'direct';
  frame = new FirstFrame({ id: 'one' });
  frame.expect();
  await pass(2_500, SLOW);
  expect(hold().after).toBe(0);
});

test('a question that gets no answer any more lets the read go', async () => {
  frame.expect();
  await pass(2_500, SLOW);
  const read = hold();
  linkStats = () => new Promise(() => undefined);
  await pass(3_500, SLOW);
  expect(read.is).toBe('goes');
});

test('a connection that took the place of another counts from its own beginning', async () => {
  frame.expect();
  await pass(2_500, SLOW);
  const read = hold();
  bytesIn = 0;
  await pass(3_000, SLOW);
  expect(read.is).toBe('waits');
});

test('on a good line nobody asks how much came in, and a chat nobody reads on is not watched for ever', async () => {
  frame.expect();
  await pass(300, SLOW);
  frame.came();
  frame.expect();
  await pass(5_000);
  expect(asked).toBe(0);

  frame = new FirstFrame({ id: 'one' });
  frame.expect();
  await pass(12_000);
  expect(jest.getTimerCount()).toBe(0);
});

test('a second read beside one that waits goes out, and the first still gets its answer', async () => {
  frame.expect();
  await pass(2_500, SLOW);
  const read = hold();
  expect(hold()).toEqual({ is: 'goes', after: 0 });
  frame.came();
  await pass(50);
  expect(read.is).toBe('came');
});

test('a chat that ends tells nobody', async () => {
  frame.expect();
  await pass(2_500, SLOW);
  const read = hold();
  frame.stop();
  await pass(3_000);
  expect(read.is).toBe('waits');
});

const after = (ms) => new Promise((resolve) => setTimeout(() => resolve(ms), ms));
/** A chat straight through the tunnel, whose one row was answered; SSH counts nothing of it. */
const direct = async (row = { epoch: 7 }) => {
  way = 'direct';
  ping ??= () => after(300);
  frame.expect();
  await pass(600);
  frame.answered(row);
  await pass(1_900);
};

test('straight through the tunnel the read waits while the way lives, until the frame is here', async () => {
  await direct();
  // Nothing is asked for a chat that comes in time.
  expect(pings).toBe(0);
  const read = hold();
  await pass(6_000);
  expect(read.is).toBe('waits');
  // One round trip at a time, a second apart.
  expect(pings).toBeGreaterThanOrEqual(3);
  expect(pings).toBeLessThanOrEqual(5);
  frame.came();
  await pass(50);
  expect(read.is).toBe('came');
  expect(looks).toEqual([{ at: expect.any(Number), off: true }]);
  const before = pings;
  await pass(3_000);
  expect(pings).toBe(before);
});

test('a way that lives does not show that the frame is coming: the read goes out after 12 s', async () => {
  await direct();
  const read = hold();
  await pass(11_900);
  expect(read.is).toBe('waits');
  await pass(500);
  expect(read.is).toBe('goes');
});

test('on a slow line the round trip may wait behind the chat, but not for ever', async () => {
  ping = () => after(6_500);
  await direct();
  const read = hold();
  await pass(10_000);
  expect(read.is).toBe('waits');
  frame.stop();

  frame = new FirstFrame({ id: 'two' });
  ping = (_id, timeoutMs) => after(timeoutMs).then(() => Promise.reject(new Error('E_TIMEOUT')));
  await direct();
  const silent = hold();
  await pass(7_900);
  expect(silent.is).toBe('waits');
  await pass(500);
  expect(silent.is).toBe('goes');
  await pass(1_000);
});

test('SSH that is still signing in beside it does not send the read out', async () => {
  let up = false;
  ping = () => (up ? after(300) : Promise.reject(new Error('E_NOT_CONNECTED')));
  await direct();
  const read = hold();
  await pass(3_000);
  up = true;
  await pass(7_000);
  expect(read.is).toBe('waits');
});

test('a chat that sleeps, one whose row did not come, an older app build: the read goes out as always', async () => {
  frame = new FirstFrame({ id: 'one' }, () => true);
  await direct({ epoch: 0 });
  expect(hold()).toEqual({ is: 'goes', after: 0 });
  frame.stop();
  frame = new FirstFrame({ id: 'two' });
  await direct(null);
  expect(hold()).toEqual({ is: 'goes', after: 0 });
  frame.stop();
  frame = new FirstFrame({ id: 'three' });
  await direct();
  ping = undefined;
  expect(hold()).toEqual({ is: 'goes', after: 0 });
});

test('with the connection replaced or the socket gone the read goes out at once', async () => {
  await direct();
  const replaced = hold();
  await pass(1_000);
  generation += 1;
  await pass(300);
  expect(replaced.is).toBe('goes');
  frame.stop();
  frame = new FirstFrame({ id: 'two' });
  await direct();
  const gone = hold();
  await pass(1_000);
  way = null;
  await pass(300);
  expect(gone.is).toBe('goes');
  await pass(1_000);
});

/** Nobody had the chat open for a while: its row comes back at once, and the core wants all rows 250 ms later. */
const unfollowed = async (asleep) => {
  frame = new FirstFrame({ id: 'one' }, asleep);
  frame.expect();
  await pass(150);
  frame.answered({ epoch: 0 });
  await pass(250);
};

test('a chat nobody had open waits for its frame like any other, both ways', async () => {
  await unfollowed(() => false);
  const ssh = hold();
  await pass(1_200, 1_000_000);
  expect(ssh.is).toBe('waits');
  await pass(15_000, SLOW);
  expect(ssh.is).toBe('waits');
  frame.came();
  await pass(50);
  expect(ssh.is).toBe('came');

  [way, ping] = ['direct', () => after(50)];
  await unfollowed(() => false);
  const straight = hold();
  await pass(10_000);
  expect(straight.is).toBe('waits');
  frame.came();
  await pass(50);
  expect(straight.is).toBe('came');
});

test('where no row of it comes, the read goes out after a while all the same', async () => {
  await unfollowed(() => false);
  const at = Date.now();
  const ssh = hold();
  await pass(2_500);
  expect(ssh.is).toBe('waits');
  // The look at the connection is not held up with it.
  expect(looks).toEqual([{ at, off: false }]);
  await pass(1_000);
  expect(ssh.is).toBe('goes');
  // The count itself gets no answer.
  linkStats = () => new Promise(() => undefined);
  await unfollowed(() => false);
  const uncounted = hold();
  await pass(2_500);
  expect(uncounted.is).toBe('goes');
});

test('one that falls asleep meanwhile is not waited for any longer', async () => {
  let asleep = false;
  [way, ping] = ['direct', () => after(50)];
  await unfollowed(() => asleep);
  const read = hold();
  await pass(1_000);
  expect(read.is).toBe('waits');
  asleep = true;
  await pass(300);
  expect(read.is).toBe('goes');
});
