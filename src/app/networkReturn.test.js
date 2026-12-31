// Run with bun test src/app/networkReturn.test.js. The network is back and the phone is told so: whatever still waits to try
// again, for the connection, the sessions list or the chat, tries now. The real reconnecting, dialling, list and chat code over
// a made-up native SSH and gxserver.
import { afterAll, afterEach, beforeEach, expect, jest, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';
import { currentSlot, withConnectionSlots } from '../../modules/ghostex-native/src/connectionSlots';

const PORT = 58744;
/** What the way to the computer does: `up`, `refuses` every dial at once, `silent`, or the code each dial is turned down with. */
let way = 'up';
let dials = 0;
let serverUp = true;
let tailscaleOn = true;
const links = new Map();
const calledOff = new Map();
const listeners = new Set();
let sockets = [];
const failure = (code) => Object.assign(new Error(code), { code });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const says = (stdout, exitCode = 0) => ({ exitCode, stdout, stderr: '' });
/** Nothing comes back until it is called off or its time is over. */
const silence = (id, ms) =>
  new Promise((_, reject) => {
    calledOff.set(id, [...(calledOff.get(id) ?? []), () => reject(failure('E_CANCELLED'))]);
    setTimeout(() => reject(failure('E_TIMEOUT')), ms);
  });
const portOf = (slot) => 41000 + Number(/#(\d)$/.exec(slot)?.[1] ?? 1);
const native = {
  addListener: (name, listener) => {
    if (name === 'onConnectionState') listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  },
  isConnected: async (id) => links.has(id),
  isTailscaleConnected: async () => tailscaleOn,
  tailcatMachineClientKey: async () => 'nodekey:own',
  useTailcatMachineClientKey: async () => undefined,
  connect: async (id) => {
    await sleep(100);
    dials += 1;
    if (way === 'refuses') throw failure('E_UNREACHABLE');
    if (way.startsWith('E_')) throw failure(way);
    if (way === 'silent') await silence(id, 8_000);
    links.set(id, true);
  },
  disconnect: async (id) => {
    links.delete(id);
    for (const stop of calledOff.get(id) ?? []) stop();
    calledOff.delete(id);
  },
  startTailcatForward: async (id) => {
    await sleep(100);
    if (way === 'silent') await silence(id, 20_000);
    return { localPort: 1 };
  },
  stopTailcatForward: async (id) => {
    for (const stop of calledOff.get(id) ?? []) stop();
  },
  listPortForwards: async () => [],
  stopPortForward: async () => undefined,
  // Each connection has a phone port of its own.
  startPortForward: async (id) => {
    if (!serverUp) throw failure('E_PORT_NOT_LISTENING');
    return { localPort: portOf(id) };
  },
  exec: async (id, command, timeoutMs) => {
    await sleep(20);
    if (!links.has(id)) throw failure('E_NOT_CONNECTED');
    if (way === 'silent') await silence(id, timeoutMs ?? 30_000);
    if (command.includes('__GHOSTEX_CONNECTED__')) return says('__GHOSTEX_CONNECTED__');
    if (command.includes('__GHOSTEX_POSIX__')) return says('__GHOSTEX_POSIX__Linux');
    if (!serverUp) return says('', 1);
    return says(JSON.stringify({ port: PORT, protocolVersion: 1, authToken: 't', capabilities: ['sessionsListStream'] }));
  },
};
class Socket {
  constructor(url) {
    this.url = url;
    sockets.push(this);
    setTimeout(() => {
      if (!serverUp || way !== 'up') return this.close();
      this.onopen?.();
      if (url.includes('sessionsList')) this.onmessage?.({ data: JSON.stringify({ type: 'sessionsListSummary', seq: 1, summary: { sessions: [] } }) });
    }, 20);
  }
  send() {}
  close() {
    if (this.closed) return;
    this.closed = true;
    setTimeout(() => this.onclose?.(), 0);
  }
}
const answer = (body, status = 200) => ({ status, ok: status === 200, json: async () => body, text: async () => JSON.stringify(body) });
const before = { fetch: globalThis.fetch, WebSocket: globalThis.WebSocket };
const realNative = { ...(await import('../../modules/ghostex-native/src')) };
const realCredentials = { ...(await import('../machines/credentials')) };
mock.module('react-native', () => ({
  ...reactNative,
  AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
}));
mock.module('../../modules/ghostex-native/src', () => ({ ...realNative, GhostexNative: withConnectionSlots(native) }));
mock.module('../machines/credentials', () => ({
  ...realCredentials,
  resolveSshConfig: async ({ host }) => ({ host, port: 22, username: 'me', password: 'x' }),
  getTailcatToken: async () => 'tc1',
  getEasyConnectSshKey: async () => 'key',
  getEasyConnectAddresses: async () => null,
}));
globalThis.WebSocket = Socket;
globalThis.fetch = async () => {
  if (!serverUp || way !== 'up') throw new Error('ECONNRESET');
  return answer({ ok: true, product: 'gxserver', port: PORT, protocolVersion: 1, version: '15.2.0' });
};
afterAll(() => {
  mock.module('react-native', () => reactNative);
  mock.module('../../modules/ghostex-native/src', () => realNative);
  mock.module('../machines/credentials', () => realCredentials);
  Object.assign(globalThis, before);
});

/** Each time a waiting message was told to go: the phone port its request would have taken then. */
let told = [];
/** Which connection everybody has heard of, the chat's link too. */
let heardOf = null;
const realComputer = { ...(await import('../chat/rust/computer')) };
mock.module('../chat/rust/computer', () => ({
  ...realComputer,
  computerAnswers: (id) => {
    const slot = currentSlot(id);
    told.push({ id, port: links.has(slot) && heardOf === slot ? portOf(slot) : null });
    realComputer.computerAnswers(id);
  },
}));
afterAll(() => mock.module('../chat/rust/computer', () => realComputer));
const { ensureConnected } = await import('../remote/connection');
const { useMachinesStore } = await import('../machines/store');
const { useInventoryStore } = await import('../inventory/store');
const { chatMachineLink } = await import('../chat/rust/machine-link');
const { closePushedList, pushedSummary, pushedSummaryOrWait } = await import('../inventory/summaryStream');
const { initAutoReconnect, markManualDisconnect, recoverConnections, redialAfterServerStop } = await import('./autoReconnect');
const flush = globalThis.setImmediate;
async function advance(ms) {
  for (let passed = 0; passed < ms; passed += 20) {
    jest.advanceTimersByTime(20);
    for (let i = 0; i < 4; i += 1) await new Promise((resolve) => flush(() => resolve()));
  }
}
const realRefresh = useInventoryStore.getState().refreshMachine;
/** The list's read, without the ways around its stream. */
const refreshMachine = async (asked) => void pushedSummaryOrWait(asked).catch(() => undefined);
const known = useMachinesStore.getState().machines;
initAutoReconnect();
// The last one to hear it.
(await import('../../modules/ghostex-native/src')).GhostexNative.addListener('onConnectionState', ({ machineId, state }) => {
  heardOf = state === 'connected' ? currentSlot(machineId) : null;
});

let clock = Date.now();
const random = Math.random;
let nth = 0;
let machine;
beforeEach(() => {
  jest.useFakeTimers({ now: (clock += 60 * 60_000) });
  // The steps of the ladder without their spread.
  Math.random = () => 0.5;
  way = 'up';
  serverUp = true;
  tailscaleOn = true;
  sockets = [];
  useInventoryStore.setState({ refreshMachine });
});
afterEach(async () => {
  chatMachineLink(machine).unfollow('p', 's');
  closePushedList(machine.id);
  markManualDisconnect(machine.id);
  useInventoryStore.setState({ refreshMachine: realRefresh });
  useMachinesStore.setState({ machines: known });
  await advance(100);
  Math.random = random;
  jest.useRealTimers();
});

const connected = () => links.has(currentSlot(machine.id));
/** The connection native had ended, and it says so. */
const drops = () => {
  const slot = currentSlot(machine.id);
  links.clear();
  for (const listener of [...listeners]) listener({ machineId: slot, state: 'disconnected', errorCode: 'E_NOT_CONNECTED' });
};
const listThere = () => pushedSummary(machine) !== null;
const chatThere = () => chatMachineLink(machine).socketUp();

/** Every pause something waits out before it tries again: how it comes about, how long it still lasts, what ends with it. */
const pauses = [
  {
    name: 'the next step of the reconnect ladder',
    lasts: 3_000,
    begins: async () => {
      way = 'refuses';
      drops();
      await advance(8_000);
    },
    over: connected,
  },
  {
    name: 'the wait of a computer that did not answer its last dials',
    lasts: 20_000,
    begins: async () => {
      way = 'silent';
      drops();
      await advance(24_000);
    },
    over: connected,
  },
  {
    name: 'a dial that still runs into the network before',
    lasts: 3_000,
    begins: async () => {
      way = 'silent';
      drops();
      await advance(1_500);
    },
    // Native goes on asking a way that is gone.
    staysSilent: true,
    over: connected,
  },
  {
    name: 'the short ladder after gxserver said it stops',
    lasts: 1_500,
    machine: { transport: 'tailcat', host: 'tailcat-pc' },
    begins: async () => {
      drops();
      redialAfterServerStop(machine.id);
      await advance(500);
    },
    over: connected,
  },
  {
    name: 'Tailscale looked for every 5 s while it is off',
    lasts: 2_500,
    machine: { host: '100.64.0.5' },
    begins: async () => {
      tailscaleOn = false;
      drops();
      await advance(7_000);
    },
    over: connected,
  },
  {
    name: 'a recovery that waits for a list from the network before',
    lasts: 60_000,
    begins: async () => {
      useInventoryStore.setState({ refreshMachine: () => new Promise(() => undefined) });
      recoverConnections('back in front', undefined, 1_000);
      await advance(500);
      links.clear();
      useInventoryStore.setState({ refreshMachine });
    },
    over: connected,
  },
  {
    name: 'the pause of a sessions list that ended soon',
    lasts: 3_000,
    begins: async () => {
      // Twice: the first time in half a minute it is tried again at once.
      for (let i = 0; i < 2; i += 1) {
        void pushedSummaryOrWait(machine);
        await advance(300);
        sockets.findLast(({ url }) => url.includes('sessionsList'))?.close();
        await advance(100);
      }
    },
    reads: true,
    over: listThere,
  },
  {
    name: 'the pause of a chat that found no gxserver',
    lasts: 2_500,
    begins: async () => {
      serverUp = false;
      chatMachineLink(machine).follow('p', 's', 300, () => undefined);
      // Three sockets refused, then the computer says that no gxserver runs.
      await advance(2_500);
    },
    over: chatThere,
  },
];

for (const { name, lasts, machine: other, begins, staysSilent, reads, over } of pauses) {
  for (const told of [false, true]) {
    test(`${name}: ${told ? 'over as the network is back' : 'really there without a sign'}`, async () => {
      nth += 1;
      machine = { id: `back${nth}`, name: 'pc', host: '10.0.0.5', username: 'me', port: 22, ...other };
      useMachinesStore.setState({ machines: [...known, machine], selectedMachineId: machine.id });
      recoverConnections('app started', [machine.id]);
      await advance(4_000);
      expect(connected()).toBe(true);
      closePushedList(machine.id);
      await begins();
      expect(over()).toBe(false);
      if (told || !staysSilent) way = 'up';
      serverUp = true;
      tailscaleOn = true;
      if (told) recoverConnections('the network changed', undefined, null, true);
      const from = Date.now();
      while (Date.now() - from < (told ? 700 : lasts)) {
        if (reads && !told) void pushedSummaryOrWait(machine).catch(() => undefined);
        await advance(100);
      }
      expect(over()).toBe(told);
    });
  }
}

/** Connected for a while, and nothing told since. */
async function connectedFor() {
  nth += 1;
  machine = { id: `back${nth}`, name: 'pc', host: '10.0.0.5', username: 'me', port: 22 };
  useMachinesStore.setState({ machines: [...known, machine], selectedMachineId: machine.id });
  recoverConnections('app started', [machine.id]);
  await advance(4_000);
  expect(connected()).toBe(true);
  // The first connection is news too.
  expect(told.filter(({ id }) => id === machine.id).length).toBeGreaterThan(0);
  told = [];
}

test('a waiting message goes once the network is back and the connection was kept', async () => {
  await connectedFor();
  recoverConnections('the network changed', undefined, null, true);
  await advance(500);
  expect(told).toEqual([{ id: machine.id, port: portOf(currentSlot(machine.id)) }]);
});

test('a waiting message goes over the new connection, never before that one is in use', async () => {
  await connectedFor();
  const before = portOf(currentSlot(machine.id));
  // The old one is there and says nothing; the new one gets through.
  const old = currentSlot(machine.id);
  const { exec } = native;
  native.exec = (id, ...rest) => (id === old ? silence(id, 30_000) : exec(id, ...rest));
  try {
    recoverConnections('the network changed', undefined, null, true);
    await advance(15_000);
  } finally {
    native.exec = exec;
  }
  const now = portOf(currentSlot(machine.id));
  expect(now).not.toBe(before);
  expect(told.length).toBeGreaterThan(0);
  for (const { port } of told) expect(port).toBe(now);
});

test('a check because a request failed tells no message to go when the connection stays', async () => {
  await connectedFor();
  void ensureConnected(machine, { verify: true, reason: 'chat link: request failed' });
  await advance(2_000);
  // Nor one that only looks, without a sign that anything changed.
  recoverConnections('looked again', [machine.id]);
  await advance(2_000);
  expect(connected()).toBe(true);
  expect(told).toEqual([]);
});

for (const [name, other] of Object.entries({ 'only SSH': {}, 'only Easy Connect': { transport: 'tailcat', host: 'tailcat-pc' } })) {
  // A refused sign-in can be a connection that dropped, so a computer that signed in before is asked twice more.
  for (const [code, again] of [['E_HOST_KEY_MISMATCH', 1], ['E_AUTH_FAILED', 3]]) {
    test(`a computer with ${name} that answers ${code} is not dialled on by itself`, async () => {
      nth += 1;
      machine = { id: `back${nth}`, name: 'pc', host: '10.0.0.5', username: 'me', port: 22, ...other };
      useMachinesStore.setState({ machines: [...known, machine], selectedMachineId: machine.id });
      way = code;
      dials = 0;
      recoverConnections('app started', [machine.id]);
      await advance(90_000);
      expect(dials).toBe(1);

      way = 'up';
      await ensureOnceMore();
      way = code;
      dials = 0;
      drops();
      await advance(90_000);
      expect(connected()).toBe(false);
      expect(dials).toBe(again);
    });
  }
}

/** The person tapped Retry. */
async function ensureOnceMore() {
  void ensureConnected(machine).catch(() => undefined);
  await advance(4_000);
  expect(connected()).toBe(true);
}
