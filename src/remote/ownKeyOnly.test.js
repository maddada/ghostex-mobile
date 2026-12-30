// Run with bun test src/remote/ownKeyOnly.test.js. A computer added over Tailscale accepts one Easy Connect key, its own,
// which only the computer's first connection slot dials with. A made-up native SSH under the real dialling code.
import { afterAll, afterEach, beforeEach, expect, jest, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';
import { currentSlot, withConnectionSlots } from '../../modules/ghostex-native/src/connectionSlots';

const links = new Set();
/** The slots a tunnel was started in. */
const tunnels = [];
/** What ends the calls that got no answer yet, by slot. */
const calledOff = new Map();
const failure = (code) => Object.assign(new Error(code), { code });

/** The first relay is down, and the shared key, with which every other slot dials, is not answered. */
const answered = (id, address, ms) =>
  new Promise((resolve, reject) => {
    calledOff.set(id, [...(calledOff.get(id) ?? []), () => reject(failure('E_CANCELLED'))]);
    if (address === 'tc2' && !id.includes('#')) setTimeout(resolve, ms);
  });
const end = async (id) => {
  for (const stop of calledOff.get(id) ?? []) stop();
  calledOff.delete(id);
};

const native = {
  addListener: () => ({ remove: () => undefined }),
  isConnected: async (id) => links.has(id),
  isTailscaleConnected: async () => false,
  tailcatMachineClientKey: async () => 'nodekey:own',
  useTailcatMachineClientKey: async () => undefined,
  connect: async (id, { tailcatToken }) => {
    await answered(id, tailcatToken, 900);
    links.add(id);
  },
  disconnect: async (id) => {
    links.delete(id);
    await end(id);
  },
  startTailcatForward: async (id, address) => {
    tunnels.push(id);
    await answered(id, address, 300);
    return { localPort: 1 };
  },
  stopTailcatForward: end,
  exec: async () => ({ exitCode: 0, stdout: '__GHOSTEX_CONNECTED__', stderr: '' }),
};

const realNative = { ...(await import('../../modules/ghostex-native/src')) };
const realCredentials = { ...(await import('../machines/credentials')) };
const { encodeSavedAddresses } = await import('../machines/easyConnectAddresses');
const addresses = ['tc1', 'tc2'].map((address) => ({ address, relay: `${address}.example`, kind: 'ghostex' }));
mock.module('react-native', () => ({
  ...reactNative,
  AppState: { currentState: 'active', addEventListener: () => ({}) },
}));
mock.module('../../modules/ghostex-native/src', () => ({ GhostexNative: withConnectionSlots(native) }));
mock.module('../machines/credentials', () => ({
  ...realCredentials,
  resolveSshConfig: async () => ({ host: '100.64.0.5', port: 22, username: 'me', password: 'x' }),
  getEasyConnectSshKey: async () => 'key',
  getTailcatToken: async () => null,
  getEasyConnectAddresses: async () => encodeSavedAddresses({ fetchedAt: Date.now(), addresses }),
}));
afterAll(() => {
  mock.module('react-native', () => reactNative);
  mock.module('../../modules/ghostex-native/src', () => realNative);
  mock.module('../machines/credentials', () => realCredentials);
});

const { ensureConnected } = await import('./connection');
const { useMachinesStore } = await import('../machines/store');
const { noteEasyConnectOn, setFallbackChoice } = await import('../machines/easyConnectRoute');
const { saveRegistered } = await import('../machines/easyConnectLinkKeyState');
const flush = globalThis.setImmediate;
const before = useMachinesStore.getState().machines;

async function advance(ms) {
  for (let passed = 0; passed < ms; passed += 25) {
    jest.advanceTimersByTime(25);
    await new Promise((resolve) => flush(() => resolve()));
  }
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  jest.useRealTimers();
  useMachinesStore.setState({ machines: before });
});

test('with its first relay down, a computer that accepts only its own key is reached over the second one', async () => {
  const machine = { id: 'ownOnly', name: 'pc', host: '100.64.0.5', username: 'me', port: 22 };
  const record = { ...machine, easyConnectPairedAt: '2026-12-01T00:00:00Z' };
  useMachinesStore.setState({ machines: [...before, record] });
  noteEasyConnectOn(machine.id, true);
  setFallbackChoice(machine.id, 'yes');
  await saveRegistered((all) => ({ ...all, [machine.id]: 'nodekey:own' }));
  void ensureConnected(machine).catch(() => undefined);
  await advance(12_000);
  expect(new Set(tunnels)).toEqual(new Set([machine.id]));
  expect(links.has(currentSlot(machine.id))).toBe(true);
});
