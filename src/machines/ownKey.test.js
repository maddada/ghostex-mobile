// Run with bun test src/machines/ownKey.test.js. A computer reached for the first time through Easy Connect takes this phone's
// own key for it: the connection there is goes on until the computer restarts its helper. The real registering, reconnecting
// and dialling code over a made-up bridge and computer, which keep the times measured on the user's phone and computer.
import { afterAll, beforeEach, expect, jest, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';
import { currentSlot, withConnectionSlots } from '../../modules/ghostex-native/src/connectionSlots';

const features = ['dialReport', 'cancelDial', 'sideDial', 'tunnelRace', 'openForward', 'linkPing', 'tunnelRepair', 'networkKind'];
const SHARED = 'nodekey:shared';
const failure = (code) => Object.assign(new Error(code), { code });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The keys the computer's helper lets in, and the connections the phone's side takes for living. */
let accepted = new Set();
const links = new Map();
const keyOf = new Map();
const listeners = new Set();
/** What happened, each with its time. */
let story = [];
const note = (what) => story.push({ what, at: Date.now() });
const when = (what) => story.filter((one) => one.what === what).map(({ at }) => at);
const keyFor = (id) => keyOf.get(id) ?? SHARED;
/** Every change of the key ends the tunnels made with the other one. */
let tunnels = 0;

const native = {
  netFeatures: () => features,
  addListener: (name, listener) => {
    if (name === 'onConnectionState') listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  },
  isConnected: async (id) => links.has(id),
  isTailscaleConnected: async () => false,
  tailcatMachineClientKey: async (id) => `nodekey:${id}`,
  useTailcatMachineClientKey: async (id, own) => {
    const key = own ? `nodekey:${id}` : SHARED;
    if (keyFor(id) === key) return;
    keyOf.set(id, key);
    tunnels += 1;
    if (!links.delete(id)) return;
    note('dropped');
    for (const listener of [...listeners]) listener({ machineId: id, state: 'disconnected', errorCode: 'E_NOT_CONNECTED' });
  },
  // The bridge asks half a second after it began, then every second, and the sign-in takes 0.65 s.
  connect: async (id, { dialFor }) => {
    note('dial');
    const machine = dialFor ?? id;
    const tunnel = tunnels;
    await sleep(500);
    for (let asked = 0; !accepted.has(keyFor(machine)); asked += 1) {
      if (tunnel !== tunnels) throw failure('E_CANCELLED');
      if (asked === 20) throw failure('E_TIMEOUT');
      await sleep(1_000);
    }
    await sleep(650);
    if (tunnel !== tunnels) throw failure('E_NOT_CONNECTED');
    links.set(id, { silent: false });
    note('connected');
    if (dialFor === undefined) for (const listener of [...listeners]) listener({ machineId: id, state: 'connected' });
  },
  switchConnection: async (dial, id) => {
    links.set(id, links.get(dial));
    links.delete(dial);
    for (const listener of [...listeners]) listener({ machineId: id, state: 'connected' });
  },
  disconnect: async (id) => void (links.delete(id) && note('dropped')),
  startPortForward: async () => ({ localPort: 41_000 }),
  listPortForwards: async () => [],
  stopPortForward: async () => undefined,
  startTailcatForward: async () => ({ localPort: 1 }),
  stopTailcatForward: async () => undefined,
  dialReport: async () => ({ steps: [], totalMs: 1, tunnelAddress: 0 }),
  pingConnection: async (id, timeoutMs) => {
    if (links.get(id)?.silent === false) return sleep(50);
    await sleep(timeoutMs);
    throw failure('E_TIMEOUT');
  },
  exec: async () => ({ exitCode: 0, stdout: '__GHOSTEX_CONNECTED__', stderr: '' }),
};

/** The computer answers, and a second later starts its helper again: what ran through it is cut off without a word. */
let changed = true;
const rpc = async (_endpoint, { clientKey }) => {
  await sleep(50);
  note('answered');
  if (changed) {
    setTimeout(() => {
      note('restarted');
      for (const link of links.values()) link.silent = true;
      accepted = new Set();
      setTimeout(() => (accepted = new Set([SHARED, clientKey])), 350);
    }, 1_100);
  }
  return { error: null, result: { clientKey, changed } };
};

const real = {
  native: { ...(await import('../../modules/ghostex-native/src')) },
  link: { ...(await import('../chat/rust/machine-link')) },
  credentials: { ...(await import('./credentials')) },
  dial: { ...(await import('./easyConnectDial')) },
  features: { ...(await import('../remote/netFeatures')) },
};
const appState = {
  currentState: 'active',
  listeners: new Set(),
  addEventListener: (_name, listener) => {
    appState.listeners.add(listener);
    return { remove: () => void appState.listeners.delete(listener) };
  },
};
const appGoes = (next) => {
  appState.currentState = next;
  for (const listener of [...appState.listeners]) listener(next);
};
let handshake = () => undefined;
mock.module('react-native', () => ({ ...reactNative, AppState: appState }));
mock.module('../../modules/ghostex-native/src', () => ({ ...real.native, GhostexNative: withConnectionSlots(native) }));
mock.module('../remote/netFeatures', () => ({ ...real.features, hasNetFeature: (feature) => features.includes(feature) }));
mock.module('../chat/rust/machine-link', () => ({
  ...real.link,
  chatMachineLink: () => ({ rpc, route: async () => undefined }),
  onChatLinkHandshake: (listener) => {
    handshake = listener;
    return () => undefined;
  },
}));
mock.module('./credentials', () => ({
  ...real.credentials,
  resolveSshConfig: async () => ({ host: 'pc', port: 22, username: 'me', privateKey: 'k', tailcatToken: 'tc1' }),
  getTailcatToken: async () => 'tc1',
}));
mock.module('./easyConnectDial', () => ({
  ...real.dial,
  refreshEasyConnectAddressesSoon: () => undefined,
  easyConnectDialCandidates: async () => [{ address: 'tc1', relay: 'one', kind: 'ghostex' }],
}));

const { ensureConnected } = await import('../remote/connection');
const { initAutoReconnect, markManualDisconnect, redialAfterServerStop, redialFresh } = await import('../app/autoReconnect');
const { installEasyConnectLinkKeys } = await import('./easyConnectLinkKey');
const { loadRegistered } = await import('./easyConnectLinkKeyState');
const { useInventoryStore } = await import('../inventory/store');
const { useMachinesStore } = await import('./store');
const before = { machines: useMachinesStore.getState().machines, refreshMachine: useInventoryStore.getState().refreshMachine };
initAutoReconnect();
installEasyConnectLinkKeys((id) => void redialFresh(id, 'its own Easy Connect key'), redialAfterServerStop);
const flush = globalThis.setImmediate;
async function advance(ms) {
  for (let passed = 0; passed < ms; passed += 25) {
    jest.advanceTimersByTime(25);
    for (let i = 0; i < 4; i += 1) await new Promise((resolve) => flush(() => resolve()));
  }
}
afterAll(() => {
  jest.useRealTimers();
  useMachinesStore.setState({ machines: before.machines });
  useInventoryStore.setState({ refreshMachine: before.refreshMachine });
  mock.module('react-native', () => reactNative);
  mock.module('../../modules/ghostex-native/src', () => real.native);
  mock.module('../remote/netFeatures', () => real.features);
  mock.module('../chat/rust/machine-link', () => real.link);
  mock.module('./credentials', () => real.credentials);
  mock.module('./easyConnectDial', () => real.dial);
});

let nth = 0;
let machine;
/** A computer just paired, connected for the first time; its handshake is through. */
beforeEach(async () => {
  jest.useFakeTimers();
  if (machine !== undefined) markManualDisconnect(machine.id);
  nth += 1;
  machine = { id: `own${nth}`, name: 'pc', host: '', username: 'me', port: 22, transport: 'tailcat' };
  useMachinesStore.setState({ machines: [...before.machines, machine], selectedMachineId: machine.id });
  // As an open app: the list is asked for again as soon as the connection is gone.
  useInventoryStore.setState({ refreshMachine: (asked) => ensureConnected(asked).catch(() => undefined) });
  links.clear();
  accepted = new Set([SHARED]);
  changed = true;
  appState.currentState = 'active';
  void ensureConnected(machine);
  await advance(2_000);
  expect(links.has(currentSlot(machine.id))).toBe(true);
  story = [];
  handshake(machine, ['easyConnectClientKeys']);
});

test('the first connection runs on until the computer cuts it off', async () => {
  await advance(8_000);
  const [answered] = when('answered');
  // In use for as long as the computer serves it, and replaced before it goes silent.
  expect(when('dropped')[0] - answered).toBeGreaterThanOrEqual(1_000);
  expect(when('dropped')[0]).toBeLessThanOrEqual(when('restarted')[0]);
  // No later than a dial begun at once, which was turned away first: 0.5 s + 1 s + 0.65 s after the answer.
  expect(when('connected')[0] - answered).toBeLessThanOrEqual(2_250);
});

test('it is dialled once for the new key, and that connection stays', async () => {
  await advance(12_000);
  expect(when('dial').length).toBe(1);
  expect(when('dropped').length).toBe(1);
  expect((await loadRegistered())[machine.id]).toBe(`nodekey:${machine.id}`);
  expect(links.get(currentSlot(machine.id))).toEqual({ silent: false });
});

test('the key is switched at once as the person leaves the app, and not on their return', async () => {
  await advance(300);
  expect(when('dropped')).toEqual([]);
  appGoes('background');
  await advance(100);
  expect((await loadRegistered())[machine.id]).toBe(`nodekey:${machine.id}`);
  expect(when('dropped').length).toBe(1);
});

test('an answer that comes once the person has left switches at once too', async () => {
  appGoes('background');
  await advance(150);
  expect(when('dropped')[0] - when('answered')[0]).toBeLessThanOrEqual(50);
});

test('a computer that had the key already cuts nothing off, so nothing is waited for', async () => {
  story = [];
  changed = false;
  accepted.add(`nodekey:${machine.id}`);
  await advance(2_500);
  expect(when('dropped')[0] - when('answered')[0]).toBeLessThanOrEqual(50);
  expect(links.has(currentSlot(machine.id))).toBe(true);
});
