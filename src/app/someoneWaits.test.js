// Run with bun test src/app/someoneWaits.test.js. An open chat is cut off, and what cut it off goes away by itself: no sign tells
// the phone, only a dial finds it. The real reconnecting and dialling code over a made-up native SSH.
import { afterAll, afterEach, beforeEach, expect, jest, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';
import { currentSlot, withConnectionSlots } from '../../modules/ghostex-native/src/connectionSlots';

let os = 'android';
let wayUp = true;
const links = new Set();
/** Each dial: which way, and when. */
let dials = [];
const listeners = new Set();
const appStateListeners = new Set();
const appState = { currentState: 'active', addEventListener: (_, listener) => (appStateListeners.add(listener), { remove() {} }) };
const failure = (code) => Object.assign(new Error(code), { code });
const calledOff = new Map();
/** Asks every second whether the way is there, as TCP and the tunnel do. */
const reach = (id, ms) =>
  new Promise((resolve, reject) => {
    const from = Date.now();
    const look = setInterval(() => {
      if (wayUp) done(resolve);
      else if (Date.now() - from >= ms) done(() => reject(failure('E_TIMEOUT')));
    }, 1_000);
    const done = (then) => {
      clearInterval(look);
      then();
    };
    calledOff.set(id, [...(calledOff.get(id) ?? []), () => done(() => reject(failure('E_CANCELLED')))]);
  });
const end = async (id) => {
  for (const stop of calledOff.get(id) ?? []) stop();
  calledOff.delete(id);
};
const native = {
  addListener: (name, listener) => {
    if (name === 'onConnectionState') listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  },
  isConnected: async (id) => links.has(id),
  isTailscaleConnected: async () => true,
  tailcatMachineClientKey: async () => 'nodekey:own',
  useTailcatMachineClientKey: async () => undefined,
  connect: async (id, { tailcatToken }) => {
    dials.push({ way: tailcatToken === undefined ? 'tailscale' : 'easyConnect', at: Date.now() });
    await reach(id, tailcatToken === undefined && os === 'android' ? 8_000 : 20_000);
    links.add(id);
  },
  disconnect: async (id) => {
    links.delete(id);
    await end(id);
  },
  startTailcatForward: async (id) => {
    dials.push({ way: 'easyConnect', at: Date.now() });
    await reach(id, 20_000);
    return { localPort: 1 };
  },
  stopTailcatForward: end,
  exec: async (id, command) => {
    if (!links.has(id)) throw failure('E_NOT_CONNECTED');
    const large = command.startsWith('yes ');
    return { exitCode: 0, stdout: large ? 'x'.repeat(128 * 1024) : '__GHOSTEX_CONNECTED__', stderr: '' };
  },
};
const realNative = { ...(await import('../../modules/ghostex-native/src')) };
const realCredentials = { ...(await import('../machines/credentials')) };
mock.module('react-native', () => ({
  ...reactNative,
  Platform: {
    ...reactNative.Platform,
    get OS() {
      return os;
    },
  },
  AppState: appState,
}));
mock.module('../../modules/ghostex-native/src', () => ({ ...realNative, GhostexNative: withConnectionSlots(native) }));
mock.module('../machines/credentials', () => ({
  ...realCredentials,
  resolveSshConfig: async () => ({ host: '100.64.0.5', port: 22, username: 'me', password: 'x' }),
  getTailcatToken: async () => 'tc1',
  getEasyConnectSshKey: async () => 'key',
  getEasyConnectAddresses: async () => null,
}));
afterAll(() => {
  mock.module('react-native', () => reactNative);
  mock.module('../../modules/ghostex-native/src', () => realNative);
  mock.module('../machines/credentials', () => realCredentials);
});

const { useMachinesStore } = await import('../machines/store');
const { useInventoryStore } = await import('../inventory/store');
const { noteEasyConnectOn, setFallbackChoice } = await import('../machines/easyConnectRoute');
const { chatStaysCutOff, initAutoReconnect, markManualDisconnect, recoverConnections } = await import('./autoReconnect');
const flush = globalThis.setImmediate;
async function advance(ms) {
  for (let passed = 0; passed < ms; passed += 100) {
    jest.advanceTimersByTime(100);
    for (let i = 0; i < 6; i += 1) await new Promise((resolve) => flush(() => resolve()));
  }
}
const { refreshMachine } = useInventoryStore.getState();
const known = useMachinesStore.getState().machines;
initAutoReconnect();

let clock = Date.now();
let nth = 0;
let id;
beforeEach(() => {
  jest.useFakeTimers({ now: (clock += 60 * 60_000) });
  os = 'android';
  wayUp = true;
  appState.currentState = 'active';
  useInventoryStore.setState({ refreshMachine: async () => undefined });
});
afterEach(async () => {
  markManualDisconnect(id);
  useInventoryStore.setState({ refreshMachine });
  useMachinesStore.setState({ machines: known });
  await advance(1_000);
  jest.useRealTimers();
});

const connected = () => links.has(currentSlot(id));
/** Connected, then nothing comes from the computer any more. The open chat says so after 15, 45 and 105 s, where `chat`. */
async function silentFor(ms, { chat = true, both = true } = {}) {
  id = `waits${(nth += 1)}`;
  const machine = { id, name: 'pc', host: '100.64.0.5', username: 'me', port: 22 };
  useMachinesStore.setState({ machines: [...known, { ...machine, ...(both ? { easyConnectPairedAt: '2026-12-01T00:00:00Z' } : {}) }] });
  if (both) {
    noteEasyConnectOn(id, true);
    setFallbackChoice(id, 'yes');
  }
  recoverConnections('app started', [id]);
  await advance(5_000);
  expect(connected()).toBe(true);
  wayUp = false;
  const slot = currentSlot(id);
  links.clear();
  dials = [];
  for (const listener of [...listeners]) listener({ machineId: slot, state: 'disconnected', errorCode: 'E_NOT_CONNECTED' });
  for (let passed = 0; passed < ms; passed += 1_000) {
    if (chat && [15_000, 45_000, 105_000].includes(passed)) chatStaysCutOff(id);
    await advance(1_000);
  }
}
/** The longest time without a dial under way: they take 8 s over Tailscale, 20 s on an iPhone and over Easy Connect. */
function longestPause(from, to) {
  let free = from;
  let longest = 0;
  for (const { way, at } of dials) {
    if (at > free) longest = Math.max(longest, at - free);
    free = Math.max(free, at + (way === 'tailscale' && os === 'android' ? 8_000 : 20_000));
  }
  return Math.max(longest, to - free);
}

for (const both of [true, false]) {
  test(`someone in front of a chat that is cut off: the phone goes on dialling (${both ? 'both ways' : 'Tailscale alone'})`, async () => {
    const from = Date.now() + 5_000;
    await silentFor(240_000, { both });
    expect(connected()).toBe(false);
    expect(longestPause(from, Date.now())).toBeLessThan(3_000);
    // Tailscale comes along every time; an Easy Connect dial asks native three times.
    const late = (way) => dials.filter((dial) => dial.way === way && dial.at > from + 120_000).length;
    expect(late('tailscale')).toBeGreaterThanOrEqual(Math.max(4, late('easyConnect') / 3));
    wayUp = true;
    await advance(4_000);
    expect(connected()).toBe(true);
  });
}

test('nobody looks at a chat of it: the waits between the dials are as they were', async () => {
  const from = Date.now() + 5_000;
  await silentFor(240_000, { chat: false });
  expect(longestPause(from, Date.now())).toBeGreaterThanOrEqual(30_000);
});

test('ten minutes later the usual waits are back', async () => {
  await silentFor(900_000);
  expect(dials.filter(({ way, at }) => way === 'tailscale' && at > Date.now() - 200_000).length).toBeLessThan(3);
});

test('nothing is dialled while the app is away, and the usual waits hold after it', async () => {
  await silentFor(60_000);
  appState.currentState = 'background';
  for (const listener of appStateListeners) listener('background');
  await advance(30_000);
  const away = dials.length;
  await advance(120_000);
  expect(dials.length).toBe(away);
  // Back in front, with no chat open.
  appState.currentState = 'active';
  recoverConnections('back in front', undefined, 150_000);
  const back = Date.now() + 5_000;
  await advance(200_000);
  expect(longestPause(back, Date.now())).toBeGreaterThanOrEqual(30_000);
});

test('an iPhone goes on over Easy Connect and leaves Tailscale its waits', async () => {
  os = 'ios';
  const from = Date.now() + 5_000;
  await silentFor(400_000);
  expect(longestPause(from, Date.now())).toBeLessThan(3_000);
  const tailscale = dials.filter(({ way, at }) => way === 'tailscale' && at > from + 100_000).map(({ at }) => at);
  // What goes out without it does not make its wait longer: 30 s, a minute, two.
  expect(tailscale.length).toBeGreaterThanOrEqual(4);
  for (const [i, at] of tailscale.entries()) if (i > 1) expect(at - tailscale[i - 1]).toBeGreaterThanOrEqual(30_000);
  expect(dials.filter(({ way, at }) => way === 'easyConnect' && at > from + 100_000).length).toBeGreaterThan(tailscale.length);
  wayUp = true;
  await advance(4_000);
  expect(connected()).toBe(true);
});

test('an iPhone with Tailscale alone asks once in 30 s', async () => {
  os = 'ios';
  await silentFor(300_000, { both: false });
  const late = dials.map(({ at }) => at).filter((at) => at > Date.now() - 150_000);
  expect(late.length).toBeGreaterThanOrEqual(4);
  for (const [i, at] of late.entries()) if (i > 0) expect(at - late[i - 1]).toBeGreaterThanOrEqual(29_000);
});
