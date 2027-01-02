import { afterAll, beforeEach, expect, mock, test } from 'bun:test';

const real = { ...(await import('expo-file-system')) };
const Paths = { document: 'file:///private' };
const files = new Map();
class Directory {
  constructor(root, leaf) {
    this.uri = `${root}/${leaf}`;
  }
  exists = true;
  create() {}
  list() {
    return [...files.keys()].filter((uri) => uri.startsWith(this.uri + '/')).map((uri) => new File(uri));
  }
}
class File {
  constructor(root, leaf) {
    this.uri = leaf === undefined ? root : `${root.uri}/${leaf}`;
    this.name = this.uri.split('/').pop();
  }
  get size() {
    return files.get(this.uri) ?? 0;
  }
  get exists() {
    return files.has(this.uri);
  }
  copySync(to) {
    files.set(to.uri, this.name === 'short' ? 1 : this.size);
    if (this.name === 'full') throw new Error('Disk full');
  }
  delete() {
    files.delete(this.uri);
  }
}
mock.module('expo-file-system', () => ({ ...real, Directory, File, Paths }));
afterAll(() => mock.module('expo-file-system', () => real));
const { keepPictures, readKeptPicture, dropKeptPictures } = await import('./keptPictures');
const one = { uri: 'file:///picker/one.png' };
const two = { uri: 'file:///picker/two', name: 'Beach.jpg' };
beforeEach(() => {
  Paths.document = 'file:///private';
  files.clear();
  files.set(one.uri, 31);
  files.set(two.uri, 52);
});

test('a new container after restart still finds the copies in order without the picker files', () => {
  const kept = JSON.parse(JSON.stringify(keepPictures([two, one, two])));
  expect(new Set(kept.map((item) => item.file)).size).toBe(3);
  files.delete(one.uri);
  files.delete(two.uri);
  for (const [uri, size] of [...files]) {
    files.delete(uri);
    files.set(uri.replace('/private/', '/restored/'), size);
  }
  Paths.document = 'file:///restored';
  const picked = kept.map(readKeptPicture);
  expect(picked.map(({ name, uri }) => [name, files.get(uri)])).toEqual([
    ['Beach.jpg', 52],
    ['one.png', 31],
    ['Beach.jpg', 52],
  ]);
  files.set(picked[0].uri, 1);
  expect(() => readKeptPicture(kept[0])).toThrow();
  files.delete(picked[1].uri);
  expect(() => readKeptPicture(kept[1])).toThrow();
});

test('a missing, short or interrupted copy rolls back the whole set and preserves earlier messages', () => {
  const previous = keepPictures([one]);
  for (const problem of ['missing', 'short', 'full']) {
    const uri = 'file:///picker/' + problem;
    if (problem !== 'missing') files.set(uri, 87);
    const before = [...files];
    expect(() => keepPictures([one, { uri }, two])).toThrow();
    expect([...files]).toEqual(before);
  }
  expect(readKeptPicture(previous[0]).name).toBe('one.png');
});

test('cleanup is repeatable and cannot follow a stored path outside the owned copies', () => {
  const [first, second] = keepPictures([one, one]);
  const invalid = [one.uri, '../one.png', '%2e%2e/one.png', 'unrelated', null].map((file) => ({ ...first, file }));
  for (const picture of invalid) expect(() => readKeptPicture(picture)).toThrow();
  dropKeptPictures([...invalid, first, first]);
  expect(files.size).toBe(3);
  expect(files.get(one.uri)).toBe(31);
  expect(() => readKeptPicture(first)).toThrow();
  expect(readKeptPicture(second).name).toBe('one.png');
});

test('startup removes only abandoned copies, protecting saves before and during the scan', async () => {
  const [live, abandoned] = keepPictures([one, two]);
  const unrelated = readKeptPicture(live).uri.replace(live.file, 'unrelated');
  files.set(unrelated, 30);
  const restarted = await import('./keptPictures?restart');
  const [before] = restarted.keepPictures([one]);
  await restarted.sweepKeptPictures(async () => {
    throw new Error('Read failed');
  });
  await restarted.sweepKeptPictures(async () => [null]);
  expect(readKeptPicture(abandoned).name).toBe('Beach.jpg');
  let during;
  await restarted.sweepKeptPictures(async () => {
    [during] = restarted.keepPictures([one]);
    return [live];
  });
  expect(files.get(unrelated)).toBe(30);
  expect(() => readKeptPicture(abandoned)).toThrow();
  for (const picture of [before, during, live]) expect(readKeptPicture(picture).name).toBe('one.png');
});
