// Run with bun test src/remote/earlySideDial.test.js. A start of the 15.2 app: the computers it reached last are dialled
// before the app has loaded, and a dial that won moves to the computer's own id.
import { afterAll, beforeEach, expect, jest, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';
import { withConnectionSlots } from '../../modules/ghostex-native/src/connectionSlots';

const links = new Map();
const calls = [];
const listeners = new Set();
const say = (machineId, state) => setTimeout(() => listeners.forEach((listener) => listener({ machineId, state })), 0);
const after = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const calledOff = new Map();

const native = {
  netFeatures: () => ['dialReport', 'cancelDial', 'sideDial', 'tunnelRace', 'openForward', 'linkPing', 'tunnelRepair', 'keepOld'],
  addListener: (name, listener) => {
    if (name === 'onConnectionState') listeners.add(listener);
    return { remove: () => undefined };
  },
  isTailscaleConnected: async () => false,
  isConnected: async (id) => links.has(id),
  tailcatMachineClientKey: async () => 'nodekey:own',
  useTailcatMachineClientKey: async () => undefined,
  connect: async (id, { tailcatToken, dialFor }) => {
    calls.push(`connect ${id}`);
    const ended = new Promise((_, reject) => calledOff.set(id, reject));
    await Promise.race([tailcatToken === undefined ? ended : after(600), ended]);
    links.set(id, {});
    if (dialFor === undefined) say(id, 'connected');
  },
  switchConnection: async (dial, id) => {
    calls.push(`switch ${dial}`);
    links.set(id, links.get(dial));
    links.delete(dial);
    say(id, 'connected');
  },
  disconnect: async (id) => {
    calls.push(`disconnect ${id}`);
    calledOff.get(id)?.(Object.assign(new Error('called off'), { code: 'E_CANCELLED' }));
    if (links.delete(id)) say(id, 'disconnected');
  },
  startTailcatForward: async () => ({ localPort: 1 }),
  stopTailcatForward: async () => undefined,
  startPortForward: async () => ({ localPort: 2 }),
  listPortForwards: async () => [],
  dialReport: async () => ({ steps: [], totalMs: 1, tunnelAddress: 0 }),
  pingConnection: async () => after(50),
  linkStats: async () => ({ rttMs: 50, silentMs: 0, bytesIn: 0, bytesOut: 0 }),
  exec: async () => ({ exitCode: 0, stdout: '__GHOSTEX_CONNECTED__', stderr: '' }),
};

let file = null;
const secrets = {};
const realGlobals = { expo: globalThis.expo, __DEV__: globalThis.__DEV__ };
const realNative = { ...(await import('../../modules/ghostex-native/src')) };
const realCredentials = { ...(await import('../machines/credentials')) };
const { encodeSavedAddresses } = await import('../machines/easyConnectAddresses');
const saved = encodeSavedAddresses({ fetchedAt: Date.now(), addresses: [{ address: 'tc1', relay: 'one', kind: 'ghostex' }] });
Object.assign(globalThis, {
  expo: {
    modules: {
      GhostexNative: native,
      ExpoSecureStore: { getValueWithKeySync: (key) => secrets[key] ?? null },
      FileSystem: {
        documentDirectory: 'file:///d/',
        FileSystemFile: class {
          get exists() {
            return file !== null;
          }
          textSync() {
            return file;
          }
          writeSync(text) {
            file = text;
          }
        },
      },
    },
  },
});
const turboModule = { getConstants: () => ({ initialAppState: 'active' }), installModules() {} };
mock.module('react-native', () => ({
  ...reactNative,
  AppState: { currentState: 'active', addEventListener: () => ({}) },
  NativeModules: {},
  TurboModuleRegistry: { get: () => turboModule },
}));
mock.module('../../modules/ghostex-native/src', () => ({ GhostexNative: withConnectionSlots(native) }));
const overTailscale = { host: '100.64.0.5', port: 22, username: 'me', password: 'x' };
mock.module('../machines/credentials', () => ({
  ...realCredentials,
  resolveSshConfig: async () => ({ ...overTailscale }),
  getEasyConnectSshKey: async () => 'key',
  getTailcatToken: async () => null,
  getEasyConnectAddresses: async () => saved,
}));
afterAll(() => {
  Object.assign(globalThis, realGlobals);
  mock.module('react-native', () => reactNative);
  mock.module('../../modules/ghostex-native/src', () => realNative);
  mock.module('../machines/credentials', () => realCredentials);
  useMachinesStore.setState({ machines: before });
  jest.useRealTimers();
});

const { ensureConnected } = await import('./connection');
const { dialKeptComputers } = await import('./earlyConnect');
const { credentialKey } = await import('../machines/credentialKeys');
const { useMachinesStore } = await import('../machines/store');
const { noteEasyConnectOn, setFallbackChoice } = await import('../machines/easyConnectRoute');
const { saveRegistered } = await import('../machines/easyConnectLinkKeyState');
const before = useMachinesStore.getState().machines;
const flush = globalThis.setImmediate;
async function advance(ms) {
  for (let passed = 0; passed < ms; passed += 25) {
    jest.advanceTimersByTime(25);
    await new Promise((resolve) => flush(() => resolve()));
  }
}

/** A computer with both routes that this phone may use. */
async function computer(id) {
  const record = { id, name: 'pc', host: '100.64.0.5', username: 'me', port: 22, easyConnectPairedAt: '2026-12-01T00:00:00Z' };
  useMachinesStore.setState({ machines: [...before, record] });
  noteEasyConnectOn(id, true);
  setFallbackChoice(id, 'yes');
  await saveRegistered((all) => ({ ...all, [id]: 'nodekey:own' }));
  secrets[credentialKey(id, 'password')] = 'x';
  secrets[credentialKey(id, 'ecsshkey')] = 'key';
  secrets[credentialKey(id, 'easyconnectaddresses')] = saved;
  return { id, host: record.host, username: 'me', port: 22 };
}
const connect = (machine) => void ensureConnected(machine).catch(() => undefined);

/** The app starts with what it kept from its last connect, and asks for the computer itself `loadsMs` later. */
async function startsAgain({ loadsMs }) {
  connect(await computer('last'));
  await advance(6_000);
  expect(file).toContain('"last"');
  const machine = await computer('next');
  file = file.replaceAll('"last"', '"next"').replaceAll('tailcat-last', 'tailcat-next');
  links.clear();
  calls.length = 0;
  globalThis.__DEV__ = false;
  dialKeptComputers();
  globalThis.__DEV__ = realGlobals.__DEV__;
  await advance(loadsMs);
  connect(machine);
  return machine;
}

beforeEach(() => {
  jest.useFakeTimers();
  links.clear();
  calls.length = 0;
});

test('the connection that won at the start stays, though the route that was not used is ended after it', async () => {
  const machine = await startsAgain({ loadsMs: 250 });
  await advance(6_000);
  expect(calls.filter((call) => /^(connect|switch)/u.test(call))).toEqual(['connect next#2', 'switch next#2']);
  expect(links.has(machine.id)).toBe(true);
});
