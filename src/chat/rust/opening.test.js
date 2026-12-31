// How a chat opens: what is asked in the tap itself, what goes to the chat page together, and when its rows show.
import { afterAll, afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reactNative } from '../../../test/setup';

const log = [];
/** What the stand-in core answers a round with; it makes a frame unless it says otherwise. */
let answer = () => ({});
let starting = null;
/** Holds the answers back, as Android's main thread does while it draws the chat's screen. */
let held = null;
/** The reads the last message left open, which one that comes along behind it answers first (`settle` in chat-core.html). */
let owed = [];
const core = {
  starting: () => starting,
  settle: async (events, _context, stored, _last, _now, along) => {
    // The session list goes as a name for the page's own copy of it (`sharedDirectory.ts`).
    const typeOf = (json) => (json.startsWith('{') ? JSON.parse(json).type : 'sessionDirectoryChanged');
    const lead = [];
    let left = along ? owed : [];
    while (left.length > 0 && stored[left[0].type] !== undefined) lead.push(...stored[left.shift().type]);
    const types = [...lead, ...events].map(typeOf);
    log.push(types);
    if (along) log.push('along');
    const { effects = [], frame = { revision: log.length } } = answer(types, stored) ?? {};
    owed = [...left, ...effects.filter(({ type }) => type.startsWith('read'))];
    const handled = types.map((_type, index) => ({ ok: true, effects: index === 0 ? effects : [] }));
    left = left.length;
    await held;
    return { handled, frame: left > 0 ? null : frame, lead: lead.length, left };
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
    setUnseen(unseen) {
      log.push(unseen ? 'unseen' : 'seen');
    }
  },
}));
const written = [];
let writing = Promise.resolve();
/** The phone has no room for a copy. */
let full = false;
/** The last copies of chats that were left. */
const copies = [];
mock.module('./storage', () => ({
  ...real.storage,
  readRecords: async (keys) => keys.map(() => null),
  readRetainedSnapshot: async () => null,
  writeRetainedSnapshot: async (_key, value, wanted) => {
    if (full) throw new Error('no space');
    copies.push([value, wanted()]);
  },
  writeLastSnapshot: async (_key, copy, wanted) => {
    const last = await copy;
    if (last !== null) copies.push([last.value, wanted()]);
  },
  writeRecord: async (key) => {
    await writing;
    // The phone's own marks of a first start are written too.
    if (key.store === 'sessionOptions') written.push(key.store);
  },
}));
const { notePairingChanged } = await import('../../machines/pairingEpoch');
const { acquireRustChatHost, busyChatHostReason, openRustChatAhead } = await import('./host');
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
  held = null;
  owed = [];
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

const opens = { effects: [{ type: 'readComposerBoot', requestId: 1 }, { type: 'readRetainedSnapshot' }], frame: null };

test('while the first answer is held up, what the phone kept and what the computer says follow without it', async () => {
  let go;
  held = new Promise((resolve) => (go = resolve));
  answer = (types) => (types.includes('start') ? opens : types.includes('frame') ? { frame: rows } : {});
  const { host, release } = acquireRustChatHost(target());
  releases.push(release);
  await pause();
  expect(log.filter((entry) => entry === 'along').length).toBe(1);
  expect(log.filter(Array.isArray)[1]).toEqual(['composerBootRead', 'retainedSnapshotLoaded']);
  stream.onFrame({ type: 'sessionChatSnapshot' });
  await pause();
  expect(log.filter(Array.isArray)[2]).toContain('frame');
  expect(host.getState().items.length).toBe(0);
  go();
  await pause();
  expect(host.getState().items.length).toBe(1);
  // Nothing went twice: neither the kept settings nor the computer's message.
  for (const type of ['start', 'composerBootRead', 'retainedSnapshotLoaded', 'frame']) {
    expect(log.filter(Array.isArray).flat().filter((entry) => entry === type).length).toBe(1);
  }
});

test('a read that what came along did not answer is answered by the phone, once', async () => {
  let go;
  held = new Promise((resolve) => (go = resolve));
  const record = { type: 'readStorage', key: { store: 'sessionOptions', suffix: 'not asked ahead' } };
  answer = (types) =>
    types.includes('start') ? { ...opens, effects: [...opens.effects, record] } : types.includes('storageLoaded') ? { frame: rows } : {};
  const { host, release } = acquireRustChatHost(target());
  releases.push(release);
  await pause();
  go();
  await pause(20);
  expect(log.filter(Array.isArray).flat().filter((type) => type === 'storageLoaded').length).toBe(1);
  expect(log.filter(Array.isArray).flat().filter((type) => type === 'composerBootRead').length).toBe(1);
  expect(host.getState().items.length).toBe(1);
});

test('once a chat is live, its next message waits for the answer to the last', async () => {
  answer = (types) => (types.includes('frame') ? { frame: rows } : {});
  releases.push(acquireRustChatHost(target()).release);
  stream.onFrame({ type: 'sessionChatSnapshot' });
  await pause();
  let go;
  held = new Promise((resolve) => (go = resolve));
  const before = log.filter(Array.isArray).length;
  stream.onFrame({ type: 'sessionChatSnapshot' });
  await pause();
  stream.onFrame({ type: 'sessionChatSnapshot' });
  await pause();
  expect(log.filter(Array.isArray).length).toBe(before + 1);
  go();
  await pause();
  expect(log.filter(Array.isArray).length).toBe(before + 2);
});

test('a chat that only runs ahead stays for the tap, even when it would end before the screen is there', async () => {
  const chat = target();
  const ahead = acquireRustChatHost(chat, true);
  await pause();
  openRustChatAhead(chat);
  ahead.release();
  await pause();
  expect(log).not.toContain('disposed');
  const screen = acquireRustChatHost(chat);
  expect(screen.host).toBe(ahead.host);
  screen.release();
  await pause();
  expect(log).toContain('disposed');
});

/** A chat of the last ones that a screen had and left. */
async function leftChat() {
  const chat = target();
  const ahead = acquireRustChatHost(chat, true);
  await pause();
  const screen = acquireRustChatHost(chat);
  stream.onFrame({ seq: 1 });
  await pause();
  return { chat, ahead, screen, host: ahead.host };
}

test('a chat that was left blocks an update as long as a picture is on its way', async () => {
  const { ahead, screen, host } = await leftChat();
  const busy = spyOn(host, 'uploading').mockReturnValue(true);
  spyOn(host, 'getState').mockReturnValue({ composer: { pendingSend: false, heldSend: null, text: '', failedPictures: [], uploadTokens: { a: 'uploading' } }, document: null });
  screen.release();
  await pause();
  expect(busyChatHostReason()).toBe('uploading');
  busy.mockReturnValue(false);
  spyOn(host, 'finishing').mockReturnValue(false);
  expect(busyChatHostReason()).toBeNull();
  ahead.release();
  await pause();
});

test('what a chat asked a screen for while nobody had it does not come up at the next opening', async () => {
  const { chat, ahead, screen, host } = await leftChat();
  const ask = (message) => host.view({ kind: 'toast', level: 'info', message });
  ask('before');
  screen.release();
  await pause();
  ask('after');
  // The tap has it from here on, its screen comes later.
  openRustChatAhead(chat);
  ask('new');
  const heard = [];
  host.onViewRequest(({ message }) => heard.push(message));
  expect(heard).toEqual(['new']);
  ahead.release();
  acquireRustChatHost(chat).release();
  await pause();
});

test('what the computer writes in a chat nobody has goes to the core together, and before anything that comes after it', async () => {
  const { chat, ahead, screen, host } = await leftChat();
  screen.release();
  await pause();
  log.length = 0;
  for (let seq = 2; seq < 12; seq += 1) {
    stream.onFrame({ seq });
    await Promise.resolve();
  }
  await pause();
  expect(log).toEqual([]);
  host.dispatch({ type: 'anything' });
  await pause();
  expect(log[0]).toEqual([...Array(10).fill('frame'), 'action']);
  stream.onFrame({ seq: 12 });
  await pause();
  // The tap brings what is held along.
  const again = acquireRustChatHost(chat);
  await pause();
  expect(log.find((entry) => entry.includes('visibility'))[0]).toBe('frame');
  stream.onFrame({ seq: 13 });
  await pause();
  expect(log.at(-1)).toEqual(['frame']);
  again.release();
  ahead.release();
  await pause();
});

test('a chat that ran on reads again what another chat wrote for all of them, and only then', async () => {
  const { chat, ahead, screen } = await leftChat();
  screen.release();
  await pause();
  log.length = 0;
  acquireRustChatHost(chat).release();
  await pause();
  expect(log.flat()).not.toContain('storageBatchLoaded');
  await real.storage.writeRecord({ store: 'tasksCollapsed', suffix: '' }, '1', Date.now());
  const again = acquireRustChatHost(chat);
  await pause();
  expect(log.flat()).toContain('storageBatchLoaded');
  again.release();
  ahead.release();
  await pause();
});

test('a message in its undo time is stored before it shows; a record that may be lost is not waited for', async () => {
  const write = (durable) => ({ type: 'writeStorage', key: { store: 'unsend', suffix: 's' }, value: 'x', durable });
  for (const durable of [true, false]) {
    answer = () => ({});
    const screen = acquireRustChatHost(target());
    await pause();
    let done;
    writing = new Promise((resolve) => (done = resolve));
    answer = (types) => (types.includes('action') ? { effects: [write(durable)], frame: { revision: 500, minimap: [] } } : {});
    screen.host.dispatch({ type: 'anything' });
    await pause();
    expect(screen.host.getState().revision === 500).toBe(!durable);
    done();
    writing = Promise.resolve();
    await pause();
    expect(screen.host.getState().revision).toBe(500);
    screen.release();
    await pause();
  }
  answer = () => ({});
});

test('a frame with only what changed in the document leaves the rest as it was', async () => {
  const dock = { rows: [{ id: 'one' }] };
  const frames = [
    { revision: 10, snapshot: { status: 'ready', title: 'Old', workDock: dock, prompt: { id: 'p' } } },
    // Only rows changed here: the next change still counts from 10.
    { revision: 11, itemsSplice: { start: 0, deleteCount: 0, items: [{ kind: 'message', message: { id: 'm' } }] } },
    { revision: 12, documentPatch: { base: 10, keys: { title: { to: 'New' } }, gone: ['prompt'] } },
    { revision: 13, documentPatch: { base: 12, keys: { title: { to: 'Newer' } }, gone: [] } },
  ];
  const screen = acquireRustChatHost(target());
  releases.push(screen.release);
  await pause();
  const next = async () => {
    // One frame a step: showing the chat sends an action of its own, which changes nothing.
    let frame = frames.shift();
    const { revision } = frame;
    answer = (types) => {
      const made = types.includes('action') ? frame : undefined;
      if (made !== undefined) frame = undefined;
      return { frame: made ?? { revision } };
    };
    screen.host.dispatch({ type: 'anything' });
    await pause();
    return screen.host.getState();
  };
  const whole = (await next()).document;
  await next();
  const changed = (await next()).document;
  expect(changed).toEqual({ status: 'ready', title: 'New', workDock: dock });
  expect(changed.workDock).toBe(whole.workDock);
  // The one before is still what it was, for whoever draws from it.
  expect(whole.title).toBe('Old');
  expect((await next()).document.title).toBe('Newer');
  expect(screen.host.getState().items.length).toBe(1);
});

test('a change that fits nothing the chat has starts its core over', async () => {
  const screen = acquireRustChatHost(target());
  releases.push(screen.release);
  await pause();
  const warn = spyOn(console, 'warn').mockImplementation(() => undefined);
  try {
    answer = (types) =>
      types.includes('action')
        ? { frame: { revision: 9, documentPatch: { base: 7, keys: { title: { to: 'Lost' } }, gone: [] } } }
        : { frame: { revision: 1, snapshot: { status: 'ready', title: 'Whole' } } };
    log.length = 0;
    screen.host.dispatch({ type: 'anything' });
    await pause(20);
    expect(log).toContain('disposed');
    expect(log.filter((entry) => entry[0] === 'start').length).toBe(1);
    expect(screen.host.getState().document.title).toBe('Whole');
  } finally {
    warn.mockRestore();
  }
});

/** A chat that runs, before anything was saved. */
async function running() {
  copies.length = 0;
  answer = () => ({ frame: { revision: 5, snapshot: { status: 'ready' } } });
  const chat = target();
  const screen = acquireRustChatHost(chat);
  await pause();
  log.length = 0;
  return { chat, screen };
}
const copyOf = (value) => ({ effects: [{ type: 'writeRetainedSnapshot', value }] });

test('a chat that is left hands over what its core had not saved yet, before the core goes', async () => {
  const { screen } = await running();
  answer = (types) => (types.includes('visibility') ? copyOf('last') : {});
  screen.release();
  await pause();
  expect(log).toEqual([['visibility'], 'disposed']);
  expect(copies).toEqual([['last', true]]);
});

test('a copy that is on its way when the chat is left is stored, though the core counts it as saved', async () => {
  const { screen } = await running();
  let give;
  held = new Promise((resolve) => (give = resolve));
  answer = (types) => (types.includes('frame') ? copyOf('on its way') : {});
  stream.onFrame({ type: 'sessionChatSnapshot' });
  await pause();
  // The frame made the host ask for its chat box again, after which a chat that is left stays for five seconds.
  screen.host.actedAt = 0;
  screen.release();
  await pause();
  expect(log.at(-1)).toBe('disposed');
  expect(copies).toEqual([]);
  give();
  await pause();
  expect(copies).toEqual([['on its way', true]]);
});

test('a copy the phone had no room for is tried again when the chat is left', async () => {
  const { screen } = await running();
  answer = (types) => (types.includes('frame') ? copyOf('refused') : {});
  full = true;
  stream.onFrame({ type: 'sessionChatSnapshot' });
  await pause();
  full = false;
  expect(copies).toEqual([]);
  screen.host.actedAt = 0;
  screen.release();
  await pause();
  expect(copies).toEqual([['refused', true]]);
});

test('a copy is not wanted once its computer was paired again, however the chat ends', async () => {
  const { chat, screen } = await running();
  answer = (types) => (types.includes('visibility') || types.includes('frame') ? copyOf('old computer') : {});
  notePairingChanged(chat.machine.id);
  stream.onFrame({ type: 'sessionChatSnapshot' });
  await pause();
  screen.release();
  await pause();
  expect(copies.length).toBe(2);
  expect(copies.map(([, wanted]) => wanted)).toEqual([false, false]);
});
