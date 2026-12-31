// The saved copy of a chat in the phone's files: whose is newer, what is read for that, and a chat opened again at once.
import { afterAll, beforeEach, expect, mock, test } from 'bun:test';

const real = { ...(await import('expo-file-system')) };
const contents = new Map();
let reads = 0;
let refuses = false;
class Directory {
  exists = true;
  create() {}
  list() {
    return [...contents.keys()].map((name) => new File(this, name));
  }
}
class File {
  constructor(_directory, name) {
    this.name = name;
  }
  get exists() {
    return contents.has(this.name);
  }
  get size() {
    return contents.get(this.name).length;
  }
  modificationTime = 1_000;
  create() {
    contents.set(this.name, '');
  }
  delete() {
    contents.delete(this.name);
  }
  async text() {
    reads += 1;
    return contents.get(this.name);
  }
  async write(value) {
    if (refuses) throw new Error('no space');
    contents.set(this.name, value);
  }
}
mock.module('expo-file-system', () => ({ ...real, Directory, File, Paths: { document: '/' } }));
afterAll(() => mock.module('expo-file-system', () => real));
const { readRetainedSnapshot, savedAsLeft, writeRetainedSnapshot } = await import('./storage');

let last = 0;
let key = '';
const copy = (savedAt, words = '') => JSON.stringify({ key, savedAt, words });
const stored = () => readRetainedSnapshot(key, 2_000);
beforeEach(() => {
  contents.clear();
  key = JSON.stringify(['one', 'p', `s${++last}`]);
  reads = 0;
  refuses = false;
});

test('writing again and again reads nothing back', async () => {
  for (const savedAt of [1, 2, 3]) await writeRetainedSnapshot(key, copy(savedAt), 2_000);
  expect(reads).toBe(0);
  expect(await stored()).toBe(copy(3));
});

test('a copy that is older than the one in the file stays out, known or not', async () => {
  await writeRetainedSnapshot(key, copy(5), 2_000);
  await writeRetainedSnapshot(key, copy(4), 2_000);
  expect(await stored()).toBe(copy(5));
});

test('one that an earlier run of the app left there is read, once', async () => {
  await writeRetainedSnapshot(key, copy(1), 2_000);
  const [name] = contents.keys();
  const { writeRetainedSnapshot: nextRun } = await import(`./storage?again=${name}`);
  contents.set(name, copy(8));
  await nextRun(key, copy(7), 2_000);
  expect(contents.get(name)).toBe(copy(8));
  await nextRun(key, copy(9), 2_000);
  expect(contents.get(name)).toBe(copy(9));
  expect(reads).toBe(1);
});

test('after a write that failed the file is read again', async () => {
  await writeRetainedSnapshot(key, copy(5), 2_000);
  refuses = true;
  await expect(writeRetainedSnapshot(key, copy(9), 2_000)).rejects.toThrow('no space');
  refuses = false;
  await writeRetainedSnapshot(key, copy(7), 2_000);
  expect(reads).toBe(1);
  expect(await stored()).toBe(copy(7));
});

test('a chat that is opened again at once waits for the copy it was left with', async () => {
  await writeRetainedSnapshot(key, copy(1), 2_000);
  let hand;
  savedAsLeft(
    key,
    new Promise((resolve) => (hand = resolve)).then(() => writeRetainedSnapshot(key, copy(2), 2_000)),
  );
  const read = stored();
  hand();
  expect(await read).toBe(copy(2));
  // One whose core went away meanwhile doesn't hold the opening up.
  savedAsLeft(key, Promise.reject(new Error('lost')));
  expect(await stored()).toBe(copy(2));
});
