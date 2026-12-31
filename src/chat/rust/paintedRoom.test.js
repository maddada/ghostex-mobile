// The room kept free under a chat's kept rows, so that its text stands still when the chat core comes.
import { afterAll, expect, mock, test } from 'bun:test';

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

test('a chat read ahead keeps the room it had, a new one takes that of the chat kept last', async () => {
  const first = await started(1);
  first.notePaintedRoom('shown', 100, false);
  first.notePaintedRoom('shown', 124, true);
  write(first, 'shown');
  expect(first.readPaintedChat('one', 'shown').room).toBe(24);

  const second = await started(2);
  write(second, 'shown');
  write(second, 'new');
  expect(second.readPaintedChat('one', 'shown').room).toBe(24);
  expect(second.readPaintedChat('one', 'new').room).toBe(24);
});

test('what was measured on screen goes first', async () => {
  const run = await started(3);
  run.notePaintedRoom('shown', 100, false);
  run.notePaintedRoom('shown', 160, true);
  write(run, 'shown');
  expect(run.readPaintedChat('one', 'shown').room).toBe(60);
});
