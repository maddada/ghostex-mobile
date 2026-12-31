// What is asked again over a new connection while the one before runs on.
import { afterAll, afterEach, beforeEach, describe, expect, jest, mock, test } from 'bun:test';
import { currentSlot, setCurrentSlot } from '../../modules/ghostex-native/src/connectionSlots';

/** How long ago the old connection last brought a byte; null on an app build that can't say. */
/** How often the speed of the new connection was measured. */
let measured = 0;
let silentMs = null;
/** Whether the old connection answers something small. */
let oldAnswers = false;
const real = {
  native: { ...(await import('../../modules/ghostex-native/src')) },
  features: { ...(await import('./netFeatures')) },
};
/** How long 128 KB take over the new connection; null when it carries nothing. */
let fetchMs = 0;
const timedOut = (ms) => new Promise((_, reject) => setTimeout(() => reject(new Error('no answer')), ms));
const answerOf = (command) => ({ exitCode: 0, stdout: 'x'.repeat(command === 'echo x' ? 1 : 128 * 1024), stderr: '' });
const isOld = (id) => !id.includes('#');
mock.module('../../modules/ghostex-native/src', () => ({
  GhostexNative: {
    addListener: () => ({ remove() {} }),
    isConnected: async () => true,
    linkStats: async () => ({ silentMs }),
    pingConnection: async (id, timeoutMs) => {
      if (isOld(id) ? !oldAnswers : fetchMs === null) await timedOut(timeoutMs);
      if (isOld(id)) silentMs = 0;
      return 5;
    },
    exec: async (id, command, timeoutMs) => {
      if (isOld(id) ? !oldAnswers : fetchMs === null) await timedOut(timeoutMs);
      if (isOld(id)) return answerOf(command);
      if (command !== 'echo x') measured += 1;
      if (command !== 'echo x' && fetchMs > 0) await new Promise((resolve) => setTimeout(resolve, fetchMs));
      return answerOf(command);
    },
  },
}));
mock.module('./netFeatures', () => ({
  ...real.features,
  hasNetFeature: (feature) => feature === 'linkPing' && silentMs !== null,
}));
afterAll(() => {
  mock.module('../../modules/ghostex-native/src', () => real.native);
  mock.module('./netFeatures', () => real.features);
});
const { endOldConnections, letOldFinish, oldConnections, readAlsoOverNew, whenOldGone } = await import('./oldConnection');
const { beginLinkTransfer, noteAsked } = await import('./linkActivity');

let nth = 0;
function reading(options) {
  nth += 1;
  const id = `reads${nth}`;
  const asks = [];
  const result = readAlsoOverNew(
    id,
    () => {
      const ask = Promise.withResolvers();
      asks.push(ask);
      return ask.promise;
    },
    options,
  );
  // The old connection owes it.
  const end = noteAsked(id);
  let slots = 1;
  const change = () => {
    const from = currentSlot(id);
    setCurrentSlot(id, `${id}#${(slots += 1)}`);
    letOldFinish(id, from, () => undefined, () => undefined)();
  };
  return { asks, result, change, end };
}
const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

test('the first answer counts, and says over which connection it came', async () => {
  const old = reading();
  old.change();
  await settle();
  old.asks[0].resolve('list');
  expect(await old.result).toEqual({ answer: 'list', overOld: true });
  const fresh = reading();
  fresh.change();
  await settle();
  fresh.asks[1].resolve('list');
  expect(await fresh.result).toEqual({ answer: 'list', overOld: false });
  const still = reading();
  still.asks[0].resolve('list');
  expect(await still.result).toEqual({ answer: 'list', overOld: false });
  for (const { end } of [old, fresh, still]) end(false);
});

test('an error or a useless answer of one is ignored while the other runs; with both gone the newest is told', async () => {
  const saved = reading({ usable: (answer) => answer !== 'useless' });
  saved.change();
  await settle();
  saved.asks[0].reject(new Error('refused'));
  await settle();
  saved.asks[1].resolve('list');
  expect((await saved.result).answer).toBe('list');
  const lost = reading({ usable: (answer) => answer !== 'useless' });
  lost.change();
  await settle();
  lost.asks[1].reject(new Error('new'));
  await settle();
  lost.asks[0].resolve('useless');
  await expect(lost.result).rejects.toThrow('new');
  for (const { end } of [saved, lost]) end(false);
});

test('while bytes still come in over the old one nothing is asked twice, and at once when they stop', async () => {
  silentMs = 100;
  const { asks, change, end, result } = reading();
  change();
  await settle(700);
  expect(asks.length).toBe(1);
  silentMs = 2_500;
  await settle(600);
  expect(asks.length).toBe(2);
  asks[1].resolve('list');
  await result;
  end(false);
  silentMs = null;
});

test('a file is asked for only once more, and not while the old connection answers something small', async () => {
  const { asks, change, end, result } = reading({ file: true });
  oldAnswers = true;
  change();
  await settle(1_200);
  expect(asks.length).toBe(1);
  oldAnswers = false;
  // The line needs no time for the measurement here, so one that says nothing gets a second.
  await settle(1_800);
  expect(asks.length).toBe(2);
  change();
  await settle(1_300);
  expect(asks.length).toBe(2);
  asks[0].resolve('file');
  expect(await result).toEqual({ answer: 'file', overOld: true });
  end(false);
});

test('a file whose pieces still arrive over the old connection is not asked for again, though nothing else is answered', async () => {
  const { asks, change, end, result } = reading({ file: true });
  const file = beginLinkTransfer(`reads${nth}`, 60_000, 'file');
  oldAnswers = false;
  measured = 0;
  file.came(16_000);
  change();
  for (let piece = 0; piece < 8; piece += 1) {
    await settle(400);
    file.came(16_000);
  }
  expect(asks.length).toBe(1);
  // Measuring would take its share of the line the file comes over.
  expect(measured).toBe(0);
  asks[0].resolve('file');
  expect(await result).toEqual({ answer: 'file', overOld: true });
  file(true);
  end(false);
});

test('several old connections finish beside each other; a third makes the oldest end', async () => {
  const id = 'several';
  const closed = [];
  const owed = [];
  for (const slot of ['several#2', 'several#3', 'several#4']) {
    const from = currentSlot(id);
    owed.push(noteAsked(id));
    setCurrentSlot(id, slot);
    letOldFinish(id, from, () => closed.push(from), () => undefined)();
  }
  expect(oldConnections(id)).toBe(2);
  expect(closed).toEqual(['several']);
  let gone = false;
  whenOldGone(id, () => (gone = true));
  owed[2](true);
  expect(closed).toEqual(['several', 'several#3']);
  expect(gone).toBe(false);
  // Its Easy Connect key is needed: one that was replaced just now may still bring something.
  expect(endOldConnections(id, 'a key is needed', true)).toEqual([]);
  expect(endOldConnections(id, 'a key is needed')).toEqual(['several#2']);
  expect(gone).toBe(true);
});

describe('an old connection that says nothing ends only on proof', () => {
  const flush = globalThis.setImmediate;
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    silentMs = null;
    oldAnswers = false;
    fetchMs = 0;
  });
  async function advance(ms) {
    for (let passed = 0; passed < ms; passed += 50) {
      jest.advanceTimersByTime(50);
      if (silentMs !== null) silentMs += 50;
      await new Promise((resolve) => flush(() => resolve()));
    }
  }
  let count = 0;
  function owing(sameWay = true) {
    const id = `owes${(count += 1)}`;
    noteAsked(id);
    setCurrentSlot(id, `${id}#2`);
    const old = { closed: false };
    letOldFinish(id, id, () => (old.closed = true), () => undefined, { proven: true, stuck: false, sameWay })();
    return old;
  }

  test('after twice what a line as fast as the new one needs to bring an answer', async () => {
    fetchMs = 500;
    const old = owing();
    await advance(6_000);
    expect(old.closed).toBe(false);
    await advance(1_500);
    expect(old.closed).toBe(true);
  });

  test('later where the line has become slower, and not while the new one carries nothing either', async () => {
    fetchMs = 500;
    const old = owing();
    await advance(2_000);
    fetchMs = 2_500;
    await advance(26_000);
    expect(old.closed).toBe(false);
    fetchMs = null;
    await advance(60_000);
    expect(old.closed).toBe(false);
    fetchMs = 500;
    await advance(20_000);
    expect(old.closed).toBe(true);
  });

  test('never by the speed of another way', async () => {
    fetchMs = 20;
    const old = owing(false);
    await advance(60_000);
    expect(old.closed).toBe(false);
  });

  test('where the app build sees the bytes: not when it only has nothing to say', async () => {
    silentMs = 0;
    oldAnswers = false;
    const dead = owing(false);
    await advance(9_000);
    expect(dead.closed).toBe(false);
    fetchMs = null;
    await advance(20_000);
    expect(dead.closed).toBe(false);
    fetchMs = 0;
    await advance(5_000);
    expect(dead.closed).toBe(true);
    // A command that waits at the computer brings nothing for a long time, but a ping is answered.
    silentMs = 30_000;
    oldAnswers = true;
    const waits = owing(false);
    await advance(30_000);
    expect(waits.closed).toBe(false);
  });
});
