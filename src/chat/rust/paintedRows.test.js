// Which rows a chat keeps for its next opening: nobody sees when it keeps none, it just opens blank.
import { afterAll, beforeEach, expect, mock, test } from 'bun:test';

const real = { ...(await import('expo-file-system')) };
const contents = new Map();
class File {
  constructor(...path) {
    this.name = path.at(-1);
  }
  get exists() {
    return contents.has(this.name);
  }
  modificationTime = Date.now();
  textSync() {
    return contents.get(this.name);
  }
  create() {}
  write(text) {
    contents.set(this.name, text);
  }
  delete() {
    contents.delete(this.name);
  }
}
class Directory {
  exists = false;
}
mock.module('expo-file-system', () => ({ ...real, Directory, File, Paths: { document: '/' } }));
afterAll(() => mock.module('expo-file-system', () => real));
const painted = await import('./paintedChat?rows');
let told = 0;
painted.onPaintedChatKept(() => (told += 1));
beforeEach(() => {
  contents.clear();
  told = 0;
});

const rows = (count, length = 200) =>
  Array.from({ length: count }, (_, at) => ({ kind: 'message', message: { id: `${at}`, text: 'x'.repeat(length) } }));
let wrote;
const keep = (document, items) => {
  wrote = painted.writePaintedChat('one', 'chat', document, items);
  return painted.readPaintedChat('one', 'chat');
};

test('of a shut line only the row it is drawn from and its reply are kept, at their places', () => {
  const line = { key: 'quiet:a', start: 40, end: 5000, tail: { row: 4999 } };
  const kept = keep({ quietView: { stretches: [line] } }, rows(5002));
  expect(kept.places.slice(-4)).toEqual([40, 4999, 5000, 5001]);
  expect(kept.items.map((item) => Number(item.message.id))).toEqual(kept.places);
  expect(kept.items).toHaveLength(24);
  expect([told, wrote]).toEqual([1, true]);
  // One that is open shows its rows.
  const open = keep({ quietView: { stretches: [{ ...line, open: true }] } }, rows(5002));
  expect(open.places).toEqual(Array.from({ length: 24 }, (_, at) => 4978 + at));
});

test('long rows: as many of the newest as fit, and a chat with none is not told as kept', () => {
  expect(keep({}, rows(30, 60_000)).places).toEqual([26, 27, 28, 29]);
  told = 0;
  expect(keep({}, rows(3, 300_000))).toBeNull();
  expect([told, wrote]).toEqual([0, false]);
});

test('a chat drawn ahead hears of newer rows, and only when some were kept', () => {
  let heard = 0;
  const stop = painted.onPaintedVersion(() => (heard += 1));
  const before = painted.paintedVersion('chat');
  keep({}, rows(3));
  expect([painted.paintedVersion('chat') - before, heard]).toEqual([1, 1]);
  // Its rows don't fit, so there is nothing new to draw.
  keep({}, rows(3, 300_000));
  expect(painted.paintedVersion('chat') - before).toBe(1);
  expect(painted.paintedVersion('another')).toBe(0);
  stop();
  keep({}, rows(4));
  expect(heard).toBe(1);
});

test('the rows an older app kept are still read', () => {
  keep({}, rows(1));
  const [name, text] = [...contents][0];
  const { places: _, ...old } = JSON.parse(text);
  contents.set(name, JSON.stringify({ ...old, from: 7, items: rows(2) }));
  expect(painted.readPaintedChat('one', 'chat').places).toEqual([7, 8]);
});
