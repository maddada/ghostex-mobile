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
let switchMs = 0;
/** When the connection in use last got a byte; null when that was long ago. */
let lastByteAt = null;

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
  switchConnection: async (dial, id, keepAs) => {
    calls.push(`switch ${dial} to ${id}${keepAs === undefined ? '' : `, the old one as ${keepAs}`}`);
    if (!links.has(dial)) throw gone();
    await after(switchMs);
    const old = links.get(id);
    links.set(id, links.get(dial));
    links.delete(dial);
    if (keepAs !== undefined && old !== undefined) links.set(keepAs, old);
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
  linkStats: async (id) => (links.has(id) ? { rttMs: 50, silentMs: lastByteAt === null ? 60_000 : Date.now() - lastByteAt, bytesIn: 0, bytesOut: 0 } : null),
  exec: async (id) => (links.get(id)?.dead === false ? { exitCode: 0, stdout: '__GHOSTEX_CONNECTED__', stderr: '' } : never),
};

const [realNative, credentials, dialOrder, netFeatures] = [
  { ...(await import('../../modules/ghostex-native/src')) },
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
  mock.module('../../modules/ghostex-native/src', () => realNative);
  mock.module('./netFeatures', () => netFeatures);
  mock.module('../machines/credentials', () => credentials);
  mock.module('../machines/easyConnectDial', () => dialOrder);
  jest.useRealTimers();
});

const { ensureConnected } = await import('./connection');
const { switchToDial, takeTunnelSlot } = await import('./slotDial');
const { noteLinkAnswer } = await import('./linkActivity');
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
  switchMs = 0;
  lastByteAt = null;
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

test('a dial that begins while the one that won moves to the computer\'s own id gets another slot', async () => {
  switchMs = 200;
  links.set('mid#2', { dead: false });
  void switchToDial('mid', 'mid#2', false);
  await advance(50);
  expect(takeTunnelSlot('mid', { own: true, spare: false, sharedIdle: true })).not.toBe('mid');
  await advance(1_000);
  expect(currentSlot('mid')).toBe('mid');
});

test('a link that brought bytes just before the check gets its time, though a command waits for longer', async () => {
  const machine = await connected();
  const link = links.get(machine.id);
  answersAfterMs = 1_500;
  lastByteAt = Date.now() - 300;
  void ensureConnected(machine, { verify: true, suspicion: 2_000, reason: 'a command got no answer' });
  await advance(6_000);
  expect(links.get(machine.id)).toBe(link);
});

test('a list on its way over the old connection arrives where the app build lets that one run on', async () => {
  features.push('keepOld');
  try {
    const machine = await connected();
    const old = links.get(machine.id);
    const kept = `${machine.id}#2`;
    const list = Promise.withResolvers();
    let arrived = false;
    void noteLinkAnswer(machine.id, list.promise).then(() => (arrived = true));
    old.dead = true;
    lastByteAt = Date.now();
    calls.length = 0;
    await advance(2_000);
    void ensureConnected(machine, { verify: true, suspicion: 2_000, reason: 'a command got no answer' });
    await advance(6_000);
    expect(calls).toContain(`switch ${kept} to ${machine.id}, the old one as ${kept}`);
    expect(links.get(kept)).toBe(old);
    expect(links.get(machine.id)).not.toBe(old);
    // Its slot is not dialled in meanwhile.
    expect(takeTunnelSlot(machine.id, { own: true, spare: false, sharedIdle: true })).toBe(`${machine.id}#3`);
    list.resolve({ exitCode: 0, stdout: 'list', stderr: '' });
    await advance(100);
    expect(arrived).toBe(true);
    // What the phone asked by itself after connecting is still open there, until a ping brought no byte for 10 s.
    expect(links.has(kept)).toBe(true);
    await advance(6_000);
    expect(links.has(kept)).toBe(false);
    expect(calls.filter((call) => call.includes('disconnect') || call.includes('stop tunnel'))).toEqual([`disconnect ${kept}`]);
  } finally {
    features.pop();
  }
});
