// How a computer's line is tried before chats are loaded ahead over it (`lineSpeed.ts`), on an imitated line that all
// answers share, one behind the other, as on a real one.
import { afterAll, afterEach, beforeEach, expect, jest, mock, test } from 'bun:test';

const real = {
  transport: { ...(await import('./transport')) },
  health: { ...(await import('../../machines/connectionHealth')) },
  budget: { ...(await import('../../remote/channelBudget')) },
};
const { beginLinkTransfer, noteAsked } = await import('../../remote/linkActivity');
let generation = 1;
/** The line: how fast, how long the way is, and until when it carries what was asked for before. */
const line = { kbits: 400, wayMs: 300, freeAt: 0 };
const comes = (bytes) => {
  line.freeAt = Math.max(Date.now() + line.wayMs, line.freeAt) + (bytes * 8) / line.kbits;
  return new Promise((resolve) => setTimeout(resolve, line.freeAt - Date.now()));
};
/** What a chat's messages weigh, packed, each, and how many it has. Every answer says 2 KB more. */
let messageBytes = 300;
let messages = 400;
/** What the computer and the phone take for each message. */
let workMs = 0;
let reads = [];
/** The questions for one message, which time the way. */
let singles = 0;
let refused = false;
mock.module('./transport', () => ({
  ...real.transport,
  sessionChatRpc: async (machine, method, params) => {
    const some = Math.min(params.limit, messages);
    if (params.limit > 1) reads.push(params.limit);
    else singles += 1;
    const end = beginLinkTransfer(machine.id, 30_000);
    await comes(refused ? 100 : 2_000 + some * messageBytes);
    if (workMs > 0) await new Promise((resolve) => setTimeout(resolve, some * workMs));
    end(true);
    if (refused) return { error: { code: 'sessionNotFound', message: 'Gone.' } };
    return { result: { messages: 'x'.repeat((2_000 + some * messageBytes) * 3.3) }, error: null };
  },
}));
mock.module('../../machines/connectionHealth', () => ({
  ...real.health,
  roundTrip: async () => {
    const at = Date.now();
    await Promise.race([comes(100), new Promise((resolve) => setTimeout(resolve, 5_000))]);
    return Date.now() - at;
  },
}));
mock.module('../../remote/channelBudget', () => ({ ...real.budget, connectionGeneration: () => generation }));
const { clearlySlow, doubtLine, fastLine, judged, lineIsFast, lineRestsFor, lineStands, showsSlow, tryLine } = await import(
  './lineSpeed'
);
afterAll(() => {
  mock.module('./transport', () => real.transport);
  mock.module('../../machines/connectionHealth', () => real.health);
  mock.module('../../remote/channelBudget', () => real.budget);
});

const immediate = setImmediate;
const pass = async (ms) => {
  for (let left = ms; left > 0; left -= 10) {
    jest.advanceTimersByTime(10);
    await new Promise((resolve) => immediate(resolve));
  }
};
let computers = 0;
let id;
beforeEach(() => {
  jest.useFakeTimers();
  id = `line-${(computers += 1)}`;
  Object.assign(line, { kbits: 400, wayMs: 300, freeAt: 0 });
  [messageBytes, messages, workMs] = [300, 400, 0];
  refused = false;
  reads = [];
  singles = 0;
});
afterEach(() => jest.useRealTimers());
const target = () => ({ machine: { id, name: 'One' }, projectId: 'p', sessionId: 's' });
const tries = async (times = 1, stopped = () => false) => {
  for (let time = 0; time < times; time += 1) {
    void tryLine(target(), stopped);
    await pass(10_000);
  }
};
const fast = () => lineIsFast(id, Date.now());
/** Somebody opens a chat: its first read, then the small answers behind it. */
const opensChat = async (kilobytes) => {
  for (const bytes of [kilobytes * 1_000, 8_000, 4_000, 2_000, 2_000]) {
    const end = noteAsked(id);
    await comes(bytes);
    end(true);
  }
};

test('a line counts as fast when the largest chat would take half a second', () => {
  const kbits = (rate, kilobytes, wayMs, ownMs = 0) =>
    fastLine(kilobytes * 4_000, wayMs + ownMs + (kilobytes * 8_000) / rate, wayMs);
  for (const wayMs of [5, 150, 600]) {
    for (const kilobytes of [2, 3, 7, 13, 20, 60]) {
      for (const rate of [30, 100, 400, 600]) expect(kbits(rate, kilobytes, wayMs)).toBe(false);
      expect(kbits(10_000, kilobytes, wayMs)).toBe(true);
    }
    // What the computer and the phone do for 7 to 20 KB is not the line's fault.
    for (const kilobytes of [7, 13, 20]) expect(kbits(50_000, kilobytes, wayMs, 40)).toBe(true);
    // The 40 messages of real chats, 9.5 to 13.3 KB: at 1.2 Mbit/s they take 60 ms and more longer than the way.
    for (const kilobytes of [9.5, 11, 13.3]) {
      const real = (ms) => fastLine(kilobytes * 3_300, wayMs + ms, wayMs);
      const onLine = (rate) => (kilobytes * 8_000) / rate;
      expect([real(onLine(1_200)), real(onLine(1_200) + 20), real(onLine(400))]).toEqual([false, false, false]);
      expect([real(43), real(onLine(5_000) + 15)]).toEqual([true, true]);
    }
    // The larger the try, the closer to what was meant: 170 KB in half a second.
    expect([kbits(1_000, 13, wayMs), kbits(1_400, 20, wayMs), kbits(3_000, 20, wayMs)]).toEqual([false, false, true]);
  }
  expect(fastLine(0, 40, 5)).toBe(false);
  // Seen on a phone at 400 kbit/s: the way was timed behind the answers of a chat that just opened.
  expect(fastLine(48_000, 596, 603)).toBe(false);
  // On a fast line next door both are about the same.
  expect(fastLine(40_000, 30, 31)).toBe(true);
});

test('one slow try says little, two let the line rest, and then it takes two fast ones', () => {
  const once = judged(undefined, false, 400, 0);
  expect(once).toEqual({ slow: 1, proofs: 0, until: 0 });
  expect(judged(once, false, 400, 1_000).until).toBe(61_000);
  // The slower it is, the longer.
  expect(judged(once, false, 2_000, 1_000).until).toBe(201_000);
  expect(judged(once, false, 8_000, 1_000).until).toBe(601_000);
  const half = judged(judged(once, false, 400, 0), true, 20, 70_000);
  expect(half).toEqual({ slow: 2, proofs: 1, until: 0 });
  expect(judged(half, true, 20, 75_000)).toEqual({ slow: 0, proofs: 1, until: 375_000 });
  expect(judged(half, false, 400, 75_000).until).toBe(135_000);
  expect(judged(undefined, true, 20, 0)).toEqual({ slow: 0, proofs: 1, until: 300_000 });
});

test('a few messages try a line, and it is left alone after two slow tries', async () => {
  await tries();
  // So few are enough where they took long, and nothing more goes out.
  expect([reads, singles]).toEqual([[20], 1]);
  expect(fast()).toBe(false);
  expect(lineRestsFor(id, Date.now())).toBe(0);
  await tries();
  expect(fast()).toBe(false);
  expect(lineRestsFor(id, Date.now())).toBeGreaterThan(40_000);
});

test('a fast line counts as fast at once, for five minutes, and only as long as the connection stays', async () => {
  Object.assign(line, { kbits: 20_000, wayMs: 60 });
  await tries();
  expect(fast()).toBe(true);
  await pass(280_000);
  expect(fast()).toBe(true);
  await pass(20_000);
  expect(fast()).toBe(false);
  await tries();
  expect(fast()).toBe(true);
  // Maybe from Wi-Fi to a mobile network.
  generation += 1;
  expect(fast()).toBe(false);
  await tries();
  expect(fast()).toBe(true);
  doubtLine(id);
  expect(fast()).toBe(false);
  await tries();
  expect(fast()).toBe(false);
  await tries();
  expect(fast()).toBe(true);
});

test('no slow line ever counts as fast, whenever a chat is opened during the tries', async () => {
  for (const kbits of [100, 400, 1_000]) {
    for (const kilobytes of [13, 83]) {
      for (let tapAt = 0; tapAt <= 3_000; tapAt += 100) {
        id = `line-${(computers += 1)}`;
        Object.assign(line, { kbits, freeAt: 0 });
        setTimeout(() => void opensChat(kilobytes), tapAt);
        for (let time = 0; time < 3; time += 1) {
          void tryLine(target(), () => false);
          await pass(1_500);
          expect([kbits, kilobytes, tapAt, fast()]).toEqual([kbits, kilobytes, tapAt, false]);
        }
        await pass(12_000);
      }
    }
  }
}, 60_000);

test('nor when something comes over it that nobody counted, such as a page', async () => {
  for (const kbits of [400, 1_000]) {
    for (const bytes of [10_000, 20_000, 60_000]) {
      for (let startsAt = 0; startsAt <= 1_600; startsAt += 20) {
        id = `line-${(computers += 1)}`;
        Object.assign(line, { kbits, freeAt: 0 });
        setTimeout(() => void comes(bytes), startsAt);
        void tryLine(target(), () => false);
        await pass(3_500);
        expect([kbits, bytes, startsAt, fast()]).toEqual([kbits, bytes, startsAt, false]);
      }
    }
  }
}, 60_000);

test('beside something else a fast line gets no verdict, and the next try has it', async () => {
  Object.assign(line, { kbits: 20_000, wayMs: 60 });
  setTimeout(() => noteAsked(id)(true), 100);
  await tries();
  expect(fast()).toBe(false);
  expect(lineRestsFor(id, Date.now())).toBe(0);
  await tries();
  expect(fast()).toBe(true);
});

test('when somebody comes to wait for something, the messages are not even asked for', async () => {
  let waits = false;
  setTimeout(() => (waits = true), 200);
  await tries(1, () => waits);
  expect(reads).toEqual([]);
  expect(fast()).toBe(false);
});

test("the computer's own no says nothing about the line", async () => {
  Object.assign(line, { kbits: 20_000, wayMs: 60 });
  refused = true;
  await tries(3);
  expect(fast()).toBe(false);
  expect(lineRestsFor(id, Date.now())).toBe(0);
  refused = false;
  await tries();
  expect(fast()).toBe(true);
});

test('a computer that does not answer has a slow line', async () => {
  messageBytes = 400_000;
  for (let time = 0; time < 2; time += 1) {
    void tryLine(target(), () => false);
    await pass(30_000);
  }
  expect(fast()).toBe(false);
  expect(lineRestsFor(id, Date.now())).toBeGreaterThan(500_000);
});

test('a slow line stays one over a new connection until it proves fast, a good one only for its own', async () => {
  const stands = () => lineStands(id);
  expect(stands()).toBe('untried');
  // Once may have been the computer.
  await tries();
  expect(stands()).toBe('untried');
  await tries();
  expect(stands()).toBe('slow');
  generation += 1;
  expect(stands()).toBe('slow');
  expect(lineRestsFor(id, Date.now())).toBe(0);
  Object.assign(line, { kbits: 20_000, wayMs: 60 });
  await tries();
  expect(stands()).toBe('fine');
  // Nothing was tried for a while: still a good one.
  await pass(400_000);
  expect([fast(), stands()]).toEqual([false, 'fine']);
  generation += 1;
  expect(stands()).toBe('untried');
  await tries();
  doubtLine(id);
  expect(stands()).toBe('untried');
  await tries();
  expect(stands()).toBe('untried');
  await tries();
  expect(stands()).toBe('fine');
});

test('two that want a line tried at the same time share one try', async () => {
  Object.assign(line, { kbits: 20_000, wayMs: 60 });
  const both = [tryLine(target(), () => false), tryLine({ ...target(), sessionId: 'other' }, () => false)];
  await pass(2_000);
  await Promise.all(both);
  expect(reads).toEqual([20, 40]);
  expect(fast()).toBe(true);
  void tryLine(target(), () => true);
  await pass(2_000);
  expect(reads).toEqual([20, 40]);
});

test('at home a line is fast although the computer and the phone need their time', async () => {
  Object.assign(line, { kbits: 50_000, wayMs: 10 });
  // 40 ms for the messages that try it: as line time that would be a tenth of what the line brings.
  workMs = 1;
  await tries();
  expect(fast()).toBe(true);
});

test('a short chat proves a fast line, but a slow one only when it takes really long', async () => {
  messages = 2;
  Object.assign(line, { kbits: 50_000, wayMs: 10 });
  await tries();
  expect(fast()).toBe(true);
  id = `line-${(computers += 1)}`;
  Object.assign(line, { kbits: 400, wayMs: 300 });
  await tries(6);
  expect([fast(), lineStands(id)]).toEqual([false, 'untried']);
  id = `line-${(computers += 1)}`;
  Object.assign(line, { kbits: 15, wayMs: 300 });
  await tries(2);
  expect(lineStands(id)).toBe('slow');
});

test('a computer that is uneven for a moment does not make a good line slow when the chat is short', async () => {
  Object.assign(line, { kbits: 50_000, wayMs: 33 });
  [messages, messageBytes] = [3, 0];
  // Seen in the lab: 65 and 107 ms for a sleeping chat of 1.2 KB where the way took 33.
  workMs = 25;
  void tryLine(target(), () => false);
  await pass(1_000);
  expect([fast(), lineStands(id)]).toEqual([false, 'untried']);
  const rests = lineRestsFor(id, Date.now());
  expect(rests).toBeGreaterThan(8_000);
  expect(rests).toBeLessThanOrEqual(10_000);
  await pass(rests);
  expect(lineRestsFor(id, Date.now())).toBe(0);
  // Once more, and it rests twice as long.
  void tryLine(target(), () => false);
  await pass(1_000);
  expect(lineRestsFor(id, Date.now())).toBeGreaterThan(18_000);
  expect(lineStands(id)).toBe('untried');
  await pass(20_000);
  // A longer chat tells it at once.
  [messages, messageBytes, workMs] = [400, 300, 0];
  await tries();
  expect(fast()).toBe(true);
});

test('few messages say that a line is slow only when they took far longer than an uneven computer does', () => {
  // 3.5 to 5.5 KB more than one message, as 20 bring them in real chats.
  for (const kilobytes of [3.5, 4.5, 5.5]) {
    const few = (rate, workMs) => clearlySlow(kilobytes * 3_300, 300 + workMs + (kilobytes * 8_000) / rate, 300);
    expect([few(100, 5), few(400, 5), few(10_000, 5), few(20_000, 50)]).toEqual([true, true, false, false]);
  }
  // Less than that proves nothing, nor does a way that was disturbed itself.
  expect(clearlySlow(5_000, 900, 300)).toBe(false);
  expect(clearlySlow(14_000, 590, 600)).toBe(false);
});

test('once somebody waits nothing more goes out, after the few messages and after the many', async () => {
  Object.assign(line, { kbits: 2_000, wayMs: 100 });
  const stopsAfter = async (limit) => {
    [id, reads, singles] = [`line-${(computers += 1)}`, [], 0];
    await tries(1, () => reads.includes(limit));
    expect([fast(), lineStands(id)]).toEqual([false, 'untried']);
    return [reads, singles];
  };
  expect(await stopsAfter(20)).toEqual([[20], 1]);
  expect(await stopsAfter(40)).toEqual([[20, 40], 1]);
});

test('at home a short chat never makes the line slow, however uneven the computer is', async () => {
  // All of a chat of 1 to 8 KB, answered up to 74 ms later than the way takes.
  for (const kilobytes of [1, 2, 3, 4, 5, 6, 8]) {
    for (const lateMs of [15, 30, 50, 74]) {
      id = `line-${(computers += 1)}`;
      Object.assign(line, { kbits: 50_000, wayMs: 10, freeAt: 0 });
      messages = 20;
      messageBytes = (kilobytes * 1_000) / messages;
      workMs = (lateMs - (kilobytes * 8_000) / line.kbits) / messages;
      void tryLine(target(), () => false);
      await pass(1_000);
      // Fast or not to be told: it is never left alone for a minute.
      expect(lineStands(id)).not.toBe('slow');
      expect(lineRestsFor(id, Date.now())).toBeLessThanOrEqual(10_000);
      await pass(10_000);
      void tryLine(target(), () => false);
      await pass(1_000);
      expect(lineStands(id)).not.toBe('slow');
      expect(lineRestsFor(id, Date.now())).toBeLessThanOrEqual(20_000);
    }
  }
}, 30_000);

test('how much longer than the way a try takes shows a slow line, by what is on it', () => {
  const shows = (kilobytes, longerMs) => showsSlow(kilobytes * 4_000, 300 + longerMs, 300);
  // Less than 3 KB never, unless it took a second.
  expect([shows(2.9, 300), shows(2.9, 1_000)]).toEqual([false, true]);
  // Up to 7 KB more than an uneven computer takes; 400 kbit/s needs 100 ms for 5 KB.
  expect([shows(3, 80), shows(5, 80), shows(5, 100), shows(6.9, 138)]).toEqual([false, false, true, true]);
  // The way took longer than the answer: it was disturbed.
  expect(shows(5, -4)).toBe(false);
  // With more on it, what `fastLine` says is enough.
  expect(shows(9.5, 60)).toBe(true);
});
