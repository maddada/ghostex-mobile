// How a chat opens: what is asked in the tap itself, what goes to the chat page together, and when its rows show.
import { afterAll, afterEach, expect, mock, test } from 'bun:test';
import { reactNative } from '../../../test/setup';

const log = [];
/** What the stand-in core answers a round with; it makes a frame unless it says otherwise. */
let answer = () => ({});
let starting = null;
const core = {
  starting: () => starting,
  settle: async (events, _context, stored) => {
    // The session list goes as a name for the page's own copy of it (`sharedDirectory.ts`).
    const types = events.map((json) => (json.startsWith('{') ? JSON.parse(json).type : 'sessionDirectoryChanged'));
    log.push(types);
    const { effects = [], frame = { revision: log.length } } = answer(types, stored) ?? {};
    return { handled: [{ ok: true, effects }], frame };
  },
  frame: async () => (log.push('frame'), { revision: 99 }),
  queryAsync: async () => null,
  onLost: () => () => undefined,
  dispose: () => void log.push('disposed'),
};
const real = {
  native: { ...(await import('../../../modules/ghostex-native/src')) },
  backend: { ...(await import('./core-backend')) },
  transport: { ...(await import('./transport')) },
  storage: { ...(await import('./storage')) },
};
mock.module('react-native', () => ({
  ...reactNative,
  AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
}));
mock.module('./core-backend', () => ({ ...real.backend, createChatCoreBackend: () => core }));
/** The chat's stream: what `start` was told, and the way in for a frame of the computer. */
let stream;
mock.module('./transport', () => ({
  ...real.transport,
  sessionChatRpc: () => new Promise(() => undefined),
  SessionChatStream: class {
    constructor(_machine, _projectId, _sessionId, callbacks, unseen) {
      stream = callbacks;
      if (unseen) log.push('unseen');
    }
    start(limit) {
      log.push(`stream ${limit}`);
    }
    stop() {}
    pause() {}
    resume() {}
    seed() {}
    widen() {}
    restart() {}
  },
}));
const written = [];
let writing = Promise.resolve();
mock.module('./storage', () => ({
  ...real.storage,
  readRecords: async (keys) => keys.map(() => null),
  readRetainedSnapshot: async () => null,
  writeRecord: async (key) => {
    await writing;
    // The phone's own marks of a first start are written too.
    if (key.store === 'sessionOptions') written.push(key.store);
  },
}));
const { acquireRustChatHost, openRustChatAhead } = await import('./host');
afterAll(() => {
  mock.module('../../../modules/ghostex-native/src', () => real.native);
  mock.module('./core-backend', () => real.backend);
  mock.module('./transport', () => real.transport);
  mock.module('./storage', () => real.storage);
  mock.module('react-native', () => reactNative);
});

const pause = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));
let last = 0;
const target = () => ({ machine: { id: 'one', name: 'One' }, projectId: 'p', sessionId: `s${++last}` });
let releases = [];
afterEach(async () => {
  for (const release of releases) release();
  releases = [];
  await pause();
  log.length = 0;
  written.length = 0;
  answer = () => ({});
  starting = null;
});

test('the computer and the chat page are asked before the tap goes on', () => {
  releases.push(acquireRustChatHost(target()).release);
  expect(log[0]).toBe('stream 300');
  expect(log[1][0]).toBe('start');
});

test('the screen takes over the chat its tap started, which ends with the screen and not before', async () => {
  const chat = target();
  openRustChatAhead(chat);
  openRustChatAhead(chat);
  const starts = () => log.filter((entry) => entry[0] === 'start').length;
  expect(starts()).toBe(1);
  const screen = acquireRustChatHost(chat);
  expect(starts()).toBe(1);
  await pause();
  expect(log).not.toContain('disposed');
  screen.release();
  await pause();
  expect(log).toContain('disposed');
});

test('while the page starts, all of an opening waits for it together', async () => {
  let up;
  starting = new Promise((resolve) => (up = resolve));
  releases.push(acquireRustChatHost(target()).release);
  stream.onFrame({ type: 'sessionChatSnapshot' });
  await pause();
  expect(log).toEqual(['stream 300']);
  starting = null;
  up();
  await pause();
  expect(log[1]).toContain('start');
  expect(log[1]).toContain('frame');
});

test('the stored settings and what the computer said meanwhile go to the page together', async () => {
  answer = (types) =>
    types.includes('start')
      ? { effects: [{ type: 'readComposerBoot', requestId: 1 }, { type: 'readRetainedSnapshot' }], frame: null }
      : {};
  releases.push(acquireRustChatHost(target()).release);
  stream.onFrame({ type: 'sessionChatSnapshot' });
  await pause(20);
  const second = log.filter(Array.isArray)[1];
  expect(second).toContain('composerBootRead');
  expect(second).toContain('retainedSnapshotLoaded');
  expect(second).toContain('frame');
  expect(log).not.toContain('frame');
});

const rows = { revision: 5, itemsSplice: { start: 0, deleteCount: 0, items: [{ id: 'a' }] } };
const write = { type: 'writeStorage', key: { store: 'sessionOptions', suffix: 'a' }, value: '1', durable: false };

test('rows show before the phone has written its storage', async () => {
  let done;
  writing = new Promise((resolve) => (done = resolve));
  const { host, release } = acquireRustChatHost(target());
  releases.push(release);
  await pause();
  answer = (types) => (types.includes('frame') ? { effects: [write], frame: rows } : {});
  stream.onFrame({ type: 'sessionChatSnapshot' });
  await pause();
  expect(host.getState().items.length).toBe(1);
  expect(written).toEqual([]);
  done();
  await pause();
  expect(written).toEqual(['sessionOptions']);
});

test("a frame that comes with the user's message waits until what the message needs is written", async () => {
  let done;
  writing = new Promise((resolve) => (done = resolve));
  const { host, release } = acquireRustChatHost(target());
  releases.push(release);
  await pause();
  const send = { type: 'sendRpc', requestId: 9, method: 'sendSessionChatMessage', params: {} };
  answer = (types) => (types.includes('frame') ? { effects: [write, send], frame: rows } : {});
  stream.onFrame({ type: 'sessionChatSnapshot' });
  await pause();
  expect(host.getState().items.length).toBe(0);
  done();
  await pause();
  expect(host.getState().items.length).toBe(1);
});

test('a chat without a message is there as soon as the computer said so', async () => {
  const { host, release } = acquireRustChatHost(target());
  releases.push(release);
  await pause();
  const says = (status, loadingStage = null) => {
    answer = () => ({ frame: { revision: log.length + 50, snapshot: { status, loadingStage } } });
    stream.onFrame({ type: 'sessionChatSnapshot' });
    return pause();
  };
  await says('loading');
  expect(host.live()).toBe(false);
  await says('empty');
  expect(host.getState().items.length).toBe(0);
  expect(host.live()).toBe(true);
});

test('a chat read ahead does not make its connection asked more often', () => {
  releases.push(acquireRustChatHost(target(), true).release, acquireRustChatHost(target()).release);
  expect(log.filter((entry) => entry === 'unseen').length).toBe(1);
});

test('what comes while an opening never settles still reaches the core', async () => {
  let rounds = 0;
  answer = (types) => {
    rounds += 1;
    // Late in the opening, as a message the user sends would come.
    if (rounds === 12) stream.onFrame({ type: 'sessionChatSnapshot' });
    if (types.includes('frame') || rounds > 12) return {};
    return { effects: [{ type: 'readStorage', key: { store: 'sessionOptions', suffix: 'a' } }], frame: null };
  };
  releases.push(acquireRustChatHost(target()).release);
  await pause(50);
  expect(rounds).toBeGreaterThan(12);
  expect(log.filter((entry) => Array.isArray(entry) && entry.includes('frame')).length).toBe(1);
});

test('a chat read ahead runs hidden, is shown by the screen that takes it, and runs on hidden after it', async () => {
  const chat = target();
  answer = (types) => (types.includes('frame') ? { frame: rows } : {});
  const ahead = acquireRustChatHost(chat, true);
  stream.onFrame({ type: 'sessionChatSnapshot' });
  await pause();
  expect(ahead.host.live()).toBe(true);
  expect(log.flat().filter((type) => type === 'visibility').length).toBe(0);
  ahead.rest();
  await pause();
  expect(log.flat().filter((type) => type === 'visibility').length).toBe(1);

  const screen = acquireRustChatHost(chat);
  expect(screen.host).toBe(ahead.host);
  expect(screen.host.getState().items.length).toBe(1);
  await pause();
  expect(log.flat().filter((type) => type === 'visibility').length).toBe(2);
  ahead.rest();
  await pause();
  expect(log.flat().filter((type) => type === 'visibility').length).toBe(2);

  screen.release();
  await pause();
  expect(log.flat().filter((type) => type === 'visibility').length).toBe(3);
  expect(log).not.toContain('disposed');
  ahead.release();
  await pause();
  expect(log).toContain('disposed');
});
