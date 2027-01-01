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
  lookups: { ...(await import('../../screens/terminal-screen/session-lookups')) },
};
const log = [];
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
/** How long its rows are on their way. */
let line = 0;
/** Health questions so far: the first of two has to open a connection, which takes much longer. */
let trips = 0;
/** What happens at the next one. */
let onTrip = () => undefined;
let grown;
let appState;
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
const app = {
  currentState: 'active',
  addEventListener: (_name, listener) => {
    appState = (state) => {
      app.currentState = state;
      listener(state);
    };
    return { remove() {} };
  },
};
mock.module('react-native', () => ({
  ...reactNative,
  AppState: app,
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
  keepChatText: async (target, { answered, stopped }) => {
    log.push(`text ${target.sessionId}`);
    if (line > 0) await new Promise((resolve) => setTimeout(resolve, line));
    answered(12_000);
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
mock.module('./machine-link', () => ({ ...real.link, chatMachineLink: () => ({ current: () => 'socket' }) }));
mock.module('../../machines/connectionHealth', () => ({ ...real.health, roundTrip: async () => (onTrip(), (trips += 1) % 2 === 1 ? 5_000 : 0) }));
mock.module('./wasm-core/bridge', () => ({
  ...real.bridge,
  wasmCoreBridge: { currentPage: () => 1, onGrown: (listener) => void (grown = listener) },
}));
mock.module('../../screens/terminal-screen/session-lookups', () => ({ ...real.lookups, sessionOpensInChatView: () => true }));
const { initChatReadAhead, likelyChats, onLikelyChats } = await import('./readAhead');
const { useInventoryStore } = await import('../../inventory/store');
const { useMachinesStore } = await import('../../machines/store');

const machine = { id: 'one', name: 'One' };
const list = {};
const publish = () => {
  const sessions = Object.entries(list).map(([sessionId, more]) => ({ projectId: 'p', sessionId, isSleeping: false, isLive: true, activity: 'idle', status: 'idle', lastActiveAt: '1', ...more }));
  useInventoryStore.setState({ inventoriesByMachineId: { one: { fromCache: false, summary: { sessions } } } });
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
  mock.module('../../screens/terminal-screen/session-lookups', () => real.lookups);
  mock.module('react-native', () => reactNative);
});

test('a day with chats that run ahead', async () => {
  let told = 0;
  const stopTelling = onLikelyChats(() => (told += 1));
  const likely = () => likelyChats(2).map(({ sessionId }) => sessionId);
  useMachinesStore.setState({ machines: [machine] });
  for (const [index, id] of ['a', 'b', 'c', 'd', 'e'].entries()) list[id] = { lastActiveAt: String(9 - index) };
  initChatReadAhead();
  await pass(100);
  publish();
  await pass(2_400);
  // Not while the app still draws its first screens.
  expect(did()).toEqual([]);
  await pass(3_000);
  // The rows of one try the line. Then the likeliest one starts, the rows of the others come at once after it, then two more.
  expect(did()).toEqual(['text b', 'start a', 'text c', 'text d', 'text e', 'start b']);
  await pass(6_000);
  expect(did()).toEqual(['start c']);
  // What the list prepares (`preparedChats.ts`): the likeliest whose rows are kept, which a's are not yet.
  expect(likely()).toEqual(['b', 'c']);
  expect(told).toBeGreaterThan(0);
  await pass(120_000);
  expect(did()).toEqual([]);

  // A short visit: the chat stays, and the one furthest back makes room at once.
  const leave = visit('e');
  await pass(400);
  leave();
  await pass(20_000);
  expect(did()).toEqual(['start e', 'end c']);
  expect([...hosts.keys()].sort()).toEqual(['a', 'b', 'e']);
  // The one opened last comes first now, and one whose agent sleeps can be drawn from its rows too.
  list.b.isSleeping = true;
  publish();
  expect(likely()).toEqual(['e', 'b']);
  list.b.isSleeping = false;
  publish();
  stopTelling();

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

  // A slow line: after two tries one chat's rows a minute, and no whole chat, also when no rows are due.
  appState('background');
  await pass(61_000);
  takes = 0;
  line = 1_200;
  // What was known of the line is too old then.
  await pass(300_000);
  did();
  appState('active');
  const pieces = [];
  for (let second = 0; second < 180; second += 1) {
    if (second % 3 === 0) publish();
    await pass(1_000);
    for (const entry of did()) pieces.push([second, entry.split(' ')[0]]);
  }
  // Two tries, then one a minute.
  expect(pieces.map(([, what]) => what)).toEqual(['text', 'text', 'text', 'text']);
  for (const [index, [at]] of pieces.slice(2).entries()) expect(at - pieces[index + 1][0]).toBeGreaterThanOrEqual(60);
  // It got faster.
  line = 0;
  await pass(70_000);
  expect(hosts.size).toBe(3);

  // A tap while the way is timed: the rows aren't even asked for.
  appState('background');
  await pass(361_000);
  forgotten('one');
  did();
  onTrip = () => void (opening = true);
  appState('active');
  await pass(10_000);
  expect(did()).toEqual([]);
  onTrip = () => undefined;
  opening = false;
  await pass(10_000);
  expect(did()[0]).toStartWith('text');
});
