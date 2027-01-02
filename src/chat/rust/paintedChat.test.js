// How many chats keep the rows that draw at the tap, before the chat core is there.
import { afterAll, beforeEach, expect, mock, test } from 'bun:test';

const real = { ...(await import('expo-file-system')) };
const DAY = 24 * 60 * 60 * 1000;
const now = 1_000 * DAY;
let files = [];
class Directory {
  exists = true;
  list() {
    return [...files];
  }
}
class File {
  constructor(name, size, modificationTime) {
    Object.assign(this, { name, size, modificationTime });
  }
  delete() {
    files = files.filter((file) => file !== this);
  }
}
mock.module('expo-file-system', () => ({ ...real, Directory, File, Paths: { document: '/' } }));
afterAll(() => mock.module('expo-file-system', () => real));
const { sweepPaintedChats } = await import('./paintedChat');

/** `count` chats, each written a minute before the one ahead of it. */
const chats = (count, size) => Array.from({ length: count }, (_, at) => new File(`${at}`, size, now - at * 60_000));
const kept = () => files.map(({ name }) => Number(name)).sort((left, right) => left - right);
beforeEach(() => {
  files = [];
});

test('the newest 200 chats keep their rows', () => {
  files = chats(230, 40_000).reverse();
  sweepPaintedChats(now);
  expect(kept()).toEqual(Array.from({ length: 200 }, (_, at) => at));
});

test('long ones keep them as far as 16 MB go', () => {
  files = chats(100, 256 * 1024);
  sweepPaintedChats(now);
  expect(kept()).toEqual(Array.from({ length: 64 }, (_, at) => at));
});

test('after a week without being shown they go', () => {
  files = [new File('0', 100, now), new File('1', 100, now - 8 * DAY)];
  sweepPaintedChats(now);
  expect(kept()).toEqual([0]);
});
