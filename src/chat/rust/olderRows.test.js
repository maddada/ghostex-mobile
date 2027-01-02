// When the rows above the last ones of a chat are asked for, and what the timings hear of them.
import { expect, test } from 'bun:test';

const { OlderRows, cameSlowly } = await import('./olderRows');

let knownSlow = false;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const older = () => {
  const said = [];
  return [said, new OlderRows(() => said.push('ask'), (later) => said.push(later), () => knownSlow)];
};
/** The last rows of a long chat, 360 KB of text and a quarter of that on the line. */
const lastRows = (ms) => ({ bytes: 360_000, ms });

test('over a good line they follow the first rows by themselves, a moment later', async () => {
  // At 1.5 Mbit/s the first rows take half a second.
  const [said, rows] = older();
  rows.opened(lastRows(480));
  rows.shown(true);
  rows.shown(true);
  await pause(50);
  expect(said).toEqual([]);
  await pause(150);
  expect(said).toEqual(['ask']);
  rows.page(60, { bytes: 1000, ms: 1 });
  rows.page(40, undefined);
  rows.shown(false);
  expect(said).toEqual(['ask', { rows: 100, bytes: 1000, pages: 2 }]);
  // What somebody reads further up later on is not part of it.
  rows.page(200, undefined);
  rows.shown(false);
  expect(said.length).toBe(2);
  rows.shown(true);
  rows.page(5, undefined);
  rows.shown(false);
  expect(said[2]).toEqual({ rows: 5, bytes: 0, pages: 1 });
});

test('over a slow line they are left alone, also when the connection comes back', async () => {
  // At 400 kbit/s it is nearly two seconds.
  const [said, rows] = older();
  rows.opened(lastRows(1_800));
  rows.shown(true);
  rows.again();
  await pause(200);
  expect(said).toEqual([]);
});

test('only an answer of some size says anything about the line', () => {
  expect(cameSlowly({ bytes: 4_000, ms: 250 })).toBe(undefined);
  // The computer took its time for a few rows.
  expect(cameSlowly({ bytes: 4_000, ms: 2_500 })).toBe(undefined);
  expect(cameSlowly({ bytes: 100_000, ms: 280 })).toBe(false);
  expect(cameSlowly({ bytes: 4_000_000, ms: 900 })).toBe(false);
  expect(cameSlowly({ bytes: 100_000, ms: 700 })).toBe(true);
});

test('where the first rows do not tell, a line known to be slow is left alone', async () => {
  knownSlow = true;
  const [said, rows] = older();
  rows.opened({ bytes: 4_000, ms: 100 });
  rows.shown(true);
  await pause(170);
  expect(said).toEqual([]);
  // What they do tell counts more.
  const [told, others] = older();
  others.opened(lastRows(200));
  others.shown(true);
  await pause(170);
  expect(told).toEqual(['ask']);
  knownSlow = false;
});

test('back on the connection what was given up is asked for again, and nothing of a chat that is whole', async () => {
  const [said, rows] = older();
  rows.shown(true);
  await pause(170);
  rows.again();
  await pause(170);
  expect(said).toEqual(['ask', 'ask']);
  rows.shown(false);
  rows.again();
  await pause(170);
  expect(said.length).toBe(3);
  // So much came while the app was away that the chat shows its last rows anew.
  rows.shown(true);
  await pause(170);
  expect(said[3]).toBe('ask');
});

test('a chat that ends asks for nothing', async () => {
  const [said, rows] = older();
  rows.shown(true);
  rows.stop();
  await pause(170);
  expect(said).toEqual([]);
});

/** How long `packed` bytes take from the first piece on, where the computer waits for an answer after every flight. */
const overTheWay = (packed, kbits, wayMs) => {
  const lineMs = (bytes) => (bytes * 8) / kbits;
  let [left, flight, at] = [packed, 14_600, 0];
  while (left > flight) {
    at += Math.max(wayMs, lineMs(flight));
    left -= flight;
    flight *= 2;
  }
  // What the first piece itself took is not counted.
  return { bytes: packed * 4, ms: at + lineMs(left) - lineMs(1_460), firstMs: wayMs + 60 };
};

test('a long way does not make a fast line a slow one, and a slow line stays one', () => {
  for (const packed of [20_000, 40_000, 90_000]) {
    for (const wayMs of [20, 150, 300, 600]) {
      const slow = (kbits) => [packed, wayMs, cameSlowly(overTheWay(packed, kbits, wayMs))];
      for (const kbits of [5_000, 50_000]) expect(slow(kbits)).not.toEqual([packed, wayMs, true]);
      // A few rows over a very long way don't tell, and then what is known of the line counts. Never that it is fast.
      if (wayMs <= 300) expect(slow(200)).toEqual([packed, wayMs, true]);
      else expect(slow(200)).not.toEqual([packed, wayMs, false]);
    }
  }
  // 400 kbit/s, which the user's line had.
  for (const wayMs of [20, 150, 300]) expect(cameSlowly(overTheWay(90_000, 400, wayMs))).toBe(true);
});
