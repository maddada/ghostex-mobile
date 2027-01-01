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
/** How many round trips were asked for. */
let pings = 0;
/** Each look at the connection that was begun, and whether it was called off again. */
let looks = [];
mock.module('../../../modules/ghostex-native/src', () => ({
  ...real.native,
  GhostexNative: {
    get linkStats() {
      return linkStats;
    },
    pingConnection: async () => (pings += 1),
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
  [bytesIn, asked, way, looks, pings] = [5_000, 0, 'ssh', [], 0];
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

/** A chat straight through the tunnel, whose one row was answered; SSH counts nothing of it. */
const direct = async (row = { epoch: 7 }) => {
  way = 'direct';
  frame.expect();
  await pass(600);
  frame.answered(row);
  await pass(1_900);
};

test('straight through the tunnel the read waits until the frame is here, and nothing is asked meanwhile', async () => {
  await direct();
  const read = hold();
  await pass(10_000);
  expect(read.is).toBe('waits');
  frame.came();
  await pass(50);
  expect(read.is).toBe('came');
  expect(looks).toEqual([{ at: expect.any(Number), off: true }]);
  expect(pings).toBe(0);
});

test('a frame that never comes is not waited for longer than 12 s', async () => {
  await direct();
  const read = hold();
  await pass(11_900);
  expect(read.is).toBe('waits');
  await pass(500);
  expect(read.is).toBe('goes');
});

test('a chat that sleeps, one whose row did not come: the read goes out as always', async () => {
  frame = new FirstFrame({ id: 'one' }, () => true);
  await direct({ epoch: 0 });
  expect(hold()).toEqual({ is: 'goes', after: 0 });
  frame.stop();
  frame = new FirstFrame({ id: 'two' });
  await direct(null);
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

  way = 'direct';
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
  way = 'direct';
  await unfollowed(() => asleep);
  const read = hold();
  await pass(1_000);
  expect(read.is).toBe('waits');
  asleep = true;
  await pass(300);
  expect(read.is).toBe('goes');
});

test('the longest a chat is waited for does not depend on whether anybody had it open', async () => {
  way = 'direct';
  for (const open of [true, false]) {
    frame = new FirstFrame({ id: 'one' });
    const asked = Date.now();
    frame.expect();
    await pass(150);
    frame.answered({ epoch: open ? 7 : 0 });
    await pass(open ? 2_350 : 250);
    const read = hold();
    while (read.is === 'waits') await pass(50);
    expect(read.is).toBe('goes');
    expect(Math.abs(Date.now() - asked - 14_500)).toBeLessThanOrEqual(300);
    await pass(50);
  }
});
