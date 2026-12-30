// Run with bun test src/remote/sideDial.test.js. The 15.2 app build's native rules, made up from their types: all of a
// computer's dials share its one Easy Connect tunnel, and a dial that won moves to the computer's own id.
import { afterAll, beforeEach, expect, jest, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';
import { currentSlot, withConnectionSlots } from '../../modules/ghostex-native/src/connectionSlots';

const features = ['dialReport', 'cancelDial', 'sideDial', 'tunnelRace', 'openForward', 'linkPing', 'linkSilent', 'tunnelRepair', 'networkKind'];
const links = new Map();
const calls = [];
const listeners = new Set();
const say = (machineId, state) => setTimeout(() => listeners.forEach((listener) => listener({ machineId, state })), 0);
const after = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const never = new Promise(() => undefined);
const gone = () => Object.assign(new Error('gone'), { code: 'E_NOT_CONNECTED' });
let answersAfterMs = 0;

const native = {
  netFeatures: () => features,
  addListener: (name, listener) => {
    if (name === 'onConnectionState') listeners.add(listener);
    return { remove: () => undefined };
  },
  isConnected: async (id) => links.has(id),
  connect: async (id, config) => {
    calls.push(`connect ${id}${config.dialFor === undefined ? '' : ` for ${config.dialFor}`} ${[config.tailcatToken, ...(config.tailcatMore ?? [])].join('+')}`);
    await after(600);
    links.set(id, { dead: false });
    if (config.dialFor === undefined) say(id, 'connected');
  },
  switchConnection: async (dial, id) => {
    calls.push(`switch ${dial} to ${id}`);
    if (!links.has(dial)) throw gone();
    links.set(id, links.get(dial));
    links.delete(dial);
    say(id, 'connected');
    await after(5);
  },
  disconnect: async (id) => {
    calls.push(`disconnect ${id}`);
    links.delete(id);
  },
  startTailcatForward: async (id) => calls.push(`tunnel ${id}`),
  stopTailcatForward: async (id) => calls.push(`stop tunnel ${id}`),
  dialReport: async () => ({ steps: [{ name: 'tunnel.start', startMs: 0, ms: 1, outcome: 'ok' }], totalMs: 1, tunnelAddress: 0 }),
  pingConnection: async (id, timeoutMs) => {
    if (links.get(id) === undefined) throw gone();
    if (!links.get(id).dead) return after(answersAfterMs || 50);
    await after(timeoutMs);
    throw Object.assign(new Error('no answer'), { code: 'E_TIMEOUT' });
  },
  linkStats: async (id) => (links.has(id) ? { rttMs: 50, silentMs: 60_000, bytesIn: 0, bytesOut: 0 } : null),
  exec: async (id) => (links.get(id)?.dead === false ? { exitCode: 0, stdout: '__GHOSTEX_CONNECTED__', stderr: '' } : never),
};

const [credentials, dialOrder, netFeatures] = [
  { ...(await import('../machines/credentials')) },
  { ...(await import('../machines/easyConnectDial')) },
  { ...(await import('./netFeatures')) },
];
const facade = withConnectionSlots(native);
mock.module('react-native', () => ({ ...reactNative, AppState: { currentState: 'active', addEventListener: () => ({}) } }));
mock.module('../../modules/ghostex-native/src', () => ({ GhostexNative: facade }));
mock.module('./netFeatures', () => ({ hasNetFeature: (feature) => features.includes(feature) }));
mock.module('../machines/credentials', () => ({
  ...credentials,
  resolveSshConfig: async () => ({ host: 'pc', port: 22, username: 'me', privateKey: 'k', tailcatToken: 'tc1' }),
}));
mock.module('../machines/easyConnectDial', () => ({
  ...dialOrder,
  easyConnectDialCandidates: async () => [
    { address: 'tc1', relay: 'one', kind: 'ghostex' },
    { address: 'tc2', relay: 'two', kind: 'public' },
  ],
}));
afterAll(() => {
  mock.module('react-native', () => reactNative);
  mock.module('./netFeatures', () => netFeatures);
  mock.module('../machines/credentials', () => credentials);
  mock.module('../machines/easyConnectDial', () => dialOrder);
  jest.useRealTimers();
});

const { ensureConnected } = await import('./connection');
const flush = globalThis.setImmediate;
async function advance(ms) {
  for (let passed = 0; passed < ms; passed += 25) {
    jest.advanceTimersByTime(25);
    await new Promise((resolve) => flush(() => resolve()));
  }
}

let nth = 0;
async function connected() {
  const machine = { id: `side${(nth += 1)}`, host: 'pc', username: 'me', port: 22, transport: 'tailcat' };
  void ensureConnected(machine);
  await advance(2_000);
  return machine;
}
beforeEach(() => {
  jest.useFakeTimers();
  links.clear();
  answersAfterMs = 0;
});

test('a dead connection is replaced over the computer\'s own tunnel, which is never stopped', async () => {
  const machine = await connected();
  const said = [];
  facade.addListener('onConnectionState', ({ machineId, state }) => machineId === machine.id && said.push(state));
  links.get(machine.id).dead = true;
  calls.length = 0;
  void ensureConnected(machine, { verify: true, reason: 'back in front' });
  await advance(12_000);
  expect(calls.filter((call) => /connect .* for|switch/.test(call))).toEqual([
    `connect ${machine.id}#2 for ${machine.id} tc1+tc2`,
    `switch ${machine.id}#2 to ${machine.id}`,
  ]);
  expect(calls.filter((call) => call.includes('tunnel'))).toEqual([]);
  expect(currentSlot(machine.id)).toBe(machine.id);
  expect(links.get(machine.id)?.dead).toBe(false);
  expect(said).toEqual(['disconnected', 'connected']);
});

test('a dial beside a link that answers after all is called off and leaves connection and tunnel alone', async () => {
  const machine = await connected();
  const link = links.get(machine.id);
  answersAfterMs = 400;
  calls.length = 0;
  void ensureConnected(machine, { verify: true, reason: 'back in front' });
  await advance(12_000);
  expect(calls.filter((call) => call.startsWith('switch') || call.includes('tunnel') || call === `disconnect ${machine.id}`)).toEqual([]);
  expect(links.get(machine.id)).toBe(link);
  expect(links.size).toBe(1);
});
