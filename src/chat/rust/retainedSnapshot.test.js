// The saved copy of a chat in the phone's files: whose is newer, what is read for that, and what happens in the middle of a write.
import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';

const real = { ...(await import('expo-file-system')) };
const contents = new Map();
/** When a file was last written, where it matters. */
const written = new Map();
let reads = 0;
let refuses = false;
/** Holds a write in its middle, with half of it in the file. */
let half = null;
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
  get modificationTime() {
    return written.get(this.name) ?? 1_000;
  }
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
    contents.set(this.name, value.slice(0, value.length / 2));
    if (refuses) throw new Error('no space');
    await half;
    contents.set(this.name, value);
  }
  moveSync(to) {
    contents.set(to.name, contents.get(this.name));
    contents.delete(this.name);
  }
  async move(to, { overwrite }) {
    if (contents.has(to.name) && !overwrite) throw new Error('there already');
    this.moveSync(to);
  }
}
mock.module('expo-file-system', () => ({ ...real, Directory, File, Paths: { document: '/' } }));
afterAll(() => mock.module('expo-file-system', () => real));
const { forgetRetainedSnapshots, readRetainedSnapshot, writeLastSnapshot, writeRetainedSnapshot } = await import('./storage');

const pause = () => new Promise((resolve) => setTimeout(resolve, 2));
let last = 0;
afterEach(() => clock.mockRestore());
let key = '';
const copy = (savedAt, words = '') => JSON.stringify({ key, savedAt, words });
const stored = () => readRetainedSnapshot(key, 2_000);
const write = (savedAt, wanted) => writeRetainedSnapshot(key, copy(savedAt), wanted);
let now = 0;
let clock;
beforeEach(() => {
  now = 2_000;
  clock = spyOn(Date, 'now').mockImplementation(() => now);
  written.clear();
  contents.clear();
  key = JSON.stringify(['one', 'p', `s${++last}`]);
  reads = 0;
  refuses = false;
  half = null;
});

test('writing again and again reads nothing back, and leaves one file', async () => {
  for (const savedAt of [1, 2, 3]) await write(savedAt);
  expect(reads).toBe(0);
  expect(contents.size).toBe(1);
  expect(await stored()).toBe(copy(3));
});

test('a copy that is older than the one in the file stays out', async () => {
  await write(5);
  await write(4);
  expect(await stored()).toBe(copy(5));
});

test('one that an earlier run of the app left there is read, once', async () => {
  await write(1);
  const [name] = contents.keys();
  const { writeRetainedSnapshot: nextRun } = await import(`./storage?again=${name}`);
  contents.set(name, copy(8));
  await nextRun(key, copy(7));
  expect(contents.get(name)).toBe(copy(8));
  await nextRun(key, copy(9));
  expect(contents.get(name)).toBe(copy(9));
  expect(reads).toBe(1);
});

test('a copy from before the clock was set back is not newer', async () => {
  now = 9_000;
  await write(9_000);
  now = 2_000;
  await write(1_500);
  expect(await stored()).toBe(copy(1_500));
});

test('a write that fails or is cut off in the middle leaves the good copy', async () => {
  await write(5);
  refuses = true;
  await expect(write(9)).rejects.toThrow('no space');
  expect(await stored()).toBe(copy(5));
  refuses = false;
  await write(7);
  expect(await stored()).toBe(copy(7));
  // The iPhone takes the old file away first: ended right then, the next one is there under its other name.
  const [name] = contents.keys();
  contents.set(`${name}.next`, contents.get(name));
  contents.delete(name);
  expect(await stored()).toBe(copy(7));
  expect([...contents.keys()]).toEqual([name]);
});

test('a chat opened again in the middle of a write reads the whole copy', async () => {
  await write(1);
  let finish;
  half = new Promise((resolve) => (finish = resolve));
  const writes = [write(2), write(3)];
  const read = stored();
  await pause();
  finish();
  expect(await read).toBe(copy(3));
  await Promise.all(writes);
});

test('a chat opened again at once waits for the copy it was left with, but not for a core that says nothing', async () => {
  await write(1);
  let hand;
  void writeLastSnapshot(key, new Promise((resolve) => (hand = resolve)), () => true);
  const read = stored();
  hand({ value: copy(2) });
  expect(await read).toBe(copy(2));
  await writeLastSnapshot(key, Promise.resolve(null), () => true);
  expect(await stored()).toBe(copy(2));
  // Too late for the reader, it is stored all the same.
  const timers = [];
  const timer = spyOn(globalThis, 'setTimeout').mockImplementation((run) => (timers.push(run), 0));
  void writeLastSnapshot(key, new Promise((resolve) => (hand = resolve)), () => true);
  timer.mockRestore();
  const waiting = stored();
  timers[0]();
  expect(await waiting).toBe(copy(2));
  hand({ value: copy(3) });
  await pause();
  expect(await stored()).toBe(copy(3));
});

test('a last copy that comes long after the chat was opened again leaves the newer one', async () => {
  let hand;
  const timers = [];
  const timer = spyOn(globalThis, 'setTimeout').mockImplementation((run) => (timers.push(run), 0));
  void writeLastSnapshot(key, new Promise((resolve) => (hand = resolve)), () => true);
  timer.mockRestore();
  timers[0]();
  await pause();
  now = 60_000;
  await write(50_000);
  hand({ value: copy(1_900) });
  await pause();
  expect(await stored()).toBe(copy(50_000));
});

test('a leftover of a write that was cut off goes with its chat, and never takes a good copy along', async () => {
  const cutOff = async (savedAt) => {
    refuses = true;
    await write(savedAt).catch(() => undefined);
    refuses = false;
  };
  await write(1);
  const [name] = contents.keys();
  await cutOff(2);
  expect(contents.size).toBe(2);
  // An old leftover beside a new copy: the sweep comes with the first copy of another chat.
  now = 8 * 86_400_000;
  written.set(name, now);
  written.set(`${name}.next`, 4_000);
  const mine = key;
  key = JSON.stringify(['two', 'p', 'other']);
  await write(1);
  key = mine;
  expect(contents.has(name)).toBe(true);
  expect(contents.has(`${name}.next`)).toBe(false);
  await cutOff(3);
  await writeRetainedSnapshot(key, null);
  expect([...contents.keys()].filter((left) => left.startsWith(name))).toEqual([]);
  await write(1);
  await cutOff(4);
  await forgetRetainedSnapshots('one');
  expect([...contents.keys()].filter((left) => left.startsWith(name))).toEqual([]);
});

test('a late answer does not delete the first copy after the computer was paired again', async () => {
  await write(1);
  await writeRetainedSnapshot(key, null, () => false);
  expect(await stored()).toBe(copy(1));
});

test('nothing of a computer that was removed or paired again is stored behind its clean-up', async () => {
  let there = true;
  await write(1);
  let finish;
  half = new Promise((resolve) => (finish = resolve));
  // One in the middle, one still waiting, and a new chat that has no file yet.
  const writes = [write(2, () => there), write(3, () => there)];
  key = JSON.stringify(['one', 'p', 'new']);
  writes.push(write(1, () => there));
  key = JSON.stringify(['two', 'p', 'other']);
  half = null;
  await write(1);
  there = false;
  const forgotten = forgetRetainedSnapshots('one');
  finish();
  await Promise.all([...writes, forgotten]);
  // The last copy of a chat that ends only now.
  const late = JSON.stringify(['one', 'p', 'late']);
  await writeLastSnapshot(late, Promise.resolve({ value: JSON.stringify({ key: late, savedAt: 9 }) }), () => there);
  expect(await stored()).toBe(copy(1));
  expect(contents.size).toBe(1);
});
