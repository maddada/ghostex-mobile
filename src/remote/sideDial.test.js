// Run with bun test src/remote/sideDial.test.js. The 15.2 app build's native rules, made up from their types: all of a
// computer's dials share its one Easy Connect tunnel, and a dial that won moves to the computer's own id.
import { afterAll, beforeEach, expect, jest, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';
import { currentSlot, withConnectionSlots } from '../../modules/ghostex-native/src/connectionSlots';

const features = ['dialReport', 'cancelDial', 'sideDial', 'tunnelRace', 'openForward', 'linkPing', 'linkSilent', 'tunnelRepair', 'networkKind'];
const links = new Map();
/** The phone ports that lead to a port of the computer, by connection. */
const forwards = new Map();
let lastPort = 40_000;
const calls = [];
/** Dials go to the computer's address, not through Easy Connect. */
let direct = false;
/** Every connect: how often its request was to be sent again, and whether it goes through Easy Connect. */
const asked = [];
const listeners = new Set();
const say = (machineId, state) => setTimeout(() => listeners.forEach((listener) => listener({ machineId, state })), 0);
const after = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const never = new Promise(() => undefined);
const gone = () => Object.assign(new Error('gone'), { code: 'E_NOT_CONNECTED' });
let answersAfterMs = 0;
let switchMs = 0;
let switchFails = false;
let terminals = 0;
/** What the computer turns every connect down with, or null. */
let refusal = null;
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
    asked.push({ id, ms: config.askAgainMs ?? null, through: config.tailcatToken !== undefined });
    calls.push(`connect ${id}${config.dialFor === undefined ? '' : ` for ${config.dialFor}`} ${[config.tailcatToken, ...(config.tailcatMore ?? [])].join('+')}`);
    await after(600);
    if (refusal !== null) throw Object.assign(new Error(refusal), { code: refusal });
    links.set(id, { dead: false });
    if (config.dialFor === undefined) say(id, 'connected');
  },
  switchConnection: async (dial, id, keepAs) => {
    calls.push(`switch ${dial} to ${id}${keepAs === undefined ? '' : `, the old one as ${keepAs}`}`);
    if (!links.has(dial) || switchFails) throw gone();
    await after(switchMs);
    const old = links.get(id);
    links.set(id, links.get(dial));
    links.delete(dial);
    if (keepAs !== undefined && old !== undefined) links.set(keepAs, old);
    // The old one's ports go on with the new one, also those the new one had opened itself. What is open on them stays with
    // the connection it was opened on.
    const [moved, own] = [forwards.get(id) ?? new Map(), forwards.get(dial) ?? new Map()];
    forwards.set(id, new Map([...own, ...moved]));
    forwards.delete(dial);
    say(id, 'connected');
    await after(5);
  },
  disconnect: async (id) => {
    calls.push(`disconnect ${id}`);
    links.delete(id);
    forwards.delete(id);

  },
  startPortForward: async (id, remotePort) => {
    if (!links.has(id)) throw gone();
    const own = forwards.get(id) ?? new Map();
    forwards.set(id, own);
    if (!own.has(remotePort)) own.set(remotePort, (lastPort += 1));
    return { localPort: own.get(remotePort) };
  },
  listPortForwards: async (id) => [...(forwards.get(id) ?? [])].map(([remotePort, localPort]) => ({ remotePort, localPort })),
  stopPortForward: async (id, remotePort) => void forwards.get(id)?.delete(remotePort),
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

const [realNative, channelPressure, serverEndpoint, credentials, dialOrder, netFeatures, earlyConnect] = [
  { ...(await import('../../modules/ghostex-native/src')) },
  { ...(await import('./channelPressure')) },
  { ...(await import('../chat/rust/serverEndpoint')) },
  { ...(await import('../machines/credentials')) },
  { ...(await import('../machines/easyConnectDial')) },
  { ...(await import('./netFeatures')) },
  { ...(await import('./earlyConnect')) },
];
const facade = withConnectionSlots(native);
mock.module('react-native', () => ({ ...reactNative, AppState: { currentState: 'active', addEventListener: () => ({}) } }));
mock.module('../../modules/ghostex-native/src', () => ({ GhostexNative: facade }));
mock.module('./channelPressure', () => ({ ...channelPressure, terminalsOpen: () => terminals }));
mock.module('../chat/rust/serverEndpoint', () => ({ ...serverEndpoint, knownGxserverPort: () => 58744 }));
mock.module('./netFeatures', () => ({ hasNetFeature: (feature) => features.includes(feature) }));
mock.module('../machines/credentials', () => ({
  ...credentials,
  resolveSshConfig: async () => ({ host: 'pc', port: 22, username: 'me', privateKey: 'k', ...(direct ? {} : { tailcatToken: 'tc1' }) }),
}));
/** The computers a connect was kept of, for the next start of the app. */
const keptFor = [];
mock.module('./earlyConnect', () => ({ ...earlyConnect, keepEarlyConnect: (id) => keptFor.push(id) }));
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
  mock.module('./channelPressure', () => channelPressure);
  mock.module('../chat/rust/serverEndpoint', () => serverEndpoint);
  mock.module('./netFeatures', () => netFeatures);
  mock.module('./earlyConnect', () => earlyConnect);
  mock.module('../machines/credentials', () => credentials);
  mock.module('../machines/easyConnectDial', () => dialOrder);
  jest.useRealTimers();
});

const { ensureConnected } = await import('./connection');
const { useMachinesStore } = await import('../machines/store');
const { openOwnPorts, switchToDial, takeTunnelSlot } = await import('./slotDial');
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
  switchFails = false;
  terminals = 0;
  refusal = null;
  lastByteAt = null;
  forwards.clear();
  asked.length = 0;
});

test('a computer with one way in connects at the first try, and the next start of the app can connect it early', async () => {
  const before = useMachinesStore.getState().machines;
  try {
    for (const [easyConnect, id] of [[true, 'only-easy'], [false, 'only-ssh']]) {
      direct = !easyConnect;
      const machine = { id, name: 'pc', host: easyConnect ? '' : '192.168.1.5', username: 'me', port: 22, ...(easyConnect ? { transport: 'tailcat' } : {}) };
      useMachinesStore.setState({ machines: [...before, machine] });
      let ended = 'still under way';
      ensureConnected(machine).then(
        () => (ended = 'connected'),
        (error) => (ended = error),
      );
      await advance(2_000);
      expect(ended).toBe('connected');
      expect(asked.filter((dial) => dial.id === id).length).toBe(1);
      expect(keptFor.filter((one) => one === id).length).toBe(1);
    }
  } finally {
    direct = false;
    useMachinesStore.setState({ machines: before });
  }
});

test('a computer with one way in that turns the phone down says why, so that nothing dials on', async () => {
  for (const code of ['E_HOST_KEY_MISMATCH', 'E_AUTH_FAILED']) {
    for (const easyConnect of [true, false]) {
      direct = !easyConnect;
      refusal = code;
      const machine = { id: `${code}-${easyConnect}`, host: easyConnect ? '' : '192.168.1.5', username: 'me', port: 22, ...(easyConnect ? { transport: 'tailcat' } : {}) };
      let said = null;
      ensureConnected(machine).catch((error) => (said = error));
      await advance(6_000);
      expect(said?.code).toBe(code);
    }
  }
  direct = false;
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

/** The app's HTTP keeps its connections to a phone port open and asks over them again: they stay where they were opened. */
test('after a change nothing is asked through a phone port whose open connections still hang on the old connection', async () => {
  features.push('keepOld');
  try {
    const machine = await connected();
    const ports = [(await facade.startPortForward(machine.id, 58744, '127.0.0.1')).localPort];
    for (let change = 1; change <= 2; change += 1) {
      void noteLinkAnswer(machine.id, never);
      links.get(machine.id).dead = true;
      void ensureConnected(machine, { verify: true, reason: 'back in front' });
      await advance(3_000);
      expect(calls.filter((call) => call.startsWith('switch')).at(-1)).toContain('the old one as');
      const { localPort, lastingPort } = await facade.startPortForward(machine.id, 58744, '127.0.0.1');
      expect(ports).not.toContain(localPort);
      // Native's own one is named beside it, for a page that stays open longer than this connection.
      expect(lastingPort).not.toBe(localPort);
      expect(await facade.listPortForwards(machine.id)).toEqual([{ remotePort: 58744, localPort, lastingPort }]);
      ports.push(localPort);
      await advance(15_000);
    }
    // Another port keeps its number: a page opened through it stays right.
    const page = await facade.startPortForward(machine.id, 3000, 'localhost');
    expect(page.localPort).toBe(forwards.get(machine.id).get(3000));
    await facade.stopPortForward(machine.id, 58744);
    expect((await facade.startPortForward(machine.id, 58744, '127.0.0.1')).localPort).toBe(forwards.get(machine.id).get(58744));
  } finally {
    features.pop();
  }
});

/** A connection that took over with a phone port of its own, and what native says that port is. */
async function withOwnPort() {
  const machine = { id: `side${(nth += 1)}` };
  links.set(machine.id, { dead: true });
  links.set(`${machine.id}#2`, { dead: false });
  await native.startPortForward(machine.id, 58744);
  const ports = await openOwnPorts(`${machine.id}#2`, 58744, '127.0.0.1');
  const switched = switchToDial(machine.id, `${machine.id}#2`, true, ports);
  switched.catch(() => undefined);
  await advance(100);
  const port = async (host = '127.0.0.1') => (await facade.startPortForward(machine.id, 58744, host)).localPort;
  return { ...machine, switched, port, own: ports[0].localPort, first: forwards.get(machine.id).get(58744) };
}

test('a phone port of its own counts only for the host it leads to', async () => {
  const { port, own, first } = await withOwnPort();
  expect(own).not.toBe(first);
  expect([await port(), await port('localhost')]).toEqual([own, first]);
});

test('a phone port of its own is forgotten with its connection', async () => {
  const dropped = await withOwnPort();
  listeners.forEach((listener) => listener({ machineId: dropped.id, state: 'disconnected' }));
  expect(await dropped.port()).toBe(dropped.first);
  const ended = await withOwnPort();
  await facade.disconnect(ended.id);
  links.set(ended.id, { dead: false });
  expect(await ended.port()).not.toBe(ended.own);
  const again = await withOwnPort();
  void facade.connect(again.id, {});
  await advance(700);
  expect(await again.port()).toBe(again.first);
});

test('a connection that could not take over leaves the phone ports as they were', async () => {
  switchFails = true;
  const { switched, port, own, first } = await withOwnPort();
  await expect(switched).rejects.toThrow('gone');
  expect([await port(), own === first]).toEqual([first, false]);
});

/** Moves to another network over Tailscale, where the old connection's answer comes after 1.9 s; whether it is still used. */
async function movesOverTailscale({ asked }) {
  features.push('keepOld');
  try {
    const machine = { id: `moves${(nth += 1)}`, host: '100.64.0.5', username: 'me', port: 22 };
    void ensureConnected(machine);
    await advance(20_000);
    const old = links.get(machine.id);
    if (asked) void noteLinkAnswer(machine.id, never);
    answersAfterMs = 1_900;
    lastByteAt = Date.now();
    void ensureConnected(machine, { verify: true, networkChanged: true, reason: 'another network' });
    await advance(1_000);
    const usedAtOnce = links.get(machine.id) !== old;
    await advance(3_000);
    return { usedAtOnce, kept: links.get(machine.id) === old };
  } finally {
    features.pop();
  }
}

test('on another network the new connection over Tailscale is used as soon as it is ready', async () => {
  expect(await movesOverTailscale({ asked: false })).toEqual({ usedAtOnce: true, kept: false });
});

test('and also with something small still unanswered on the old one', async () => {
  expect(await movesOverTailscale({ asked: true })).toEqual({ usedAtOnce: true, kept: false });
});

test('a terminal that is open keeps the old connection over Tailscale, which answers a little later', async () => {
  terminals = 1;
  expect(await movesOverTailscale({ asked: false })).toEqual({ usedAtOnce: false, kept: true });
});

/** How long after `sign` the phone dials beside a connection that says nothing, and what is left of the old one once it answers. */
async function dialsBeside({ sign, answers = null }) {
  const machine = { id: `beside${(nth += 1)}`, host: '100.64.0.5', username: 'me', port: 22 };
  direct = true;
  try {
    void ensureConnected(machine);
    await advance(20_000);
    const old = links.get(machine.id);
    // Without a network, so nobody has given it up.
    if (answers === null) old.dead = true;
    else answersAfterMs = answers;
    asked.length = 0;
    const from = Date.now();
    let dialledAfter = null;
    void ensureConnected(machine, { verify: true, ...sign, reason: 'asked' }).catch(() => undefined);
    for (let ms = 0; ms < 3_000; ms += 10) {
      await advance(10);
      if (dialledAfter === null && asked.length > 0) dialledAfter = Date.now() - from;
    }
    return { dialledAfter, kept: links.get(machine.id) === old, dials: asked.length };
  } finally {
    direct = false;
  }
}

test('the network is back: a new connection is dialled at once beside the old one, which nobody waits for', async () => {
  const { dialledAfter, kept } = await dialsBeside({ sign: { networkChanged: true } });
  // One step of the test's clock is 25 ms.
  expect(dialledAfter).toBeLessThan(50);
  expect(kept).toBe(false);
});

test('and an old one that answers a moment later stays, with that dial called off', async () => {
  expect(await dialsBeside({ sign: { networkChanged: true }, answers: 200 })).toMatchObject({ kept: true, dials: 1 });
});

test('without a change of network the old one has its head start', async () => {
  expect((await dialsBeside({ sign: {} })).dialledAfter).toBeGreaterThanOrEqual(150);
  expect(await dialsBeside({ sign: {}, answers: 100 })).toMatchObject({ kept: true, dials: 0 });
});

/** Whether the dial after `sign` sends its request again and again. */
async function asksAgain({ host = '100.64.0.5', sign = { networkChanged: true }, later = 0, os = 'android', easyConnect = false, can = true }) {
  if (can) features.push('askAgain');
  const before = reactNative.Platform.OS;
  direct = !easyConnect;
  reactNative.Platform.OS = os;
  try {
    const machine = { id: `asks${(nth += 1)}`, host, username: 'me', port: 22 };
    void ensureConnected(machine).catch(() => undefined);
    await advance(20_000);
    expect(asked.map(({ ms }) => ms).filter((ms) => ms !== null)).toEqual([]);
    links.get(machine.id).dead = true;
    if (later > 0) {
      // The network changed a while ago, and the connection only went silent now.
      links.get(machine.id).dead = false;
      void ensureConnected(machine, { verify: true, ...sign, reason: 'another network' }).catch(() => undefined);
      await advance(later);
      links.get(machine.id).dead = true;
      sign = {};
    }
    asked.length = 0;
    void ensureConnected(machine, { verify: true, ...sign, reason: 'asked' }).catch(() => undefined);
    await advance(3_000);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.map(({ through }) => through)).toEqual(asked.map(() => easyConnect));
    return asked.map(({ ms }) => ms);
  } finally {
    if (can) features.pop();
    direct = false;
    reactNative.Platform.OS = before;
  }
}

test('after a change of network the request is sent again every half second, until Tailscale has followed', async () => {
  for (const ms of await asksAgain({})) expect(ms).toBe(500);
});

test('an app build that cannot ask again is not told to', async () => {
  for (const ms of await asksAgain({ can: false })) expect(ms).toBe(null);
});

test('without a change of network, or long after one, it is sent as always', async () => {
  for (const ms of await asksAgain({ sign: {} })) expect(ms).toBe(null);
  for (const ms of await asksAgain({ later: 8_000 })) expect(ms).toBe(null);
});

test('through Easy Connect there is nothing to ask again: the tunnel answers on the phone itself', async () => {
  for (const ms of await asksAgain({ easyConnect: true })) expect(ms).toBe(null);
});

test('an iPhone keeps its own pace over Tailscale, but not to an address of the same network', async () => {
  for (const ms of await asksAgain({ os: 'ios' })) expect(ms).toBe(null);
  for (const ms of await asksAgain({ os: 'ios', host: '192.168.1.5' })) expect(ms).toBe(500);
});
