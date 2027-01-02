// The order in which the phone does things about chats before they are opened (`readAhead.ts`), on a clock of its own.
import { afterAll, beforeAll, expect, jest, mock, test } from 'bun:test';
import { reactNative } from '../../../test/setup';

const real = {
  host: { ...(await import('./host')) },
  textAhead: { ...(await import('./textAhead')) },
  painted: { ...(await import('./paintedChat')) },
  link: { ...(await import('./machine-link')) },
  bridge: { ...(await import('./wasm-core/bridge')) },
  health: { ...(await import('../../machines/connectionHealth')) },
  transport: { ...(await import('./transport')) },
  lookups: { ...(await import('../../screens/terminal-screen/session-lookups')) },
  native: { ...(await import('../../../modules/ghostex-native/src')) },
};
const log = [];
/** The chats with whose messages the line was tried, once each time. */
const tried = [];
/** The chats that run, by session, with what holds them. */
const hosts = new Map();
let seen;
/** A chat's newest rows were kept: by a read, or by the chat itself when it ended. */
let kept;
let forgotten;
/** What happens once while the rows of this chat are asked for. */
let during = null;
/** The computer doesn't answer in time. */
let slow = false;
/** How long a chat takes to start, and its rows to come. */
let takes = 0;
/** How long its rows are on their way, and the messages that try the line. */
let line = 0;
/** The chats whose rows their computer was asked for, while a test wants to know. */
let loads = null;
let cutToolOutputs = true;
/** What happens at the next answer that times the way. */
let onTrip = () => undefined;
let grown;
let opening = false;
const hold = (target, ahead) => {
  const id = target.sessionId;
  if (!hosts.has(id)) log.push(`start ${id}`);
  hosts.set(id, (hosts.get(id) ?? 0) + 1);
  const liveAt = Date.now() + takes;
  const live = () => Date.now() >= liveAt;
  const subscribe = (look) => {
    const again = setInterval(look, 100);
    return () => clearInterval(again);
  };
  const host = { live, getState: () => ({ status: 'running' }), subscribe };
  if (!ahead) seen(real.host.rustChatKey(target));
  const release = () => {
    const left = hosts.get(id) - 1;
    if (left > 0) return void hosts.set(id, left);
    hosts.delete(id);
    kept(real.host.rustChatKey(target));
    log.push(`end ${id}`);
  };
  return { host, release, rest: () => undefined };
};
/** All that listen: in the whole run, the connection's code signs up after the one that is tested here. */
const stateListeners = [];
const app = {
  currentState: 'active',
  addEventListener: (_name, listener) => {
    stateListeners.push(listener);
    return { remove() {} };
  },
};
const appState = (state) => {
  app.currentState = state;
  for (const listener of stateListeners) listener(state);
};
mock.module('react-native', () => ({
  ...reactNative,
  AppState: app,
}));
/** All that listen to the connections. */
const connectionListeners = [];
const connects = (machineId) => connectionListeners.forEach((listener) => listener({ machineId, state: 'connected' }));
mock.module('../../../modules/ghostex-native/src', () => ({
  ...real.native,
  GhostexNative: { addListener: (_name, listener) => void connectionListeners.push(listener) },
}));
mock.module('./host', () => ({
  ...real.host,
  acquireRustChatHost: hold,
  anyRustChatOpening: () => opening,
  onRustChatSeen: (listener) => void (seen = listener),
  runningRustChatHost: ({ sessionId }) => (hosts.has(sessionId) ? {} : null),
}));
mock.module('./textAhead', () => ({
  ...real.textAhead,
  keepChatText: async (target, { answered, stopped, ask }) => {
    log.push(`text ${target.sessionId}`);
    if (loads !== null) await ask({ sessionId: target.sessionId, limit: 300, cutToolOutputs });
    if (line > 0) await new Promise((resolve) => setTimeout(resolve, line));
    answered?.();
    if (takes > 0) await new Promise((resolve) => setTimeout(resolve, takes));
    if (stopped()) return (log.push('stopped'), false);
    if (during?.[0] === target.sessionId) {
      during[1]();
      during = null;
    }
    if (slow) return false;
    kept(real.host.rustChatKey(target));
    return true;
  },
}));
mock.module('./paintedChat', () => ({ ...real.painted, onPaintedChatKept: (listener) => void (kept = listener), onPaintedChatsForgotten: (listener) => void (forgotten = listener) }));
mock.module('./machine-link', () => ({
  ...real.link,
  chatMachineLink: () => ({ current: () => 'socket', capabilities: () => [] }),
}));
mock.module('../../machines/connectionHealth', () => ({ ...real.health, roundTrip: async () => 5 }));
mock.module('./transport', () => ({
  ...real.transport,
  sessionChatRpc: async ({ id }, _method, { sessionId, limit }) => {
    // One message comes before and after them, to time the way.
    if (limit === 1) return onTrip(), noteAsked(id)(true), { result: 'x'.repeat(4_000), error: null };
    if (limit === 20) tried.push(sessionId);
    if (limit === 300) loads.push(sessionId);
    const end = beginLinkTransfer(id, 30_000);
    if (line > 0) await new Promise((resolve) => setTimeout(resolve, line));
    end(true);
    return { result: 'x'.repeat(40_000), error: null };
  },
}));
mock.module('./wasm-core/bridge', () => ({
  ...real.bridge,
  wasmCoreBridge: { currentPage: () => 1, onGrown: (listener) => void (grown = listener) },
}));
mock.module('../../screens/terminal-screen/session-lookups', () => ({ ...real.lookups, sessionOpensInChatView: () => true }));
const { initChatReadAhead, keepLastRows } = await import('./readAhead');
const { whileWriting } = real.link;
const { notePairingChanged } = await import('../../machines/pairingEpoch');
const { beginLinkTransfer, noteAsked } = await import('../../remote/linkActivity');
const { notePersonActive, personStartsWaiting } = await import('../../app/personWaits');
const { useInventoryStore } = await import('../../inventory/store');
const { useMachinesStore } = await import('../../machines/store');

const machine = { id: 'one', name: 'One' };
const list = {};
let loadedAt = 1;
const publish = () => {
  const sessions = Object.entries(list).map(([sessionId, more]) => ({ projectId: 'p', sessionId, isSleeping: false, isLive: true, activity: 'idle', status: 'idle', lastActiveAt: '1', ...more }));
  useInventoryStore.setState({ inventoriesByMachineId: { one: { fromCache: false, loadedAt, summary: { sessions } } } });
};
const { immediate } = { immediate: setImmediate };
const pass = async (ms) => {
  for (let left = ms; left > 0; left -= 100) {
    jest.advanceTimersByTime(100);
    await new Promise((resolve) => immediate(resolve));
  }
};
const did = () => log.splice(0);
/** The chat of the next `what`, at the moment it happens. */
const next = async (what) => {
  for (let tries = 0; tries < 1_000; tries += 1) {
    await pass(100);
    const entry = did().find((done) => done.startsWith(`${what} `));
    if (entry !== undefined) return entry.slice(what.length + 1);
  }
  throw new Error(`no ${what}`);
};
const visit = (sessionId) => hold({ machine, projectId: 'p', sessionId }).release;

const before = [useInventoryStore.getState().inventoriesByMachineId, useMachinesStore.getState().machines];
beforeAll(() => jest.useFakeTimers());
afterAll(() => {
  jest.useRealTimers();
  useInventoryStore.setState({ inventoriesByMachineId: before[0] });
  useMachinesStore.setState({ machines: before[1] });
  mock.module('./host', () => real.host);
  mock.module('./textAhead', () => real.textAhead);
  mock.module('./paintedChat', () => real.painted);
  mock.module('./machine-link', () => real.link);
  mock.module('./wasm-core/bridge', () => real.bridge);
  mock.module('../../machines/connectionHealth', () => real.health);
  mock.module('./transport', () => real.transport);
  mock.module('../../screens/terminal-screen/session-lookups', () => real.lookups);
  mock.module('../../../modules/ghostex-native/src', () => real.native);
  mock.module('react-native', () => reactNative);
});

test('a day with chats that run ahead', async () => {
  useMachinesStore.setState({ machines: [machine] });
  for (const [index, id] of ['a', 'b', 'c', 'd', 'e'].entries()) list[id] = { lastActiveAt: String(9 - index) };
  initChatReadAhead();
  await pass(100);
  publish();
  await pass(2_400);
  // Not while the app still draws its first screens.
  expect(did()).toEqual([]);
  // Most taps come within a few seconds of the list, and even a try of the line is in their way on a slow one.
  await pass(1_400);
  expect(tried).toEqual([]);
  await pass(3_200);
  // A few messages try the line. Then the likeliest one starts, the rows of the others come at once after it, then two more.
  expect(tried.splice(0)).toEqual(['a']);
  expect(did()).toEqual(['start a', 'text c', 'text d', 'text e', 'start b']);
  await pass(6_000);
  expect(did()).toEqual(['start c']);
  await pass(120_000);
  expect(did()).toEqual([]);

  // A short visit: the chat stays, and the one furthest back makes room at once.
  const leave = visit('e');
  await pass(400);
  leave();
  await pass(20_000);
  expect(did()).toEqual(['start e', 'end c']);
  expect([...hosts.keys()].sort()).toEqual(['a', 'b', 'e']);

  // News takes a place, at most one a minute; the chat opened last keeps its own.
  list.d = { lastActiveAt: '20', activity: 'attention' };
  publish();
  await pass(5_000);
  expect(did()).toEqual(['end b', 'start d']);
  list.c = { lastActiveAt: '21', activity: 'attention' };
  publish();
  await pass(5_000);
  // A place was given away within this minute, so its rows have to do.
  expect(did()).toEqual(['text c']);
  await pass(60_000);
  expect(did()).toEqual(['end a', 'start c']);
  expect([...hosts.keys()].sort()).toEqual(['c', 'd', 'e']);

  // While a chat of a screen opens, nothing else starts.
  opening = true;
  list.f = { lastActiveAt: '30' };
  publish();
  await pass(5_000);
  expect(did()).toEqual([]);
  opening = false;
  await pass(3_000);
  expect(did()).toEqual(['text f']);

  // Nor does one that runs end to make room for news.
  opening = true;
  await pass(60_000);
  list.b = { lastActiveAt: '31', activity: 'attention' };
  publish();
  await pass(5_000);
  expect(did()).toEqual([]);
  opening = false;
  await pass(5_000);
  expect(did()).toEqual(['end d', 'start b']);

  // A new chat nobody wrote in is left alone: the computer closes it by itself only if nobody else opened it.
  list.n = { lastActiveAt: '40', isDraft: true };
  publish();
  await pass(70_000);
  expect(did().filter((entry) => entry.endsWith(' n'))).toEqual([]);
  delete list.n;

  // The agent writes its last answer while the rows are asked for: they are asked for once more.
  const text = [...'abcdef'].find((id) => !hosts.has(id));
  during = [
    text,
    () => {
      list[text].lastActiveAt = '51';
      publish();
    },
  ];
  list[text] = { lastActiveAt: '50' };
  publish();
  await pass(400_000);
  expect(did().filter((entry) => entry.endsWith(text))).toEqual([`text ${text}`, `text ${text}`]);

  // A computer that never answers in time isn't asked every 20 seconds, although there is news.
  slow = true;
  const late = [...'abcdef'].find((id) => !hosts.has(id));
  list[late] = { lastActiveAt: '60', activity: 'attention' };
  // The three that run have newer news, so it gets no place among them.
  for (const id of hosts.keys()) list[id] = { lastActiveAt: '70', activity: 'attention' };
  publish();
  await pass(290_000);
  expect(did().filter((entry) => entry.endsWith(late))).toEqual([`text ${late}`]);
  slow = false;

  // Paired again: the phone kept nothing of it.
  await pass(300_000);
  did();
  publish();
  await pass(20_000);
  expect(did()).toEqual([]);
  forgotten('one');
  publish();
  await pass(20_000);
  expect(did().sort()).toEqual(Object.keys(list).filter((id) => !hosts.has(id)).map((id) => `text ${id}`));

  // Switched off in the app: its chats end, and it is asked nothing more.
  useMachinesStore.setState({ machines: [{ ...machine, disabled: true }] });
  await pass(5_000);
  expect(did().every((entry) => entry.startsWith('end'))).toBe(true);
  expect(hosts.size).toBe(0);
  useMachinesStore.setState({ machines: [machine] });
  await pass(20_000);
  expect(hosts.size).toBe(3);

  // The page gives its memory back once no chat runs.
  grown();
  expect(hosts.size).toBe(0);
  did();
  await pass(5_000);
  expect(did()).toEqual([]);
  await pass(190_000);
  expect(hosts.size).toBe(3);

  // Out of sight: a short look at another app keeps them.
  appState('background');
  await pass(30_000);
  appState('active');
  await pass(60_000);
  expect(hosts.size).toBe(3);
  appState('background');
  await pass(61_000);
  expect(hosts.size).toBe(0);

  // A slow phone or line: each chat is followed by a rest four times as long, whatever the list says meanwhile.
  forgotten('one');
  did();
  takes = 2_000;
  appState('active');
  const times = [];
  for (let second = 0; second < 60; second += 1) {
    if (second % 3 === 0) publish();
    await pass(1_000);
    if (did().length > 0) times.push(second);
  }
  expect(times.length).toBeGreaterThan(4);
  for (const [index, at] of times.slice(1).entries()) expect(at - times[index]).toBeGreaterThanOrEqual(10);

  // A tap ends what is read ahead, and it is asked for again once that chat is open.
  forgotten('one');
  const asked = await next('text');
  opening = true;
  await pass(3_000);
  expect(did()).toEqual(['stopped']);
  await pass(20_000);
  expect(did()).toEqual([]);
  opening = false;
  await pass(12_000);
  expect(did()[0]).toBe(`text ${asked}`);

  // So does one that starts to run ahead, unless it is the one that is tapped.
  appState('background');
  await pass(61_000);
  takes = 5_000;
  appState('active');
  did();
  for (const tapped of ['another', 'the same']) {
    const started = await next('start');
    const close = visit(tapped === 'another' ? [...'abcdef'].find((id) => !hosts.has(id)) : started);
    await pass(300);
    expect(hosts.has(started)).toBe(tapped === 'the same');
    close();
    await pass(30_000);
    did();
  }

  // A slow line: nothing comes ahead over it, only the line is tried again, twice and then once a minute.
  appState('background');
  await pass(61_000);
  takes = 0;
  line = 1_200;
  // What was known of the line is too old then.
  await pass(300_000);
  did();
  tried.length = 0;
  appState('active');
  const tries = [];
  for (let second = 0; second < 400; second += 1) {
    if (second % 3 === 0) publish();
    await pass(1_000);
    for (const _ of tried.splice(0)) tries.push(second);
  }
  expect(did()).toEqual([]);
  expect(hosts.size).toBe(0);
  expect(tries.length).toBeGreaterThanOrEqual(4);
  for (const [index, at] of tries.slice(2).entries()) expect(at - tries[index + 1]).toBeGreaterThanOrEqual(119);
  // The chat of a screen stays all the same, as it costs nothing more.
  const close = visit('a');
  await pass(3_000);
  close();
  expect(did()).toEqual(['start a']);
  expect([...hosts.keys()]).toEqual(['a']);
  // It got faster, and proves it twice. Nobody has to touch anything for that.
  line = 0;
  await pass(135_000);
  expect(tried.splice(0).length).toBe(2);
  expect(hosts.size).toBe(3);

  // While somebody may be waiting for something, nothing is asked for, not even the line is tried.
  const quiet = async (begin, isOver, still = 0) => {
    appState('background');
    await pass(361_000);
    forgotten('one');
    did();
    tried.length = 0;
    const over = begin();
    appState('active');
    await pass(10_000);
    expect([did(), tried.length]).toEqual([[], 0]);
    over?.();
    await pass(still);
    expect(tried.length).toBe(0);
    await pass(isOver - still);
    expect(tried.length).toBe(1);
    expect(did().length).toBeGreaterThan(0);
  };
  // A finger on the screen, again and again.
  await quiet(() => {
    const again = setInterval(notePersonActive, 1_000);
    return () => clearInterval(again);
    // The last touch was up to a second before.
  }, 5_000, 2_900);
  // A Live page that opens.
  await quiet(personStartsWaiting, 5_000);
  // The rest of a chat that just opened, or a message on its way.
  await quiet(() => {
    const end = noteAsked('one');
    return () => end(true);
  }, 5_000);
  // A chat that is tapped while the way is timed.
  await quiet(() => {
    onTrip = () => void (opening = true);
    return () => {
      onTrip = () => undefined;
      opening = false;
    };
  }, 10_000);

  // Rows that took long on a line that was fast: it has to prove itself anew before anything more comes.
  appState('background');
  await pass(61_000);
  forgotten('one');
  did();
  tried.length = 0;
  appState('active');
  await next('start');
  line = 2_000;
  expect(tried.length).toBeLessThanOrEqual(1);
  await pass(20_000);
  const first = did();
  expect(first.length).toBe(1);
  await pass(60_000);
  expect(did()).toEqual([]);

  // Over that line the last rows of the chats beside the open one come when they are asked for, one chat at a time.
  const beside = (sessionId) => keepLastRows({ machine, projectId: 'p', sessionId }) !== null;
  forgotten('one');
  line = 1_000;
  expect([beside('b'), beside('c')]).toEqual([true, false]);
  await pass(1_100);
  // The line rests four times as long as it took.
  expect([did(), beside('c')]).toEqual([['text b'], false]);
  await pass(4_000);
  // Nothing new in the first one.
  expect(beside('b')).toBe(false);
  // Each of these calls it off at once, and it is not taken for asked then.
  const acts = [
    () => notePersonActive(),
    () => void (opening = true),
    () => void setTimeout(personStartsWaiting(), 300),
  ];
  for (const act of acts) {
    expect(beside('c')).toBe(true);
    await pass(300);
    act();
    await pass(1_000);
    opening = false;
    expect(did()).toEqual(['text c', 'stopped']);
    await pass(6_000);
  }
  expect(beside('c')).toBe(true);
  await pass(1_100);
  expect(did()).toEqual(['text c']);
});

test('after a return to the app and on a new connection the line is tried as late as after a new list', async () => {
  const { endConnectionBudget } = await import('../../remote/channelBudget');
  [line, takes] = [0, 0];
  /** After how long the line is tried. What is known of it is too old or of another connection, and rows are wanted. */
  const triedAfter = async (begin) => {
    tried.length = 0;
    begin();
    for (let gone = 100; gone <= 20_000; gone += 100) {
      await pass(100);
      if (tried.length > 0) return gone;
    }
    return null;
  };
  const connectsAnew = () => {
    forgotten('one');
    endConnectionBudget('one');
    connects('one');
    publish();
  };
  appState('background');
  await pass(400_000);
  forgotten('one');
  const back = await triedAfter(() => appState('active'));
  expect(back).toBeGreaterThanOrEqual(4_000);
  expect(back).toBeLessThan(5_000);

  // The same list as before: 4 s after the connection.
  await pass(400_000);
  const same = await triedAfter(connectsAnew);
  expect(same).toBeGreaterThanOrEqual(4_000);
  expect(same).toBeLessThan(5_000);

  // On a slow line the list comes later than the connection: 4 s after the list.
  await pass(400_000);
  const late = await triedAfter(() => {
    connectsAnew();
    setTimeout(() => {
      loadedAt += 1;
      publish();
    }, 3_500);
  });
  expect(late).toBeGreaterThanOrEqual(7_500);
  expect(late).toBeLessThan(8_500);

  // Another computer's connection changes nothing here.
  await pass(400_000);
  const other = await triedAfter(() => {
    connectsAnew();
    setTimeout(() => connects('two'), 3_500);
  });
  expect(other).toBeLessThan(5_000);
});

test('a touch or a message stops the work on rows at once, and what was loaded is not loaded again', async () => {
  [line, takes] = [0, 1_000];
  /** A chat's rows are there and being worked out when `act` happens; how often they were loaded until they were kept. */
  const loaded = async (act, { meanwhile, held = 0 } = {}) => {
    appState('background');
    await pass(400_000);
    forgotten('one');
    did();
    loads = [];
    appState('active');
    const id = await next('text');
    await pass(300);
    const over = act(id);
    await pass(800);
    expect(did()).toEqual(['stopped']);
    meanwhile?.(id);
    // Not before the person is quiet again, and nothing else comes ahead either.
    await pass(Math.max(held, 2_000));
    expect(did()).toEqual([]);
    over?.();
    expect(await next('text')).toBe(id);
    await pass(1_100);
    expect(did()).not.toContain('stopped');
    const times = loads.filter((other) => other === id).length;
    loads = null;
    return times;
  };
  expect(await loaded(notePersonActive)).toBe(1);
  // A message that is long on its way, without another touch.
  const sends = () => {
    let sent;
    const way = new Promise((resolve) => void (sent = resolve));
    const end = noteAsked('one');
    void whileWriting('one', 'sendSessionChatMessage', {}, () => way);
    return () => (end(true), sent());
  };
  expect(await loaded(sends, { held: 8_000 })).toBe(1);
  // A chat that opens.
  const opens = () => {
    opening = true;
    return () => void (opening = false);
  };
  expect(await loaded(opens, { held: 8_000 })).toBe(1);

  // Something new in it meanwhile: it is asked for anew. So it is when its computer is another one now.
  const writes = (id) => {
    list[id] = { ...list[id], lastActiveAt: '90' };
    publish();
  };
  expect(await loaded(notePersonActive, { meanwhile: writes })).toBe(2);
  expect(await loaded(notePersonActive, { meanwhile: () => notePairingChanged('one') })).toBe(2);
  // Its Ghostex cuts long tool outputs from now on.
  expect(await loaded(notePersonActive, { meanwhile: () => void (cutToolOutputs = false) })).toBe(2);

  // Opened or forgotten while its rows are worked out: what was loaded is gone, and doesn't come back with the touch.
  // (A chat that sleeps, as another one would run from then on.)
  const opened = (id) => {
    list[id] = { ...list[id], isSleeping: true };
    publish();
    seen(real.host.rustChatKey({ machine, projectId: 'p', sessionId: id }));
  };
  expect(await loaded(opened)).toBe(2);
  const forgets = () => {
    forgotten('one');
    notePersonActive();
  };
  expect(await loaded(forgets)).toBe(2);
});
