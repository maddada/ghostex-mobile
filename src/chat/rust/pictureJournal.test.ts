import type { PictureEntry } from './pictureJournal';

declare const require: (name: string) => any;
const { afterAll, beforeEach, expect, mock, test } = require('bun:test');

const real = { ...require('expo-file-system') };
const disk = new Map<string, string>();
let failure = '';
class Directory {
  exists = true;
  create() {}
  list() {
    if (failure === 'scan') throw new Error('Storage unavailable');
    return [...disk.keys()].reverse().map((name) => new File(this, name));
  }
}
class File {
  constructor(
    _directory: Directory,
    public name: string,
  ) {}
  create() {
    if (disk.has(this.name)) throw new Error('Existing file');
    disk.set(this.name, '');
  }
  writeSync(text: string) {
    disk.set(this.name, failure === 'short' ? text.slice(0, 20) : text);
    if (failure === 'full') throw new Error('Disk full');
  }
  textSync() {
    return disk.get(this.name);
  }
  moveSync(to: File) {
    if (failure === 'move' || disk.has(to.name)) throw new Error('Move failed');
    disk.set(to.name, disk.get(this.name)!);
    disk.delete(this.name);
    this.name = to.name;
  }
  delete() {
    if (failure === 'delete') throw new Error('Could not delete');
    disk.delete(this.name);
  }
}
mock.module('expo-file-system', () => ({ ...real, Directory, File, Paths: { document: '/private' } }));
afterAll(() => mock.module('expo-file-system', () => real));
beforeEach(() => {
  disk.clear();
  failure = '';
});

const { savePictureEntry, removePictureEntry, pictureEntries } = await import('./pictureJournal');
const first = '98ec0c8f-d70f-47c3-a0a1-dd87253bd3e7';
const second = '4376658f-8848-45ba-803b-dbb2c2cd54a3';

function message(id = first): PictureEntry {
  return {
    key: 'remote-phone:project:chat',
    action: {
      type: 'keepPictures',
      text: 'Look [Image #1](ghostex-upload:2) [Image #2](/already.png) [Image #3](ghostex-upload:1)',
      sendRequestId: id,
      pairing: 'original',
      sentAtMs: 1100,
      draftVersion: { draftId: 'draft-3', revision: 5 },
      queue: false,
      paused: false,
      interrupt: false,
      unsendMs: 0,
    },
    files: [
      { token: 2, picture: { file: 'picture-' + second, size: 32, name: 'Cake.png' } },
      { token: 1, picture: { file: 'picture-' + first, size: 24, name: 'Pie.png' } },
    ],
    phase: 'pending',
  };
}

test('a restart after the first upload preserves its path, the remaining picture and same-time send order', async () => {
  const entry = message();
  savePictureEntry(entry);
  savePictureEntry(message(second));
  entry.phase = 'queued';
  entry.files[0].path = '/saved.png';
  savePictureEntry(entry);
  const restarted: typeof import('./pictureJournal') = await import(`./pictureJournal?${'restart'}`);
  expect(restarted.pictureEntries()).toEqual([entry, message(second)]);
  expect(disk.size).toBe(2);
  expect([...disk.keys()].join()).not.toMatch(/Cake|chat|Pie|Look/u);
});

test('a short write, full disk or interrupted move leaves either no send or its previous complete state', () => {
  for (const reason of ['short', 'full', 'move']) {
    failure = reason;
    expect(() => savePictureEntry(message())).toThrow();
    expect(pictureEntries()).toEqual([]);
  }
  failure = '';
  savePictureEntry(message());
  for (const reason of ['short', 'full', 'move']) {
    failure = reason;
    expect(() => savePictureEntry({ ...message(), phase: 'queued' })).toThrow();
    expect(pictureEntries()).toEqual([message()]);
  }
});

test('a crash between commit and cleanup cannot resurrect a message after cancellation', () => {
  savePictureEntry(message());
  failure = 'delete';
  const back: PictureEntry = { ...message(), phase: 'draft' };
  savePictureEntry(back);
  expect(disk.size).toBe(2);
  expect(() => removePictureEntry(first)).toThrow();
  expect(pictureEntries()).toEqual([back]);
  failure = '';
  disk.set(first + '.1.3.tmp', 'incomplete');
  disk.set('other.tmp', 'unrelated');
  expect(pictureEntries()).toEqual([back]);
  removePictureEntry(first);
  removePictureEntry(first);
  expect(pictureEntries()).toEqual([]);
  expect([...disk]).toEqual([['other.tmp', 'unrelated']]);
});

test('a failed scan or damaged journal cannot authorize deletion of picture copies', () => {
  savePictureEntry(message());
  failure = 'scan';
  expect(() => pictureEntries()).toThrow();
  failure = '';
  const [file] = disk.keys();
  disk.set(file, JSON.stringify(message(second)));
  expect(() => pictureEntries()).toThrow();
  disk.set(file, '{');
  expect(() => pictureEntries()).toThrow();
  expect(() => removePictureEntry('../other')).toThrow();
  expect(() => savePictureEntry(message('../other'))).toThrow();
  expect(disk.size).toBe(1);
});

test('an offline picture that already landed needs no copy, but an unfinished one must have one', () => {
  const entry = message();
  entry.files = [];
  expect(() => savePictureEntry(entry)).toThrow();
  entry.action.text = '[Image #1](/already.png)';
  savePictureEntry(entry);
  expect(pictureEntries()).toEqual([entry]);
});
