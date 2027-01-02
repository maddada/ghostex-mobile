// Which chats count as read, when their computers are told, and when a dot comes back: the real lists, marks and sending over
// made-up computers.
import { afterAll, beforeEach, expect, mock, test } from 'bun:test';

// First, as in the app: the terminal store and the links load each other.
require('../app/deepLinks');
const AsyncStorage = require('@react-native-async-storage/async-storage').default;
const realStorage = { ...AsyncStorage };
/** What the phone keeps over a restart. */
const files = new Map();
Object.assign(AsyncStorage, {
  getItem: async (key) => files.get(key) ?? null,
  setItem: async (key, value) => void files.set(key, value),
  removeItem: async (key) => void files.delete(key),
});
const real = {
  cli: { ...require('../components/sessions/cli') },
  clock: { ...require('../app/foregroundClock') },
};
/** What the phone asked its computers, and whether they can be reached. */
let asked = [];
let reachable = true;
let front = true;
mock.module('../app/foregroundClock', () => ({ ...real.clock, isInFront: () => front }));
mock.module('../components/sessions/cli', () => ({
  ...real.cli,
  runGhostexCli: async ({ id }, command) => {
    asked.push(`${id} ${command}`);
    if (!reachable) throw new Error('offline');
    return { json: null, stdout: '' };
  },
}));
const { useMachinesStore } = require('../machines/store');
const { emptyMachineInventory, useInventoryStore } = require('../inventory/store');
const { parseMobileSummary } = require('../contract/mobileSummary');
const marks = require('../inventory/readMarks');
const { acknowledgeSessionAttention, initReadMarks, setSessionOnScreen } = require('./attention');

const realDateNow = Date.now;
let now = realDateNow();
Date.now = () => now;
const before = {
  machines: useMachinesStore.getState(),
  inventory: useInventoryStore.getState(),
};
afterAll(() => {
  Date.now = realDateNow;
  Object.assign(AsyncStorage, realStorage);
  setSessionOnScreen(null);
  marks.dropReadMarks(marks.readMarks());
  mock.module('../components/sessions/cli', () => real.cli);
  mock.module('../app/foregroundClock', () => real.clock);
  useMachinesStore.setState(before.machines);
  useInventoryStore.setState(before.inventory);
});
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

const finished = (sessionId, event = 'first', more = {}) => ({
  sessionId,
  provider: 'zmx',
  projectId: 'chats',
  title: sessionId,
  agent: 'claude',
  activity: 'attention',
  status: 'running',
  isLive: true,
  isSleeping: false,
  attention: { eventId: event, enteredAt: '2027-01-01T14:43:42.625Z', kind: 'finished', acknowledged: false },
  ...more,
});
/** As the user's chat was: a Native chat that finished, then fell asleep. */
const ASLEEP = { status: 'sleep', isLive: false, isSleeping: true, nonCliMode: true };
const idle = (sessionId) => finished(sessionId, '', { activity: 'idle', attention: undefined });
/** A computer's list arrives. */
const list = (machineId, sessions, more = {}) => {
  now += 1;
  const summary = parseMobileSummary(JSON.stringify({ sessions, projects: [] }));
  const inventory = { ...emptyMachineInventory(), serverSummary: summary, summary, hasLoaded: true, loadedAt: now, ...more };
  useInventoryStore.setState((state) => ({
    inventoriesByMachineId: {
      ...state.inventoriesByMachineId,
      [machineId]: { ...inventory, summary: marks.withReadMarks(machineId, summary) },
    },
  }));
};
const shows = (machineId, sessionId) =>
  useInventoryStore.getState().inventoriesByMachineId[machineId].summary.sessions.find((entry) => entry.sessionId === sessionId)
    .activity;
const told = () => asked.map((line) => line.replace(/^(\S+) .*--session-id '?([^' ]+)'?.*$/, '$1 $2'));

beforeEach(async () => {
  setSessionOnScreen(null);
  marks.dropReadMarks(marks.readMarks());
  front = true;
  reachable = true;
  useMachinesStore.setState({
    hydrated: true,
    machines: ['here', 'mac'].map((id) => ({ id, host: id, username: 'someone', port: 22 })),
  });
  useInventoryStore.setState({ inventoriesByMachineId: {}, refreshMachine: async () => undefined });
  initReadMarks();
  await settled();
  asked = [];
});

for (const [what, state] of [
  ['awake', {}],
  ['asleep', ASLEEP],
  ['asleep in its terminal', { ...ASLEEP, nonCliMode: false }],
]) {
  test(`opening a finished chat that is ${what} takes its dot away at once and tells its own computer`, async () => {
    list('here', [idle('other')]);
    list('mac', [finished('chat', 'first', state)]);
    acknowledgeSessionAttention('mac', 'chat');
    expect(shows('mac', 'chat')).toBe('idle');
    await settled();
    expect(told()).toEqual(['mac chat']);
  });
}

test('a chat that came on screen without a tap in the list (a notification, a link, a swipe) is read', async () => {
  list('mac', [finished('chat', 'first', ASLEEP), finished('beside')]);
  setSessionOnScreen({ machineId: 'mac', sessionId: 'chat' });
  await settled();
  expect(shows('mac', 'chat')).toBe('idle');
  expect(shows('mac', 'beside')).toBe('attention');
  expect(told()).toEqual(['mac chat']);
});

test('tapping a chat and then seeing it tells the computer once', async () => {
  list('mac', [finished('chat')]);
  acknowledgeSessionAttention('mac', 'chat');
  setSessionOnScreen({ machineId: 'mac', sessionId: 'chat' });
  await settled();
  expect(told()).toEqual(['mac chat']);
});

test('a chat opened before its computer answered is read once the list says it finished', async () => {
  setSessionOnScreen({ machineId: 'mac', sessionId: 'chat' });
  await settled();
  expect(told()).toEqual([]);
  list('mac', [finished('chat')]);
  await settled();
  expect(shows('mac', 'chat')).toBe('idle');
  expect(told()).toEqual(['mac chat']);
});

test('an older list does not bring the dot back, and a later finish does', async () => {
  list('mac', [finished('chat')]);
  acknowledgeSessionAttention('mac', 'chat');
  await settled();
  list('mac', [finished('chat')]);
  expect(shows('mac', 'chat')).toBe('idle');
  list('mac', [idle('chat')]);
  expect(marks.readMarks()).toEqual([]);
  list('mac', [finished('chat', 'second')]);
  await settled();
  expect(shows('mac', 'chat')).toBe('attention');
  expect(told()).toEqual(['mac chat']);
});

test('a chat that finishes in front of the user gets no dot, and one behind another screen or a locked phone does', async () => {
  list('mac', [idle('chat')]);
  setSessionOnScreen({ machineId: 'mac', sessionId: 'chat' });
  list('mac', [finished('chat')]);
  expect(shows('mac', 'chat')).toBe('idle');
  front = false;
  list('mac', [finished('chat', 'second')]);
  expect(shows('mac', 'chat')).toBe('attention');
  front = true;
  setSessionOnScreen(null);
  list('mac', [finished('chat', 'third')]);
  expect(shows('mac', 'chat')).toBe('attention');
});

test('a question that comes up in front of the user is not taken for read', () => {
  list('mac', [idle('chat')]);
  setSessionOnScreen({ machineId: 'mac', sessionId: 'chat' });
  list('mac', [finished('chat', 'asks', { awaitingApproval: true })]);
  expect(shows('mac', 'chat')).toBe('attention');
});

for (const [source, state] of [
  ['saved list', { fromCache: true, hasLoaded: false, loadedAt: null }],
  ['disconnected computer', { lastError: 'Offline' }],
]) {
  test(`opening a chat from a ${source} waits for the current turn before sending read`, async () => {
    list('mac', [finished('chat', 'first', ASLEEP)], state);
    setSessionOnScreen({ machineId: 'mac', sessionId: 'chat' });
    expect(shows('mac', 'chat')).toBe('idle');
    setSessionOnScreen(null);
    await settled();
    expect(told()).toEqual([]);
    list('mac', [finished('chat', 'second')]);
    expect(shows('mac', 'chat')).toBe('attention');
    expect(told()).toEqual([]);
  });
}

test('read while offline is kept over a restart and sent when the computer is back', async () => {
  reachable = false;
  list('mac', [finished('chat', 'first', ASLEEP)], { fromCache: true, hasLoaded: false, loadedAt: null });
  acknowledgeSessionAttention('mac', 'chat');
  await settled();
  const kept = await AsyncStorage.getItem(marks.READ_MARKS_STORAGE_KEY);
  // The restart: nothing in memory, the same file.
  marks.dropReadMarks(marks.readMarks());
  await AsyncStorage.setItem(marks.READ_MARKS_STORAGE_KEY, kept);
  await marks.loadReadMarks();
  asked = [];
  reachable = true;
  list('mac', [finished('chat', 'first', ASLEEP)]);
  expect(shows('mac', 'chat')).toBe('idle');
  await settled();
  expect(told()).toEqual(['mac chat']);
  list('mac', [idle('chat')]);
  expect(marks.readMarks()).toEqual([]);
});

test('what finished again while the phone was offline keeps its dot', async () => {
  reachable = false;
  list('mac', [finished('chat')]);
  acknowledgeSessionAttention('mac', 'chat');
  await settled();
  asked = [];
  reachable = true;
  list('mac', [finished('chat', 'second')]);
  await settled();
  expect(shows('mac', 'chat')).toBe('attention');
  expect(told()).toEqual([]);
});

test('a computer that refuses is asked again, ever more rarely', async () => {
  reachable = false;
  list('mac', [finished('chat')]);
  acknowledgeSessionAttention('mac', 'chat');
  const times = [];
  for (let second = 0; second < 120; second += 5) {
    now += 5_000;
    const count = asked.length;
    list('mac', [finished('chat')]);
    if (asked.length > count) times.push(second + 5);
  }
  await settled();
  expect(times).toEqual([15, 45, 105]);
});
