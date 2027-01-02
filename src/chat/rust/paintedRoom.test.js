// The room kept free under a chat's kept rows, so that its text stands still when the chat core comes.
import { afterAll, expect, mock, test } from 'bun:test';

import { STRIP } from '../native/cards/pillsStripHeight';

const real = { ...(await import('expo-file-system')) };
const contents = new Map();
let clock = 0;
class File {
  constructor(...path) {
    this.name = path.at(-1);
  }
  get exists() {
    return contents.has(this.name);
  }
  get modificationTime() {
    return contents.get(this.name)?.at ?? null;
  }
  textSync() {
    return contents.get(this.name).text;
  }
  create() {}
  write(text) {
    contents.set(this.name, { text, at: Date.now() + ++clock });
  }
}
class Directory {
  exists = true;
  list() {
    return [...contents.keys()].map((name) => new File(name));
  }
}
mock.module('expo-file-system', () => ({ ...real, Directory, File, Paths: { document: '/' } }));
afterAll(() => mock.module('expo-file-system', () => real));
/** The module as after a start of the app: it remembers nothing it measured. */
const started = (run) => import(`./paintedChat?run=${run}`);
const write = (painted, chat) => painted.writePaintedChat('one', chat, {}, [{ id: 'a' }]);

test('a chat read ahead keeps the room it had, one never on screen gets the strip of pills', async () => {
  const first = await started(1);
  // Before any chat was on screen.
  write(first, 'new');
  expect(first.readPaintedChat('one', 'new').room).toBe(STRIP);
  first.notePaintedRoom('shown', 100, false);
  first.notePaintedRoom('shown', 224, true);
  write(first, 'shown');
  expect(first.readPaintedChat('one', 'shown').room).toBe(124);
  // What stands over one chat's box says nothing about another's.
  write(first, 'new');
  expect(first.readPaintedChat('one', 'new').room).toBe(STRIP);

  const second = await started(2);
  write(second, 'shown');
  expect(second.readPaintedChat('one', 'shown').room).toBe(124);
  second.notePaintedRoom('new', 100, false);
  second.notePaintedRoom('new', 100, true);
  write(second, 'new');
  expect(second.readPaintedChat('one', 'new').room).toBe(0);
});

test('what was measured on screen goes first', async () => {
  const run = await started(3);
  run.notePaintedRoom('shown', 100, false);
  run.notePaintedRoom('shown', 160, true);
  write(run, 'shown');
  expect(run.readPaintedChat('one', 'shown').room).toBe(60);
});

test('the Inbox keeps its place, and a room measured after the rows were written is written too', async () => {
  const run = await started(4);
  const inbox = { height: 90, above: 40 };
  run.notePaintedRoom('shown', 100, false);
  write(run, 'shown');
  expect(run.paintedRoomUnwritten('shown')).toBe(false);
  run.notePaintedRoom('shown', 260, true, inbox);
  expect(run.paintedRoomUnwritten('shown')).toBe(true);
  write(run, 'shown');
  expect(run.paintedRoomUnwritten('shown')).toBe(false);
  run.notePaintedRoom('shown', 260, true, { ...inbox });
  expect(run.paintedRoomUnwritten('shown')).toBe(false);
  expect(run.readPaintedChat('one', 'shown')).toMatchObject({ room: 160, inbox });

  // One that would lie on the chat box is left out.
  run.notePaintedRoom('shown', 200, true, inbox);
  write(run, 'shown');
  expect(run.readPaintedChat('one', 'shown')).toMatchObject({ room: 100, inbox: null });
});
