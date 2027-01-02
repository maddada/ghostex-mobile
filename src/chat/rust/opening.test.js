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
    const typeOf = (json) => {
      if (!json.startsWith('{')) return 'sessionDirectoryChanged';
      const { type, action } = JSON.parse(json);
      return ['loadOlder', 'readerPlace'].includes(action?.type) ? action.type : type;
    };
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
  firstFrame: { ...(await import('./firstFrame')) },
  timing: { ...(await import('../../terminal/openTiming')) },
};
/** What the timings heard of the older rows. */
let later = [];
let stages = [];
mock.module('../../terminal/openTiming', () => ({
  ...real.timing,
  markOlderRows: (_key, was) => later.push(was),
  markSessionOpen: (key, stage) => (stages.push(stage), real.timing.markSessionOpen(key, stage)),
}));
/** What the chat asks the computer for, with a way to answer each, and what the watch over its first frame says. */
let asked = [];
let frameHeld = null;
mock.module('./firstFrame', () => ({
  ...real.firstFrame,
  FirstFrame: class extends real.firstFrame.FirstFrame {
    hold() {
      return frameHeld;
    }
  },
}));
mock.module('react-native', () => ({
  ...reactNative,
  AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
}));
mock.module('./core-backend', () => ({ ...real.backend, createChatCoreBackend: () => core }));
/** The chat's stream: what `start` was told, the way in for a frame, and from where it was told to go on. */
let stream;
let waits;
let wentOn = [];
mock.module('./transport', () => ({
  ...real.transport,
  sessionChatRpc: (machine, method, params, _timeoutMs, signal) => {
    const call = { method, limit: params?.limit, signal, ...Promise.withResolvers() };
    signal?.addEventListener('abort', () => call.resolve({ error: { code: 'unreachable', message: '', endpoint: '' } }));
    asked.push(call);
    return whileWriting(machine.id, method, params, () => call.promise);
  },
  SessionChatStream: class {
    constructor(_machine, _projectId, _sessionId, callbacks, unseen) {
      stream = callbacks;
      if (unseen) log.push('unseen');
    }
    start(limit, waiting) {
      waits ??= waiting;
      log.push(`stream ${limit}`);
    }
    goOn(place) {
      wentOn.push(place);
      // What came since is there at once.
      if (place !== undefined) stream.onFrame({ type: 'sessionChatAppended' });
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
const {
  acquireRustChatHost,
  anyRustChatOpening,
  busyChatHostReason,
  openRustChatAhead,
  runningRustChatHost,
  rustChatKey,
  startRustChatHost,
} = await import('./host');
const { chatMachineLink, whileWriting } = await import('./machine-link');
afterAll(() => {
  mock.module('../../../modules/ghostex-native/src', () => real.native);
  mock.module('./core-backend', () => real.backend);
  mock.module('./transport', () => real.transport);
  mock.module('./storage', () => real.storage);
  mock.module('./firstFrame', () => real.firstFrame);
  mock.module('../../terminal/openTiming', () => real.timing);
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
  asked = [];
  frameHeld = null;
  wentOn = [];
  waits = undefined;
  later = [];
  stages = [];
});

test('the computer and the chat page are asked before the tap goes on', () => {
  releases.push(acquireRustChatHost(target()).release);
  expect(log[0]).toBe('stream 40');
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
  expect(log).toEqual(['stream 40']);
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

test('a chat of a screen counts as opening until it is live or ten seconds went by, one that only runs ahead does not', async () => {
  answer = () => ({ frame: { revision: 1, snapshot: { status: 'ready' } } });
  const ahead = acquireRustChatHost(target(), true);
  expect(anyRustChatOpening()).toBe(true);
  await pause();
  expect(anyRustChatOpening()).toBe(false);
  const opened = target();
  const screen = acquireRustChatHost(opened);
  await pause();
  expect(screen.host.live()).toBe(false);
  expect(anyRustChatOpening()).toBe(true);
  expect(anyRustChatOpening(rustChatKey(opened))).toBe(false);
  const now = Date.now();
  const clock = spyOn(Date, 'now').mockImplementation(() => now + 10_001);
  expect(anyRustChatOpening()).toBe(false);
  clock.mockRestore();
  screen.release();
  ahead.release();
  await pause();
  expect(anyRustChatOpening()).toBe(false);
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

test('a chat beside the one on screen is only made, until it is started or opened', async () => {
  const asked = () => log.filter((entry) => entry === 'stream 40').length;
  const beside = target();
  const parked = acquireRustChatHost(beside, true, true);
  await pause();
  // Its stream was made for a chat nobody sees, but never started, and no core was: it asked its computer for nothing.
  // Nobody waits for it or takes it for one that runs.
  expect(log).toEqual(['unseen']);
  expect(anyRustChatOpening()).toBe(false);
  expect(runningRustChatHost(beside)).toBe(null);
  expect(runningRustChatHost(beside, true)).toBe(parked.host);
  startRustChatHost(beside);
  startRustChatHost(beside);
  expect(asked()).toBe(1);
  expect(runningRustChatHost(beside)).toBe(parked.host);
  parked.release();

  // A tap on it, or a swipe to it, starts it too, and it is the same chat.
  const tapped = target();
  const waiting = acquireRustChatHost(tapped, true, true);
  openRustChatAhead(tapped);
  expect(asked()).toBe(2);
  const screen = acquireRustChatHost(tapped);
  expect(screen.host).toBe(waiting.host);
  expect(asked()).toBe(2);
  waiting.release();
  releases.push(screen.release);

  // One that goes unopened leaves nothing behind.
  const passed = target();
  acquireRustChatHost(passed, true, true).release();
  await pause();
  expect(runningRustChatHost(passed, true)).toBe(null);
  expect(asked()).toBe(2);
});

const connected = { id: 'two', name: 'Two' };
const read = (requestId, params) => ({ effects: [{ type: 'sendRpc', requestId, method: 'readSessionChat', params }] });
/** An open chat of a connected computer, whose last rows were read. */
const opened = async () => {
  spyOn(chatMachineLink(connected), 'current').mockReturnValue('socket');
  answer = (types) => (types.includes('start') ? read(1, { limit: 40 }) : {});
  const { host, release } = acquireRustChatHost({ ...target(), machine: connected });
  releases.push(release);
  await pause();
  expect(asked.map(({ limit }) => limit)).toEqual([40]);
  return host;
};
/** One whose core starts over with a read of one row, got it, and now reads its rows: the first frame isn't there. */
const readsAll = async () => {
  const host = await opened();
  asked.shift().resolve({ result: { epoch: 7, seq: 3, messages: [] }, error: null });
  await pause();
  log.length = 0;
  let all = read(3, { limit: 40 });
  answer = (types) => {
    if (types.includes('action')) return read(2, { limit: 1 });
    if (!types.includes('rpcSettled')) return {};
    const effects = all;
    all = {};
    return effects;
  };
  host.dispatch({ type: 'retry' });
  await pause();
  expect(asked.map(({ limit }) => limit)).toEqual([1]);
  asked[0].resolve({ result: { epoch: 7, messages: [] }, error: null });
  await pause();
  return host;
};
const settledEvents = () => log.filter(Array.isArray).flat().filter((type) => type === 'rpcSettled' || type === 'frame');

test('all rows are not read when the first frame comes after all', async () => {
  const held = Promise.withResolvers();
  frameHeld = held.promise;
  await readsAll();
  expect(asked.length).toBe(1);
  stream.onFrame({ type: 'sessionChatSnapshot' });
  held.resolve();
  await pause();
  expect(asked.length).toBe(1);
  // The core hears of the frame first, then that the read brought nothing.
  expect(settledEvents()).toEqual(['rpcSettled', 'frame', 'rpcSettled']);
});

test('all rows are read, once, when nothing of the first frame comes any more', async () => {
  const held = Promise.withResolvers();
  frameHeld = held.promise;
  await readsAll();
  held.resolve();
  await pause();
  expect(asked.map(({ limit }) => limit)).toEqual([1, 40]);
  asked[1].resolve({ result: { epoch: 7, messages: [] }, error: null });
  await pause();
  expect(asked.length).toBe(2);
  expect(settledEvents()).toEqual(['rpcSettled', 'rpcSettled']);
});

test('a message goes ahead of reading all rows: what is on its way is waited for, what is sent later calls the read off', async () => {
  const draft = Promise.withResolvers();
  void whileWriting('two', 'sendSessionChatMessage', {}, () => draft.promise);
  const host = await readsAll();
  expect(asked.length).toBe(1);
  draft.resolve();
  await pause();
  expect(asked.length).toBe(2);

  const send = (requestId) => {
    answer = (types) =>
      types.includes('action') ? { effects: [{ type: 'sendRpc', requestId, method: 'sendSessionChatMessage', params: {} }] } : {};
    host.dispatch({ type: 'test' });
    return pause();
  };
  await send(3);
  expect(asked[1].signal.aborted).toBe(true);
  expect(asked.map(({ method }) => method).slice(1)).toEqual(['readSessionChat', 'sendSessionChatMessage']);
  asked[2].resolve({ result: {}, error: null });
  await pause();
  expect(asked.map(({ limit }) => limit)).toEqual([1, 40, undefined, 40]);
  // Once: somebody who sends one message after the other gets the rows too.
  await send(4);
  expect(asked[3].signal?.aborted ?? false).toBe(false);
  expect(asked.length).toBe(5);
  asked[4].resolve({ result: {}, error: null });
});

test('a message whose answer takes long does not hold up the rows', async () => {
  const slow = Promise.withResolvers();
  void whileWriting('two', 'sendSessionChatMessage', {}, () => slow.promise);
  await readsAll();
  await pause(1_700);
  expect(asked.length).toBe(1);
  await pause(400);
  expect(asked.length).toBe(2);
  slow.resolve();
});

test('the stream goes on from where the first read ends, once the core has that read', async () => {
  for (const [epoch, place] of [
    [7, { epoch: 7, seq: 3 }],
    // Nothing followed the chat, so there is no place to go on from.
    [0, undefined],
  ]) {
    wentOn = [];
    asked = [];
    await opened();
    expect(waits).toBe(true);
    expect(wentOn).toEqual([]);
    log.length = 0;
    asked[0].resolve({ result: { epoch, seq: 3, messages: [] }, error: null });
    await pause();
    expect(wentOn).toEqual([place]);
    expect(settledEvents()).toEqual(place === undefined ? ['rpcSettled'] : ['rpcSettled', 'frame']);
  }
  wentOn = [];
  asked = [];
  await opened();
  asked[0].resolve({ error: { code: 'unreachable', message: '', endpoint: '' } });
  await pause();
  expect(wentOn).toEqual([undefined]);
});

/** One that shows its last rows, and has older ones to come. */
const showsLastRows = async () => {
  const host = await opened();
  const document = { status: 'ready', olderRowsOwed: true };
  answer = (types) => {
    if (types.includes('rpcSettled')) return { frame: { ...rows, snapshot: document } };
    return types.includes('loadOlder') ? page(2) : {};
  };
  asked[0].resolve({ result: { epoch: 7, seq: 3, messages: [] }, error: null });
  await pause();
  return host;
};
const page = (requestId) => read(requestId, { limit: 60, beforeOffset: 900, historyMode: 'turns' });

test('the older rows are asked for once the last ones show', async () => {
  const host = await showsLastRows();
  expect(host.getState().items.length).toBe(1);
  expect(asked.length).toBe(1);
  await pause(200);
  expect(asked.map(({ limit }) => limit)).toEqual([40, 60]);
  // They are asked for once.
  await pause(200);
  expect(asked.length).toBe(2);
  expect(later).toEqual([]);
  answer = (types) =>
    types.includes('rpcSettled') ? { frame: { ...rows, snapshot: { status: 'ready', olderRowsOwed: false } } } : {};
  asked[1].resolve({ result: { messages: [{}, {}] }, error: null });
  await pause();
  expect(later).toEqual([{ rows: 2, bytes: 0, pages: 1 }]);
});

test('every message goes ahead of the older rows', async () => {
  const host = await showsLastRows();
  await pause(200);
  const say = (requestId) => {
    answer = (types) =>
      types.includes('action') ? { effects: [{ type: 'sendRpc', requestId, method: 'sendSessionChatMessage', params: {} }] } : {};
    host.dispatch({ type: 'test' });
    return pause();
  };
  for (const at of [1, 3]) {
    await say(at + 10);
    expect(asked[at].signal.aborted).toBe(true);
    expect(asked.slice(at).map(({ limit }) => limit)).toEqual([60, undefined]);
    asked[at + 1].resolve({ result: {}, error: null });
    await pause();
    expect(asked[at + 2].limit).toBe(60);
  }
  log.length = 0;
  asked[5].resolve({ result: { messages: [] }, error: null });
  await pause();
  expect(settledEvents()).toEqual(['rpcSettled']);
});

test('also when the computer answers before the core asks for its rows', async () => {
  let up;
  starting = new Promise((resolve) => (up = resolve));
  answer = (types) => (types.includes('start') ? read(1, { limit: 40 }) : {});
  releases.push(acquireRustChatHost(target()).release);
  asked[0].resolve({ result: { epoch: 7, seq: 3, messages: [] }, error: null });
  await pause();
  expect(wentOn).toEqual([]);
  starting = null;
  up();
  await pause();
  expect(asked.length).toBe(1);
  expect(wentOn).toEqual([{ epoch: 7, seq: 3 }]);
  expect(settledEvents()).toEqual(['rpcSettled', 'frame']);
});

test('where the reader left off is told with the start, once, and again to a core that starts over', async () => {
  const told = () => log.filter(Array.isArray).flat().filter((type) => type === 'readerPlace').length;
  let up;
  starting = new Promise((resolve) => (up = resolve));
  const { host, release } = acquireRustChatHost(target());
  releases.push(release);
  host.dispatch({ type: 'readerPlace', up: false });
  host.dispatch({ type: 'readerPlace', up: true });
  host.dispatch({ type: 'readerPlace', up: true });
  // It is no tap, so a chat that is left does not stay for it.
  expect(host.finishing()).toBe(false);
  starting = null;
  up();
  await pause();
  expect(log[1][0]).toBe('start');
  expect(log[1]).toContain('readerPlace');
  expect(told()).toBe(1);

  const warn = spyOn(console, 'warn').mockImplementation(() => {});
  try {
    log.length = 0;
    // A change that fits nothing makes it start over.
    answer = (types) =>
      types.includes('action')
        ? { frame: { revision: 9, documentPatch: { base: 7, keys: { title: { to: 'Lost' } }, gone: [] } } }
        : {};
    host.dispatch({ type: 'anything' });
    await pause(20);
    expect(log).toContain('disposed');
    expect(told()).toBe(1);
  } finally {
    warn.mockRestore();
  }
});

test('a chat counts as here once there is something to read, not with one line of tool calls', async () => {
  const row = (id, text) => ({ kind: 'message', message: { id, role: 'assistant', text, blocks: [] } });
  const shows = async (items, olderRowsOwed) => {
    const itemsSplice = { start: 0, deleteCount: 9, items };
    answer = () => ({ frame: { revision: log.length, itemsSplice, snapshot: { status: 'working', olderRowsOwed } } });
    asked[0].resolve({ result: { epoch: 7, seq: 3, messages: [] }, error: null });
    await pause();
    return stages.includes('livePaint');
  };
  await opened();
  expect(await shows([row('a', '')], true)).toBe(false);
  for (const [items, owed] of [
    [[row('a', ''), row('b', 'Nearly done')], true],
    [[{ kind: 'completed-work', id: 'w' }], true],
    // And when that is all there is.
    [[row('a', '')], false],
  ]) {
    [asked, stages, answer] = [[], [], () => ({})];
    await opened();
    expect(await shows(items, owed)).toBe(true);
  }
});
