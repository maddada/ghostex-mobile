// Run on its own with bun test src/chat/rust/pictureQueue.test.js.
// Only the phone's filesystem is a stand-in. A fresh queue reads the real journal after a restart.
import { afterAll, beforeEach, expect, mock, test } from 'bun:test';

const real = { ...(await import('expo-file-system')) };
const disk = new Map();
let fail;

class Directory {
  constructor(root, name) {
    this.uri = root + '/' + name;
  }
  exists = true;
  create() {}
  list() {
    return [...disk.keys()]
      .reverse()
      .filter((uri) => uri.startsWith(this.uri + '/'))
      .map((uri) => new File(uri));
  }
}

class File {
  constructor(root, name) {
    this.uri = name === undefined ? root : root.uri + '/' + name;
  }
  get name() {
    return this.uri.split('/').pop();
  }
  get exists() {
    return disk.has(this.uri);
  }
  get size() {
    return disk.get(this.uri)?.length ?? 0;
  }
  create() {
    if (this.exists) throw new Error('File exists');
    disk.set(this.uri, '');
  }
  copySync(to) {
    to.create();
    if (fail === 'copy') throw new Error('Disk full');
    to.writeSync(this.textSync());
  }
  writeSync(text) {
    disk.set(this.uri, text);
  }
  textSync() {
    if (!this.exists) throw new Error('Missing');
    return disk.get(this.uri);
  }
  moveSync(to) {
    if (fail === 'journal') throw new Error('Cannot commit');
    to.create();
    to.writeSync(this.textSync());
    this.delete();
    this.uri = to.uri;
  }
  delete() {
    disk.delete(this.uri);
  }
}

mock.module('expo-file-system', () => ({ ...real, Directory, File, Paths: { document: 'file:///private' } }));
afterAll(() => mock.module('expo-file-system', () => real));
const { ComposerModel } = await import('./composer');
const { PictureQueue, withPendingPictures } = await import('./pictureQueue');
const { pictureEntries } = await import('./pictureJournal');
const { migrateMachineData } = await import('../../machines/machineDataMigration');

const key = 'remote-pc:project:chat';
const pairing = 'original';
const version = { draftId: 'draft', revision: 8 };
const picture = '[Image #1](ghostex-upload:1)';
const mixed = 'First [Image #1](ghostex-upload:2) then [Image #2](/there.png) and [Image #3](ghostex-upload:1)';
const original = (token) => 'file:///picker/' + token + '.png';
const saved = () => [...disk.keys()].filter((uri) => uri.startsWith('file:///private/'));
const action = (text) => ({ type: 'send', text, draftVersion: version });
const row = (kept) => ({ id: kept.sendRequestId, unsent: { picturesAtMs: kept.sentAtMs } });
const noop = () => {};

beforeEach(() => {
  fail = '';
  disk.clear();
  disk.set(original(1), 'one');
  disk.set(original(2), 'two');
});

function chat() {
  const target = { key, pairing, keepsSends: true, offline: false };
  const warnings = [];
  const dispatched = [];
  const queue = new PictureQueue(
    () => target,
    (message) => warnings.push(message),
  );
  const attach = (token, id = token) => queue.uploads.set(token, { id, file: { uri: original(token) } });
  const upload = (kept, send) => queue.upload(kept, send, (item) => dispatched.push(item));
  return { queue, target, warnings, dispatched, attach, upload };
}

test('a copy or journal failure preserves the draft and its live upload until a successful retry', () => {
  const { queue, attach, warnings } = chat();
  const detached = [];
  const actions = [];
  const model = new ComposerModel({
    document: () => null,
    onChange: noop,
    onFocusRequested: noop,
    onSendBlocked: noop,
    preparePictures: (item) => queue.prepare(item, (id) => detached.push(id)),
    dispatch: (item) => actions.push(item.type),
  });
  const text = 'Look ' + picture;
  model.init({ entry: { text, version } }, 'chat');
  const id = model.uploadStarted();
  attach(1, id);
  actions.length = 0;
  for (fail of ['copy', 'journal']) {
    expect(model.submit('send')).toBe(false);
    expect(model.state.text).toBe(text);
    expect(model.state.revision).toBe(version.revision);
    expect(model.state.pendingSend).toBe(false);
    expect(detached).toEqual([]);
    expect(actions).toEqual([]);
    expect(saved()).toEqual([]);
    expect(warnings.at(-1)).toMatch(/save/i);
  }
  fail = '';
  expect(model.submit('send')).toBe(true);
  expect(model.submit('send')).toBe(false);
  expect(model.state.text).toBe('');
  expect(detached).toEqual([id]);
  expect(actions).toEqual(['keepPictures']);
  expect(pictureEntries()).toHaveLength(1);
});

test('restart between clearing the field and the chat write recovers both sends in order with their first ids', () => {
  const before = chat();
  before.target.offline = true;
  before.attach(1);
  const first = before.queue.prepare(action(picture), noop);
  const second = before.queue.prepare(action('[Image #2](/already.png)'), noop);
  disk.delete(original(1));
  const after = chat();
  const reserved = [];
  expect(after.queue.boot(picture, version, (token) => reserved.push(token))).toBe(true);
  expect(reserved).toEqual([1]);
  expect(after.queue.boot(picture, { ...version, revision: 9 }, noop)).toBe(false);
  expect(after.queue.recover()).toEqual([first, second]);
  const found = withPendingPictures('remote-pc:', []);
  expect(withPendingPictures('remote-pc:', found)).toEqual(found);
  expect(withPendingPictures('remote-other:', [])).toEqual([]);
  expect(found[0][0]).toBe(key);
  expect(JSON.parse(found[0][1]).map((entry) => entry.id)).toEqual([first.sendRequestId, second.sendRequestId]);
  after.queue.written(key, JSON.stringify([row(first), row(second)]));
  expect(chat().queue.recover()).toEqual([]);
  expect(withPendingPictures('remote-pc:', [])).toEqual([]);
});

test('a restart resumes only missing files, in field order, and keeps the uploaded reference in place', async () => {
  const before = chat();
  before.target.offline = true;
  before.attach(1);
  before.attach(2);
  const kept = before.queue.prepare(action(mixed), noop);
  before.queue.written(key, JSON.stringify([row(kept)]));
  disk.delete(original(1));
  disk.delete(original(2));
  const tried = [];
  const second = chat();
  await second.upload(kept, async ({ uri }) => {
    tried.push(disk.get(uri));
    if (tried.length === 2) throw new Error('Disconnected');
    return '/second.png';
  });
  expect(tried).toEqual(['two', 'one']);
  expect(second.dispatched).toEqual([]);
  expect(second.warnings).toHaveLength(1);
  const third = chat();
  await third.upload(kept, async ({ uri }) => {
    tried.push(disk.get(uri));
    return '/first.png';
  });
  expect(tried).toEqual(['two', 'one', 'one']);
  expect(third.dispatched).toEqual([
    {
      type: 'picturesUploaded',
      text: 'First [Image #1](/second.png) then [Image #2](/there.png) and [Image #3](/first.png)',
      sendRequestId: kept.sendRequestId,
      pairing,
    },
  ]);
  // An unanswered delivery still owns the copies. Its durable removal releases both.
  third.queue.written(key, JSON.stringify([{ id: kept.sendRequestId, goes: {} }]));
  expect(pictureEntries()).toHaveLength(1);
  third.queue.written(key, null);
  expect(saved()).toEqual([]);
});

test('a late original upload supplies just its own message and a removed picture lands nowhere', async () => {
  const { attach, queue, upload, dispatched } = chat();
  attach(1);
  attach(2);
  const kept = queue.prepare(action(picture), noop);
  queue.written(key, JSON.stringify([row(kept)]));
  let attempts = 0;
  const send = async () => {
    attempts++;
    return '/duplicate.png';
  };
  await upload(kept, send);
  expect(dispatched).toEqual([]);
  expect(queue.finished(2, '/removed.png')).toBe(true);
  expect(queue.finished(1, '/original.png')).toBe(true);
  await upload(kept, send);
  expect(attempts).toBe(0);
  expect(dispatched.map((item) => item.text)).toEqual(['[Image #1](/original.png)']);
});

test('only the original chat and pairing may upload, including while the target changes mid-call', async () => {
  const before = chat();
  before.attach(1);
  const kept = before.queue.prepare(action(picture), noop);
  const { queue, target, upload, dispatched } = chat();
  target.key = key + '-other';
  expect(queue.recover()).toEqual([]);
  target.key = key;
  target.pairing = 'another';
  expect(queue.recover()).toEqual([kept]);
  target.pairing = pairing;
  queue.written(key, JSON.stringify([row(kept)]));
  let calls = 0;
  const send = async () => {
    calls++;
    target.pairing = 'another';
    return '/old.png';
  };
  target.key = key + '-other';
  await upload(kept, send);
  target.key = key;
  await upload({ ...kept, text: 'different' }, send);
  await upload({ ...kept, pairing: 'another' }, send);
  expect(calls).toBe(0);
  await upload(kept, send);
  await upload(kept, send);
  expect(calls).toBe(1);
  expect(dispatched).toEqual([]);
  expect(pictureEntries()[0].files[0].path).toBeUndefined();
});

test('rapid retries share one upload and a cancellation during it prevents a late send', async () => {
  const before = chat();
  before.attach(1);
  const kept = before.queue.prepare(action(picture), noop);
  before.queue.written(key, JSON.stringify([row(kept)]));
  const { queue, upload, dispatched } = chat();
  let calls = 0;
  let finish;
  const send = () =>
    new Promise((resolve) => {
      calls++;
      finish = resolve;
    });
  const attempts = Array.from({ length: 5 }, () => upload(kept, send));
  expect(calls).toBe(1);
  queue.written(key, JSON.stringify([{ id: kept.sendRequestId, boxed: true, text: picture }]));
  finish('/late.png');
  await Promise.all(attempts);
  expect(dispatched).toEqual([]);
  expect(pictureEntries()[0].phase).toBe('draft');
  expect(chat().queue.recover()).toEqual([]);
  queue.draftWritten(key, '', new Set()); // An earlier draft save ended late.
  expect(pictureEntries()).toHaveLength(1);
  queue.draftWritten(key, 'Edited ' + picture);
  expect(pictureEntries()).toHaveLength(1);
  queue.draftWritten(key, 'Deleted the picture');
  expect(saved()).toEqual([]);
  expect(disk.has(original(1))).toBe(true);
});

test('if the durable chat write succeeded before the app closed, recovery does not replay its action', async () => {
  const before = chat();
  before.attach(1);
  const kept = before.queue.prepare(action(picture), noop);
  const after = chat();
  expect(after.queue.recover([kept.sendRequestId])).toEqual([]);
  expect(chat().queue.recover()).toEqual([]);
  await after.upload(kept, async () => '/one.png');
  expect(after.dispatched.map((item) => item.sendRequestId)).toEqual([kept.sendRequestId]);
});

test('a second original upload that lands during the first retry does not upload twice', async () => {
  const { queue, attach, upload, dispatched } = chat();
  attach(1);
  attach(2);
  const text = picture + ' [Image #2](ghostex-upload:2)';
  const kept = queue.prepare(action(text), noop);
  queue.written(key, JSON.stringify([row(kept)]));
  expect(queue.finished(1)).toBe(true);
  const sent = [];
  await upload(kept, async ({ uri }) => {
    sent.push(disk.get(uri));
    if (sent.length === 1) queue.finished(2, '/second.png');
    return '/first.png';
  });
  expect(sent).toEqual(['one']);
  expect(dispatched.map((item) => item.text)).toEqual(['[Image #1](/first.png) [Image #2](/second.png)']);
});

test('a cancelled picture can be sent again after picker eviction, even before the first attempt ends', async () => {
  const { queue, attach, upload, dispatched } = chat();
  attach(1);
  const first = queue.prepare(action(picture), noop);
  queue.written(key, JSON.stringify([row(first)]));
  queue.written(key, JSON.stringify([{ id: first.sendRequestId, boxed: true, text: picture }]));
  disk.delete(original(1));
  const next = queue.prepare(action('New ' + picture), noop);
  expect(next.sendRequestId).not.toBe(first.sendRequestId);
  queue.written(key, JSON.stringify([row(next)]));
  queue.draftWritten(key, '');
  expect(queue.finished(1, '/old.png')).toBe(true);
  await upload(next, async () => '/new.png');
  expect(dispatched.map((item) => item.text)).toEqual(['New [Image #1](/new.png)']);
  queue.written(key, null);
  expect(saved()).toEqual([]);
});

test('an older computer keeps its normal send path, but cannot accept a stale placeholder as just text', () => {
  const { target, queue, attach, warnings } = chat();
  target.keepsSends = false;
  const plain = action('hello');
  const withPicture = action('Look ' + picture);
  expect(queue.prepare(plain, noop)).toBe(plain);
  expect(queue.prepare(withPicture, noop)).toBeNull();
  expect(warnings).toHaveLength(1);
  attach(1);
  expect(queue.prepare(withPicture, noop)).toBe(withPicture);
  target.offline = true;
  expect(queue.prepare(withPicture, noop)).toBeNull();
  expect(warnings.at(-1)).toContain('Press Send when it reconnects');
  expect(queue.finished(1, '/image.png')).toBe(false);
  expect(pictureEntries()).toEqual([]);
});

test('joining computer entries twice resumes the queued and pending messages once, with their pictures', async () => {
  const before = chat();
  const from = 'old-entry';
  const to = 'kept-entry';
  const oldKey = 'remote-' + from + ':project:chat';
  const nextKey = 'remote-' + to + ':project:chat';
  const nextMark = 'kept-mark';
  before.target.key = oldKey;
  before.attach(1);
  const first = before.queue.prepare(action(picture), noop);
  before.queue.written(oldKey, JSON.stringify([row(first)]));
  before.attach(2);
  const second = before.queue.prepare(action('Next [Image #2](ghostex-upload:2)'), noop);
  const prefix = 'ghostex.sessionChat.unsend.';
  const records = new Map([
    [
      prefix + oldKey,
      JSON.stringify({
        w: 1,
        v: JSON.stringify([{ id: first.sendRequestId, unsent: { picturesAtMs: first.sentAtMs, pairing } }]),
      }),
    ],
  ]);
  const storage = {
    getAllKeys: async () => [...records.keys()],
    multiGet: async (keys) => keys.map((k) => [k, records.get(k)]),
    multiSet: async (pairs) => {
      for (const [k, v] of pairs) records.set(k, v);
    },
    multiRemove: async (keys) => {
      for (const k of keys) records.delete(k);
    },
  };
  const join = () =>
    migrateMachineData(
      storage,
      new Map([[from, to]]),
      new Set(),
      new Map([
        [from, pairing],
        [to, nextMark],
      ]),
    );
  fail = 'journal';
  await expect(join()).rejects.toThrow();
  expect(records.has(prefix + oldKey)).toBe(true);
  fail = '';
  await join();
  await join();
  expect(records.has(prefix + oldKey)).toBe(false);
  const rows = JSON.parse(JSON.parse(records.get(prefix + nextKey)).v);
  expect(rows.map((r) => r.id)).toEqual([first.sendRequestId]);
  expect(rows[0].unsent.pairing).toBe(nextMark);
  const after = chat();
  after.target.key = nextKey;
  after.target.pairing = nextMark;
  after.queue.boot('', {}, noop);
  const moved = [first, second].map((send) => ({ ...send, pairing: nextMark }));
  expect(after.queue.recover(rows.map((r) => r.id))).toEqual([moved[1]]);
  after.queue.written(nextKey, JSON.stringify(moved.map(row)));
  const uploads = [];
  for (const item of moved) {
    const send = async ({ uri }) => {
      uploads.push(disk.get(uri));
      return '/' + disk.get(uri) + '.png';
    };
    await Promise.all([after.upload(item, send), after.upload(item, send)]);
  }
  expect(uploads).toEqual(['one', 'two']);
  expect(after.dispatched.map((item) => item.sendRequestId)).toEqual(moved.map((send) => send.sendRequestId));
  expect(after.dispatched.map((item) => item.text)).toEqual(['[Image #1](/one.png)', 'Next [Image #2](/two.png)']);
  after.queue.written(nextKey, null);
  expect(pictureEntries()).toEqual([]);
  expect(saved()).toEqual([]);
});

test('a pending send from before re-pairing is restored for the person without uploading to the new computer', async () => {
  const before = chat();
  before.attach(1);
  const first = before.queue.prepare(action(picture), noop);
  const after = chat();
  after.target.pairing = 'different';
  expect(after.queue.boot(picture, version, noop)).toBe(true);
  expect(after.queue.recover()).toEqual([first]);
  after.queue.written(key, JSON.stringify([row(first)]));
  expect(after.queue.recover()).toEqual([]);
  let attempts = 0;
  await after.upload(first, async () => {
    attempts++;
    return '/wrong.png';
  });
  expect(attempts).toBe(0);
  expect(after.dispatched).toEqual([]);
  expect(pictureEntries()[0].action.pairing).toBe(pairing);
});

test('joining two entries moves a pending message of an earlier pairing without adopting it', async () => {
  const before = chat();
  before.attach(1);
  const first = before.queue.prepare(action(picture), noop);
  const storage = {
    getAllKeys: async () => [],
    multiGet: async () => [],
    multiSet: async () => {
      throw new Error('No chat record yet');
    },
    multiRemove: async () => {
      throw new Error('No chat record yet');
    },
  };
  const marks = new Map([
    ['pc', 'newer'],
    ['kept', 'current'],
  ]);
  await migrateMachineData(storage, new Map([['pc', 'kept']]), new Set(), marks);
  const after = chat();
  after.target.key = 'remote-kept:project:chat';
  after.target.pairing = 'current';
  expect(after.queue.recover()).toEqual([first]);
  expect(pictureEntries().map(({ key, action }) => [key, action.pairing])).toEqual([[after.target.key, pairing]]);
  expect(before.queue.recover()).toEqual([]);
});
