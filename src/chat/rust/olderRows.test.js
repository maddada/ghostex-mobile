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
