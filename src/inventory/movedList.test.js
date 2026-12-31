// The phone moves to a new connection while a list is on its way over the one before.
import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';
import { currentSlot, setCurrentSlot } from '../../modules/ghostex-native/src/connectionSlots';

const real = { native: { ...(await import('../../modules/ghostex-native/src')) } };
mock.module('react-native', () => ({
  ...reactNative,
  AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
  // No known system: the client's greeting for statistics is left out.
  Platform: { ...reactNative.Platform, OS: 'web' },
}));
mock.module('../../modules/ghostex-native/src', () => ({ GhostexNative: { addListener: () => ({ remove() {} }), exec: async () => ({ exitCode: 0, stdout: 'x', stderr: '' }), linkStats: async () => ({ silentMs: 0 }), isConnected: async () => true } }));
real.connection = { ...(await import('../remote/connection')) };
real.commands = { ...(await import('../remote/commands')) };
real.link = { ...(await import('../chat/rust/machine-link')) };
const { noteLinkAnswer } = await import('../remote/linkActivity');
const { connectionGeneration, endConnectionBudget } = await import('../remote/channelBudget');
const { letOldFinish } = await import('../remote/oldConnection');

/** The list commands asked, each to be answered by the test. */
let asks = [];
/** What the computer's gxserver offers. */
let capabilities = [];
/** What the app build can do (`netFeatures`). */
let features = [];
real.features = { ...(await import('../remote/netFeatures')) };
/** How often the app looked whether the computer's server is there. */
let searches = 0;
real.serverReturn = { ...(await import('../remote/serverReturn')) };
real.endpoint = { ...(await import('../chat/rust/serverEndpoint')) };
mock.module('../remote/serverReturn', () => ({ ...real.serverReturn, askForServer: () => (searches += 1) }));
mock.module('../chat/rust/serverEndpoint', () => ({ ...real.endpoint, knownGxserverPort: () => 58744 }));
mock.module('../remote/netFeatures', () => ({ ...real.features, hasNetFeature: (feature) => features.includes(feature) }));
mock.module('../remote/connection', () => ({
  ...real.connection,
  ensureConnected: async () => undefined,
  replacedByPhoneSince: () => false,
}));
mock.module('../remote/commands', () => ({
  ...real.commands,
  execRemoteCommand: (id) => {
    const ask = Promise.withResolvers();
    asks.push(ask);
    return noteLinkAnswer(id, ask.promise);
  },
}));
const portOf = (slot) => 1000 + Number(/#(\d)$/.exec(slot)?.[1] ?? 1);
mock.module('../chat/rust/machine-link', () => ({
  ...real.link,
  chatMachineLink: ({ id }) => ({
    capabilities: () => capabilities,
    route: async () => 'socket',
    gxserverLink: async () => ({ localPort: portOf(currentSlot(id)), authToken: 't', capabilities }),
    rpc: async () => ({ result: null, error: null }),
    request: async () => ({ kind: 'fallBack' }),
    forgetEndpoint() {},
    serverAnswers() {},
  }),
}));
afterAll(() => {
  mock.module('react-native', () => reactNative);
  mock.module('../../modules/ghostex-native/src', () => real.native);
  mock.module('../remote/connection', () => real.connection);
  mock.module('../remote/commands', () => real.commands);
  mock.module('../chat/rust/machine-link', () => real.link);
  mock.module('../remote/netFeatures', () => real.features);
  mock.module('../remote/serverReturn', () => real.serverReturn);
  mock.module('../chat/rust/serverEndpoint', () => real.endpoint);
});
const { useInventoryStore } = await import('./store');
const { useMachinesStore } = await import('../machines/store');
const { notePairingChanged } = await import('../machines/pairingEpoch');
const { closePushedLists, pushedSummaryFresh } = await import('./summaryStream');

const original = globalThis.WebSocket;
const machinesBefore = useMachinesStore.getState().machines;
let sockets = [];
beforeEach(() => {
  asks = [];
  sockets = [];
  capabilities = [];
  features = [];
  searches = 0;
  globalThis.WebSocket = class {
    constructor(url) {
      this.url = new URL(url);
      this.port = Number(this.url.port);
      sockets.push(this);
    }
    send() {}
    close() {
      this.closed = true;
    }
  };
});
afterEach(() => {
  closePushedLists();
  globalThis.WebSocket = original;
  useMachinesStore.setState({ machines: machinesBefore });
});

const pause = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(there) {
  for (let turn = 0; turn < 200 && !there(); turn += 1) await pause(5);
  expect(there()).toBeTruthy();
}
let nth = 0;
function computer() {
  nth += 1;
  const machine = { id: `moved-list-${nth}`, name: 'pc', host: 'pc', port: 22, username: 'me', enabled: true };
  useMachinesStore.setState({ machines: [...machinesBefore, machine] });
  return machine;
}
const store = () => useInventoryStore.getState();
const shown = ({ id }) => store().inventoriesByMachineId[id];
const list = (branch) => ({
  capabilities: { globalQuickActions: true },
  globalQuickActions: [],
  projects: [],
  sessions: [],
  builtInFeatures: [branch],
});
const answer = (value) => ({ exitCode: 0, stdout: JSON.stringify(value), stderr: '' });
const refused = () => Object.assign(new Error('The computer is busy.'), { code: 'E_BUSY' });

/** What `putInUse` and the reconnect do when a new connection takes over. Returns what became of the old one. */
function change({ id }, slot = 2) {
  const from = currentSlot(id);
  const old = { closed: false };
  endConnectionBudget(id);
  setCurrentSlot(id, `${id}#${slot}`);
  const told = letOldFinish(id, from, () => (old.closed = true), () => (old.answered = true));
  store().dropGlobalQuickActions(id, { keepInFlight: true });
  told();
  return old;
}

test('the list over the old connection wins: shown without Global Actions, which the next read brings back', async () => {
  const machine = computer();
  const read = store().refreshMachine(machine);
  await until(() => asks.length === 1);
  const old = change(machine);
  await until(() => asks.length === 2);
  // Whoever asks now joins the read under way.
  void store().refreshMachine(machine);
  asks[0].resolve(answer(list('one')));
  await read;
  expect(shown(machine).summary.builtInFeatures).toEqual(['one']);
  expect(shown(machine).summary.globalQuickActionsSupported).toBe(false);
  expect(store().loadedOnCurrentConnection(machine.id)).toBe(false);
  expect([old.closed, old.answered]).toEqual([true, true]);
  const next = store().refreshMachine(machine);
  await until(() => asks.length === 3);
  asks[2].resolve(answer(list('one')));
  await next;
  expect(shown(machine).summary.globalQuickActionsSupported).toBe(true);
  expect(store().loadedOnCurrentConnection(machine.id)).toBe(true);
});

test('the read over the old connection fails first, and the new list still comes, with nothing shown as failed', async () => {
  const machine = computer();
  const read = store().refreshMachine(machine);
  await until(() => asks.length === 1);
  const before = connectionGeneration(machine.id);
  change(machine);
  await until(() => asks.length === 2);
  asks[0].reject(refused());
  await pause(20);
  expect(shown(machine).lastError).toBeNull();
  asks[1].resolve(answer(list('two')));
  await read;
  expect(shown(machine).summary.builtInFeatures).toEqual(['two']);
  expect(shown(machine).summary.globalQuickActionsSupported).toBe(true);
  expect(connectionGeneration(machine.id)).not.toBe(before);
  expect(store().loadedOnCurrentConnection(machine.id)).toBe(true);
});

test('both reads fail: the error shows once, after the second', async () => {
  const machine = computer();
  const errors = [];
  const stop = useInventoryStore.subscribe((state, previous) => {
    const [now, then] = [state, previous].map(({ inventoriesByMachineId }) => inventoriesByMachineId[machine.id]?.lastError ?? null);
    if (now !== then) errors.push(now);
  });
  const read = store().refreshMachine(machine);
  await until(() => asks.length === 1);
  change(machine);
  await until(() => asks.length === 2);
  asks[0].reject(refused());
  await pause(20);
  expect(errors).toEqual([]);
  asks[1].resolve({ exitCode: 1, stdout: '', stderr: 'ghostex: command not found' });
  await read;
  stop();
  expect(errors.length).toBe(1);
});

test('a computer paired again in between keeps neither list', async () => {
  const machine = computer();
  const read = store().refreshMachine(machine);
  await until(() => asks.length === 1);
  change(machine);
  await until(() => asks.length === 2);
  notePairingChanged(machine.id);
  asks[0].resolve(answer(list('old')));
  asks[1].resolve(answer(list('new')));
  await read;
  expect(shown(machine)?.summary ?? null).toBeNull();
});

test('Retry by the person forgets the read under way', async () => {
  const machine = computer();
  void store().refreshMachine(machine);
  await until(() => asks.length === 1);
  change(machine);
  await until(() => asks.length === 2);
  store().dropGlobalQuickActions(machine.id);
  // Still the same read: the old connection runs.
  void store().refreshMachine(machine);
  await pause(20);
  expect(asks.length).toBe(2);
  asks[0].resolve(answer(list('one')));
  await until(() => shown(machine)?.summary);
  void store().refreshMachine(machine);
  await until(() => asks.length === 3);
  store().dropGlobalQuickActions(machine.id);
  void store().refreshMachine(machine);
  await until(() => asks.length === 4);
});

const pushed = (seq, name, version) => ({
  data: JSON.stringify({ type: 'sessionsListSummary', seq, summary: list(name), position: { epoch: 'e', version } }),
});

test('a pushed list nearly here over the old connection is shown, and the next stream goes on from it', async () => {
  capabilities = ['sessionsListStream', 'sessionsListResume'];
  const machine = computer();
  const read = store().refreshMachine(machine);
  await until(() => sockets.length === 1);
  sockets[0].onopen();
  const old = change(machine);
  await until(() => sockets.length === 2);
  expect(sockets.map(({ port }) => port)).toEqual([1001, 1002]);
  expect(old.closed).toBe(false);
  sockets[0].onmessage(pushed(1, 'pushed', 7));
  await read;
  expect(shown(machine).summary.builtInFeatures).toEqual(['pushed']);
  expect(shown(machine).summary.globalQuickActionsSupported).toBe(false);
  await until(() => sockets.length === 3);
  expect(sockets[2].port).toBe(1002);
  expect(sockets[2].url.searchParams.get('listPosition')).toBe('e.7');
  expect([sockets[0].closed, sockets[1].closed, old.closed]).toEqual([true, true, true]);
});

test('over a dead old connection the next stream brings the pushed list', async () => {
  capabilities = ['sessionsListStream', 'sessionsListResume'];
  const machine = computer();
  const read = store().refreshMachine(machine);
  await until(() => sockets.length === 1);
  sockets[0].onopen();
  const old = change(machine);
  await until(() => sockets.length === 2);
  sockets[1].onopen();
  sockets[1].onmessage(pushed(1, 'new', 1));
  await read;
  expect(shown(machine).summary.builtInFeatures).toEqual(['new']);
  expect(shown(machine).summary.globalQuickActionsSupported).toBe(true);
  expect([sockets[0].closed, sockets[1].closed, old.closed]).toEqual([true, undefined, true]);
});

/** A list that is shown, and then a change of the connection it came over. */
async function shownThenMoved({ sees = true } = {}) {
  capabilities = ['sessionsListStream', 'sessionsListResume'];
  features = sees ? ['linkPing'] : [];
  const machine = computer();
  // A change that the computer sends by itself is shown only while the lists are being kept up to date.
  useInventoryStore.setState({ polling: true });
  const read = store().refreshMachine(machine);
  await until(() => sockets.length === 1);
  sockets[0].onopen();
  sockets[0].onmessage(pushed(1, 'before', 7));
  await read;
  const old = change(machine);
  await until(() => sockets.length === 2);
  expect(sockets.map(({ port }) => port)).toEqual([1001, 1002]);
  expect(sockets[1].url.searchParams.get('listPosition')).toBe('e.7');
  return { machine, old };
}
afterEach(() => useInventoryStore.setState({ polling: false }));
const branch = (machine) => shown(machine).summary.builtInFeatures[0];

test('what is new comes over the old connection first: shown at once, and the next stream goes on from there', async () => {
  const { machine, old } = await shownThenMoved();
  expect([sockets[0].closed, old.closed]).toEqual([undefined, false]);
  sockets[0].onmessage(pushed(2, 'over the old one', 8));
  await until(() => branch(machine) === 'over the old one');
  await until(() => sockets.length === 3);
  expect(sockets[2].url.searchParams.get('listPosition')).toBe('e.8');
  expect([sockets[0].closed, sockets[1].closed, old.closed]).toEqual([true, true, true]);
  sockets[2].onopen();
  sockets[2].onmessage(pushed(1, 'over the new one', 9));
  await until(() => branch(machine) === 'over the new one');
});

test('what is new comes over the new connection first: the old one is not kept any longer', async () => {
  const { machine, old } = await shownThenMoved();
  sockets[1].onopen();
  sockets[1].onmessage(pushed(1, 'over the new one', 8));
  await until(() => branch(machine) === 'over the new one');
  expect([sockets[0].closed, sockets[1].closed, old.closed]).toEqual([true, undefined, true]);
  sockets[0].onmessage(pushed(2, 'too late', 7));
  await pause(20);
  expect([branch(machine), sockets.length]).toEqual(['over the new one', 2]);
});

test('a sign of life over the old connection is no news: the new one is still waited for', async () => {
  const { machine, old } = await shownThenMoved();
  sockets[0].onmessage({ data: JSON.stringify({ type: 'sessionsListAlive', seq: 1 }) });
  await pause(20);
  expect([sockets.length, sockets[0].closed, old.closed]).toEqual([2, undefined, false]);
  sockets[1].onopen();
  sockets[1].onmessage(pushed(1, 'over the new one', 8));
  await until(() => branch(machine) === 'over the new one');
  expect(old.closed).toBe(true);
});

test('a list asked for after something the person did never comes from the old connection as it was', async () => {
  capabilities = ['sessionsListStream', 'sessionsListResume'];
  features = ['linkPing'];
  const machine = computer();
  const read = store().refreshMachine(machine);
  await until(() => sockets.length === 1);
  sockets[0].onopen();
  sockets[0].onmessage(pushed(1, 'before', 7));
  await read;
  const fresh = pushedSummaryFresh(machine);
  change(machine);
  // At once, and not only when it has waited long enough: the caller asks over the new connection then.
  expect(await Promise.race([fresh, pause(200).then(() => 'still waiting')])).toBe(null);
});

test('the old connection ends by itself: the next stream is not opened a second time', async () => {
  await shownThenMoved();
  sockets[0].onclose();
  await pause(20);
  expect([sockets.length, sockets[1].closed, searches]).toEqual([2, undefined, 0]);
});

test('an app build that cannot see the bytes ends the old connection at once', async () => {
  const { old } = await shownThenMoved({ sees: false });
  expect([sockets[0].closed, old.closed]).toEqual([true, true]);
});
