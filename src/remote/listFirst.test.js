// Run with bun test src/remote/listFirst.test.js. A computer saved with Tailscale that also has Easy Connect: whether its
// list may go through the tunnel before SSH has checked it. A made-up native of the 15.2 app build under the real dialling,
// port and endpoint code: the tunnel is up after 900 ms, SSH through it 1300 ms later.
import { afterAll, afterEach, beforeEach, expect, jest, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';
import { withConnectionSlots } from '../../modules/ghostex-native/src/connectionSlots';

const GXSERVER = 58744;
const features = ['dialReport', 'cancelDial', 'sideDial', 'tunnelRace', 'openForward', 'linkPing', 'linkSilent', 'tunnelRepair', 'networkKind', 'keepOld'];
const listeners = new Set();
const say = (machineId, state) => listeners.forEach((listener) => listener({ machineId, state }));
const after = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failure = (code) => Object.assign(new Error(code), { code });

/** What the phone says of Tailscale: on, off, or null when it can't tell. */
let tailscaleOn = false;
/** How SSH through the tunnel ends, and when. */
let refuses = null;
let sshMs = 1_300;
let links = new Map();
/** By computer: when its tunnel is up. */
let tunnels = new Map();
let calls = [];
let port = 50_000;
/** What calls off the dials that run, by connection. */
const calledOff = new Map();

const native = {
  netFeatures: () => features,
  addListener: (name, listener) => {
    if (name === 'onConnectionState') listeners.add(listener);
    return { remove: () => undefined };
  },
  isConnected: async (id) => links.has(id),
  isTailscaleConnected: async () => {
    if (tailscaleOn === null) throw new Error('this phone can not tell');
    return tailscaleOn;
  },
  tailcatMachineClientKey: async () => 'nodekey:own',
  useTailcatMachineClientKey: async () => undefined,
  connect: async (id, { tailcatToken, dialFor }) => {
    const route = tailcatToken === undefined ? 'tailscale' : 'easyConnect';
    calls.push(`dial ${route}`);
    const off = new Promise((_, reject) => calledOff.set(id, () => reject(failure('E_CANCELLED'))));
    if (route === 'easyConnect') {
      const up = after(900);
      tunnels.set(dialFor ?? id, up);
      await Promise.race([up.then(() => after(sshMs)), off]);
      if (refuses !== null) throw failure(refuses);
    } else await Promise.race([after(600), off]);
    links.set(id, { route });
    // As both apps do: said before the call is answered.
    if (dialFor === undefined) say(id, 'connected');
  },
  switchConnection: async (dial, id) => {
    links.set(id, links.get(dial));
    links.delete(dial);
    say(id, 'connected');
  },
  disconnect: async (id) => {
    links.delete(id);
    calledOff.get(id)?.();
  },
  startPortForward: async (id) => {
    if (!links.has(id)) throw failure('E_NOT_CONNECTED');
    calls.push('over SSH');
    return { localPort: 1 };
  },
  listPortForwards: async () => [],
  openTailcatPort: async (id) => {
    if (!tunnels.has(id)) throw failure('E_UNREACHABLE');
    await tunnels.get(id);
    calls.push('through the tunnel');
    return { localPort: (port += 1) };
  },
  startTailcatForward: async () => ({ localPort: 2 }),
  stopTailcatForward: async (id) => {
    calls.push('tunnel ended');
    tunnels.delete(id);
  },
  dialReport: async () => ({ steps: [], totalMs: 1, tunnelAddress: 0 }),
  pingConnection: async () => 50,
  linkStats: async () => ({ rttMs: 50, silentMs: 0, bytesIn: 0, bytesOut: 0 }),
  exec: async (_id, command) => ({
    exitCode: 0,
    stdout: command.includes('server endpoint')
      ? JSON.stringify(endpoint)
      : command.includes('__GHOSTEX_POSIX__')
        ? '__GHOSTEX_POSIX__Linux'
        : '__GHOSTEX_CONNECTED__',
    stderr: '',
  }),
};

const [realNative, realCredentials, realNetFeatures, realStorage] = [
  { ...(await import('../../modules/ghostex-native/src')) },
  { ...(await import('../machines/credentials')) },
  { ...(await import('./netFeatures')) },
  { ...(await import('@react-native-async-storage/async-storage')) },
];
const { encodeSavedAddresses } = await import('../machines/easyConnectAddresses');
/** The saved list, as text: with its mark, or without one. */
const list = (checked) =>
  encodeSavedAddresses({
    fetchedAt: Date.now(),
    addresses: ['tc1', 'tc2'].map((address) => ({ address, relay: `${address}.example`, kind: 'ghostex' })),
    ...(checked ? { checked: true } : {}),
  });
let saved = list(true);
let pairedAddress = null;
const endpoint = { port: GXSERVER, protocolVersion: 1, capabilities: ['sessionsListStream'], version: '15.2.0' };
const kept = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`first${index}`, endpoint]));
mock.module('react-native', () => ({ ...reactNative, AppState: { currentState: 'active', addEventListener: () => ({}) } }));
mock.module('../../modules/ghostex-native/src', () => ({ ...realNative, GhostexNative: withConnectionSlots(native) }));
mock.module('./netFeatures', () => ({ ...realNetFeatures, hasNetFeature: (feature) => features.includes(feature) }));
mock.module('../machines/credentials', () => ({
  ...realCredentials,
  resolveSshConfig: async ({ host }) => ({ host, port: 22, username: 'me', password: 'x' }),
  getEasyConnectSshKey: async () => 'key',
  getTailcatToken: async () => pairedAddress,
  getEasyConnectAddresses: async () => saved,
  setEasyConnectAddresses: async (_id, text) => void (saved = text),
  getDeviceApiToken: async () => 'token',
  getDeviceTokenExpiresAt: async () => null,
}));
const realFetch = globalThis.fetch;
/** What gxserver was asked, by phone port. */
let requests = [];
globalThis.fetch = async (url) => {
  const { port: phonePort, pathname } = new URL(url);
  requests.push({ port: Number(phonePort), path: pathname });
  return new Response(JSON.stringify({ ok: true, product: 'gxserver', port: GXSERVER, protocolVersion: 1, version: '15.2.0', result: { addresses: [] } }));
};
const realWebSocket = globalThis.WebSocket;
let sockets = [];
globalThis.WebSocket = class {
  constructor(url) {
    this.port = Number(new URL(url).port);
    this.stream = new URL(url).searchParams.get('stream');
    sockets.push(this);
    setTimeout(() => this.closed || this.onopen?.(), 10);
  }
  send() {}
  close() {
    this.closed = true;
  }
};
afterAll(() => {
  mock.module('react-native', () => reactNative);
  mock.module('../../modules/ghostex-native/src', () => realNative);
  mock.module('../machines/credentials', () => realCredentials);
  mock.module('./netFeatures', () => realNetFeatures);
  mock.module('@react-native-async-storage/async-storage', () => realStorage);
  globalThis.fetch = realFetch;
  globalThis.WebSocket = realWebSocket;
  mock.module('../chat/rust/serverEndpoint', () => realEndpoint);
  mock.module('../chat/rust/machine-link', () => realLink);
});

const { ensureConnected } = await import('./connection');
const { aheadOfSsh, gxserverPort, isDirectPort } = await import('./gxserverPort');
const { letListGoFirst } = await import('./listFirst');
const { saveEasyConnectAddresses } = await import('../machines/easyConnectDial');
const { useMachinesStore } = await import('../machines/store');
const { getActiveRoute, noteEasyConnectOn, setFallbackChoice } = await import('../machines/easyConnectRoute');
const { saveRegistered } = await import('../machines/easyConnectLinkKeyState');
// An instance of its own, which reads the endpoints kept from the last run.
const storage = { getItem: async (key) => (key === 'serverEndpoint.cache.v1' ? JSON.stringify(kept) : null), setItem: async () => undefined, removeItem: async () => undefined, multiGet: async (keys) => keys.map((key) => [key, key === 'serverEndpoint.cache.v1' ? JSON.stringify(kept) : null]) };
mock.module('@react-native-async-storage/async-storage', () => ({ ...realStorage, ...storage, default: { ...realStorage.default, ...storage } }));
const realEndpoint = { ...(await import('../chat/rust/serverEndpoint')) };
const realLink = { ...(await import('../chat/rust/machine-link')) };
const ownEndpoint = { ...(await import('../chat/rust/serverEndpoint?listFirst')) };
const { tryFastPathServerEndpoint } = ownEndpoint;
mock.module('../chat/rust/serverEndpoint', () => ownEndpoint);
const ownLink = { ...(await import('../chat/rust/machine-link?listFirst')) };
mock.module('../chat/rust/machine-link', () => ownLink);
const { closePushedList, pushedSummary } = await import('../inventory/summaryStream?listFirst');
const flush = globalThis.setImmediate;
const before = useMachinesStore.getState().machines;

async function advance(ms) {
  for (let passed = 0; passed < ms; passed += 25) {
    jest.advanceTimersByTime(25);
    await new Promise((resolve) => flush(() => resolve()));
  }
}

beforeEach(() => {
  jest.useFakeTimers();
  tailscaleOn = false;
  refuses = null;
  sshMs = 1_300;
  links = new Map();
  tunnels = new Map();
  calls = [];
  saved = list(true);
  pairedAddress = null;
  requests = [];
  sockets = [];
});
afterEach(() => {
  jest.useRealTimers();
  useMachinesStore.setState({ machines: before });
});

let nth = -1;
/** A computer saved with Tailscale, whose Easy Connect the person said yes to and which says it is on there. */
async function computer({ yes = 'person', on = true, host = '100.64.0.5' } = {}) {
  const id = `first${(nth += 1)}`;
  const machine = { id, name: 'pc', host, username: 'me', port: 22 };
  useMachinesStore.setState({ machines: [...before, { ...machine, easyConnectPairedAt: '2026-12-01T00:00:00Z' }] });
  noteEasyConnectOn(id, on);
  if (yes) setFallbackChoice(id, 'yes', yes);
  await saveRegistered((all) => ({ ...all, [id]: 'nodekey:own' }));
  return machine;
}

/** Asks for the port as the list does, at the start of an attempt. */
function ask(machine) {
  const startedAt = Date.now();
  const asked = { port: null, afterMs: null, error: null };
  void gxserverPort(machine, GXSERVER).then(
    (localPort) => Object.assign(asked, { port: localPort, afterMs: Date.now() - startedAt }),
    (error) => (asked.error = error),
  );
  return asked;
}

// Stays first: once another test has asked for a port of such a computer, a listener covers up what this one is about.
test('a computer that gets Easy Connect during the run was connected before, so SSH goes first there too', async () => {
  const id = `first${(nth += 1)}`;
  const machine = { id, name: 'pc', host: '100.64.0.5', username: 'me', port: 22 };
  useMachinesStore.setState({ machines: [...before, machine] });
  tailscaleOn = true;
  ask(machine);
  await advance(4_000);
  useMachinesStore.setState({ machines: [...before, { ...machine, easyConnectPairedAt: '2026-12-01T00:00:00Z' }] });
  noteEasyConnectOn(id, true);
  setFallbackChoice(id, 'yes', 'person');
  await saveRegistered((all) => ({ ...all, [id]: 'nodekey:own' }));
  links.clear();
  say(id, 'disconnected');
  tailscaleOn = false;
  await advance(50);
  calls = [];
  ask(machine);
  await advance(5_100);
  expect(calls).not.toContain('through the tunnel');
});

test('with Tailscale off, the list goes through the tunnel as soon as that is up, and stays there once SSH has checked the computer', async () => {
  const machine = await computer();
  const asked = ask(machine);
  const fast = tryFastPathServerEndpoint(machine);
  await advance(1_100);
  expect(asked.port).toBeGreaterThan(50_000);
  expect(aheadOfSsh(machine.id)).toBe(true);
  let confirmed = null;
  void (await fast).confirmed.then((answer) => (confirmed = answer));
  await advance(500);
  expect(confirmed).toBe(null);
  await advance(2_500);
  expect(confirmed).toBe(true);
  expect(getActiveRoute(machine.id)).toBe('easyConnect');
  expect(aheadOfSsh(machine.id)).toBe(false);
  expect(isDirectPort(machine.id, asked.port)).toBe(true);
  expect(calls.filter((call) => call !== 'dial easyConnect')).toEqual(['through the tunnel']);
});

/** What each of these computers has to have in common: SSH goes first, and nothing is asked before it is there. */
async function sshFirst(machine) {
  const asked = ask(machine);
  await advance(1_100);
  expect(aheadOfSsh(machine.id)).toBe(false);
  await advance(6_000);
  expect(calls).not.toContain('through the tunnel');
  return asked;
}

test('a key that did not come from the computer itself goes no further than SSH', async () => {
  saved = list(false);
  expect((await sshFirst(await computer())).port).toBe(1);
});

test('an address the computer was paired with, which the marked list leaves out, keeps SSH first', async () => {
  pairedAddress = 'tc9';
  expect((await sshFirst(await computer())).port).toBe(1);
});

test('without a yes to Easy Connect nothing goes through it', async () => {
  await sshFirst(await computer({ yes: false }));
  expect(calls.filter((call) => call !== 'tunnel ended')).toEqual([]);
});

test('a yes that came with an entry another computer had named dials Easy Connect, with SSH first', async () => {
  const machine = await computer({ yes: 'other' });
  expect((await sshFirst(machine)).port).toBe(1);
  expect(getActiveRoute(machine.id)).toBe('easyConnect');
});

test('with Easy Connect off at the computer nothing goes through it', async () => {
  await sshFirst(await computer({ on: false }));
  expect(calls.filter((call) => call !== 'tunnel ended')).toEqual([]);
});

test('with Tailscale on, SSH goes first', async () => {
  tailscaleOn = true;
  expect((await sshFirst(await computer())).port).toBe(1);
});

test('where the phone can not tell whether Tailscale is on, SSH goes first', async () => {
  tailscaleOn = null;
  expect((await sshFirst(await computer())).port).toBe(1);
});

test('a computer at a home network address can answer beside the tunnel, so SSH goes first', async () => {
  expect((await sshFirst(await computer({ host: '192.168.1.5' }))).port).toBe(1);
});

test('an app build without side dials keeps SSH first', async () => {
  // Another object is another app build to `hasSideDials`.
  const facade = withConnectionSlots({ ...native, netFeatures: () => [] });
  mock.module('../../modules/ghostex-native/src', () => ({ ...realNative, GhostexNative: facade }));
  try {
    await sshFirst(await computer());
  } finally {
    mock.module('../../modules/ghostex-native/src', () => ({ ...realNative, GhostexNative: withConnectionSlots(native) }));
  }
});

for (const code of ['E_HOST_KEY_MISMATCH', 'E_AUTH_FAILED', 'E_TIMEOUT']) {
  test(`an SSH check that fails (${code}) ends the tunnel, and nothing more is asked through it`, async () => {
    refuses = code;
    const machine = await computer();
    const fast = tryFastPathServerEndpoint(machine);
    await advance(1_200);
    const { localPort, confirmed } = await fast;
    expect(isDirectPort(machine.id, localPort)).toBe(true);
    await advance(2_000);
    expect(await confirmed).toBe(false);
    expect(isDirectPort(machine.id, localPort)).toBe(false);
    expect(calls).toContain('tunnel ended');
    calls = [];
    refuses = null;
    ask(machine);
    await advance(1_100);
    expect(calls).not.toContain('through the tunnel');
  });
}

test('an SSH check that takes longer than 5 s ends what went first, and SSH goes on', async () => {
  sshMs = 9_000;
  const machine = await computer();
  const fast = tryFastPathServerEndpoint(machine);
  await advance(1_200);
  const { localPort, confirmed } = await fast;
  await advance(5_100);
  expect(await confirmed).toBe(false);
  expect(isDirectPort(machine.id, localPort)).toBe(false);
  expect(calls).not.toContain('tunnel ended');
});

test('Tailscale that comes on while SSH still signs in ends what went first', async () => {
  const machine = await computer();
  const fast = tryFastPathServerEndpoint(machine);
  await advance(1_200);
  const { localPort, confirmed } = await fast;
  expect(isDirectPort(machine.id, localPort)).toBe(true);
  tailscaleOn = true;
  await advance(600);
  expect(links.size).toBe(0);
  expect(await confirmed).toBe(false);
  expect(isDirectPort(machine.id, localPort)).toBe(false);
  expect(calls).not.toContain('tunnel ended');
});

test('SSH that came another way than the tunnel has not checked the computer behind it', async () => {
  sshMs = 9_000;
  // The direct way joins after 2 s, so the list may not go first here: allowed by hand, as if that had been decided wrongly.
  const machine = await computer({ host: '192.168.1.5' });
  const fast = tryFastPathServerEndpoint(machine);
  await advance(50);
  letListGoFirst(machine.id);
  await advance(1_100);
  const { localPort, confirmed } = await fast;
  expect(isDirectPort(machine.id, localPort)).toBe(true);
  await advance(2_000);
  expect(getActiveRoute(machine.id)).toBe('tailscale');
  expect(await confirmed).toBe(false);
  expect(isDirectPort(machine.id, localPort)).toBe(false);
  expect(ask(machine)).toBeDefined();
  await advance(50);
  expect(calls.at(-1)).toBe('over SSH');
});

test('a list that another computer named gets no mark, one from the computer itself does', async () => {
  const machine = await computer();
  const named = [{ address: 'tc1', relay: 'one', kind: 'ghostex' }];
  await saveEasyConnectAddresses(machine.id, named, null, 'computer');
  expect(JSON.parse(saved).checked).toBe(true);
  await saveEasyConnectAddresses(machine.id, named, null, 'other');
  expect(JSON.parse(saved).checked).toBeUndefined();
  expect((await sshFirst(machine)).port).toBe(1);
});

for (const asksFirst of [true, false]) {
  const how = asksFirst ? '' : ', also when nobody asked for the list during the first one';
  test(`only the first connect of a run lets the list go first${how}`, async () => {
    const machine = await computer();
    if (asksFirst) ask(machine);
    else void ensureConnected(machine);
    await advance(4_000);
    expect(getActiveRoute(machine.id)).toBe('easyConnect');
    links.clear();
    say(machine.id, 'disconnected');
    await advance(50);
    calls = [];
    const again = ask(machine);
    await advance(5_000);
    expect(calls).not.toContain('through the tunnel');
    expect(again.port).toBe(1);
  });
}

test('asked for only after SSH came through the tunnel, the port goes over SSH and nothing counts as unchecked', async () => {
  const machine = await computer();
  void ensureConnected(machine);
  await advance(4_000);
  const asked = ask(machine);
  await advance(100);
  expect(asked.port).toBe(1);
  expect(aheadOfSsh(machine.id)).toBe(false);
});

test('what one attempt was allowed does not open a port in the next one before that has decided', async () => {
  const machine = await computer();
  void ensureConnected(machine).catch(() => undefined);
  // Its tunnel is up, SSH still signs in, and nobody has asked for the list. Then Tailscale comes on and the person retries.
  await advance(1_000);
  tailscaleOn = true;
  calls = [];
  void ensureConnected(machine, { reset: true });
  const asked = ask(machine);
  await advance(4_000);
  expect(calls).not.toContain('through the tunnel');
  expect(asked.port).toBe(1);
});

test('a dial that replaces the connection does not let the list go first either', async () => {
  const machine = await computer();
  void ensureConnected(machine);
  await advance(4_000);
  void ensureConnected(machine, { reset: true });
  const asked = ask(machine);
  await advance(5_000);
  expect(calls).not.toContain('through the tunnel');
  expect(asked.port).toBe(1);
});

test('a computer that was connected before this attempt keeps SSH first', async () => {
  const machine = await computer();
  // As after a restart of the script on the iPhone: nobody has heard it connect.
  links.set(machine.id, { route: 'easyConnect' });
  void ensureConnected(machine);
  await advance(100);
  void ensureConnected(machine, { reset: true });
  const asked = ask(machine);
  await advance(5_000);
  expect(calls).not.toContain('through the tunnel');
  expect(asked.port).toBe(1);
});

/** The list's stream and an open chat, as the app has them, both through the tunnel before SSH is there. */
async function listAndChat(machine) {
  const chats = ownLink.chatMachineLink(machine);
  pushedSummary(machine);
  chats.follow('P', 'S', 300, () => undefined);
  await advance(1_200);
  const ahead = sockets.map(({ port: phonePort }) => phonePort);
  expect(ahead.length).toBe(2);
  for (const phonePort of ahead) expect(isDirectPort(machine.id, phonePort)).toBe(true);
  return {
    before: [...sockets],
    end: () => {
      chats.unfollow('P', 'S');
      closePushedList(machine.id);
    },
  };
}

test('the list and the open chat move to SSH that came another way, and nothing more is asked through the tunnel', async () => {
  sshMs = 9_000;
  // Due for its usual refresh: what the computer answers then gets the mark, so it has to be the checked one.
  saved = JSON.stringify({ ...JSON.parse(saved), fetchedAt: 0 });
  const machine = await computer({ host: '192.168.1.5' });
  // Allowed by hand once the attempt has decided otherwise.
  void ensureConnected(machine);
  await advance(50);
  letListGoFirst(machine.id);
  const { before, end } = await listAndChat(machine);
  await advance(1_300);
  expect(getActiveRoute(machine.id)).not.toBe('tailscale');
  requests = [];
  await advance(500);
  expect(getActiveRoute(machine.id)).toBe('tailscale');
  expect(before.map(({ closed }) => closed)).toEqual([true, true]);
  expect(sockets.filter(({ closed }) => !closed).map(({ port: phonePort }) => phonePort)).toEqual([1, 1]);
  await advance(8_000);
  expect(requests.map(({ path }) => path)).toContain('/api/easyConnectAddresses');
  expect(requests.filter(({ port: phonePort }) => phonePort !== 1)).toEqual([]);
  end();
});

test('the list and the open chat stay on the tunnel once SSH came through it', async () => {
  const machine = await computer();
  const { before, end } = await listAndChat(machine);
  await advance(6_000);
  expect(getActiveRoute(machine.id)).toBe('easyConnect');
  expect(before.map(({ closed }) => closed === true)).toEqual([false, false]);
  expect(sockets.length).toBe(2);
  end();
});

test('what is not the list or a chat waits until SSH has checked the computer', async () => {
  const machine = await computer();
  const { end } = await listAndChat(machine);
  requests = [];
  const link = ownLink.chatMachineLink(machine);
  void link.rpc('easyConnectAddresses', {}, 5_000);
  let port = null;
  void link.gxserverLink().then((answer) => (port = answer?.localPort));
  await advance(500);
  expect([requests, port]).toEqual([[], null]);
  await advance(2_000);
  expect(requests.map(({ path }) => path)).toContain('/api/easyConnectAddresses');
  expect(port).toBeGreaterThan(50_000);
  end();
});
