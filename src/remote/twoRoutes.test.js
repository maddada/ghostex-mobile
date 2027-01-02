// Run with bun test src/remote/twoRoutes.test.js. A computer added over Tailscale that also has Easy Connect, where it
// accepts one key, its own, which only the computer's first connection slot dials with. A made-up native SSH under the
// real dialling code.
import { afterAll, afterEach, beforeEach, expect, jest, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';
import { currentSlot, slotBusy, withConnectionSlots } from '../../modules/ghostex-native/src/connectionSlots';

const links = new Map();
/** What Tailscale does: `off` on this phone, `no sign-in` once it connected, `small only` (large packets vanish), `on`. */
let tailscale = 'off';
let largeAsked = 0;
/** How long 128 KB take over the link. */
let linkMs = 0;
/** The slots a tunnel was started in. */
const tunnels = [];
/** The slots a sign-in through Easy Connect was begun in. */
const signIns = [];
/** What ends the calls that got no answer yet, by slot. */
const calledOff = new Map();
const failure = (code) => Object.assign(new Error(code), { code });

/** Whether the computer also accepts the shared key, so a tunnel can come up beside the connection in use. */
let anyKey = false;
let terminals = 0;
/** The first relay is down, and the shared key, with which every other slot dials, is not answered. */
const answered = (id, address, ms) =>
  new Promise((resolve, reject) => {
    calledOff.set(id, [...(calledOff.get(id) ?? []), () => reject(failure('E_CANCELLED'))]);
    if (address === 'tc2' && (anyKey || !id.includes('#'))) setTimeout(resolve, ms);
  });
const end = async (id) => {
  for (const stop of calledOff.get(id) ?? []) stop();
  calledOff.delete(id);
};

/** The tunnels native has, and how long after it was asked it begins one: what is ended before that has not been there yet. */
const live = new Set();
let beginsAfterMs = 0;
const native = {
  addListener: () => ({ remove: () => undefined }),
  probeLane: () => true,
  isConnected: async (id) => links.has(id),
  isTailscaleConnected: async () => tailscale !== 'off',
  tailcatMachineClientKey: async () => 'nodekey:own',
  useTailcatMachineClientKey: async () => undefined,
  connect: async (id, { tailcatToken }) => {
    if (tailcatToken !== undefined) signIns.push(id);
    // Tailscale takes 600 ms, or never finishes.
    if (tailcatToken !== undefined) await answered(id, tailcatToken, 900);
    else await answered('', tailscale === 'no sign-in' ? '' : 'tc2', 600);
    links.set(id, { route: tailcatToken === undefined ? 'tailscale' : 'easyConnect', dead: false });
  },
  disconnect: async (id) => {
    links.delete(id);
    await end(id);
  },
  startTailcatForward: async (id, address) => {
    tunnels.push(id);
    if (beginsAfterMs > 0) await new Promise((resolve) => setTimeout(resolve, beginsAfterMs));
    live.add(id);
    // As the bridge: a relay that says nothing is given up after 20 s.
    const givenUp = new Promise((_, reject) => setTimeout(() => reject(failure('E_TIMEOUT')), 20_000));
    await Promise.race([answered(id, address, 300), givenUp]).catch((error) => {
      live.delete(id);
      throw error;
    });
    return { localPort: 1 };
  },
  stopTailcatForward: async (id) => {
    live.delete(id);
    await end(id);
  },
  exec: async (id, command, timeoutMs) => {
    const link = links.get(id);
    const large = command.startsWith('yes ');
    if (large) largeAsked += 1;
    if (link.route === 'tailscale' && large && tailscale === 'small only') link.dead = true;
    const fetches = Number(/head -c (\d+)/.exec(command)?.[1] ?? 0);
    const answersIn = Math.max(50 + (linkMs * fetches) / (128 * 1024), (link.answersAt ?? 0) - Date.now());
    await new Promise((resolve) => setTimeout(resolve, link.dead ? timeoutMs : answersIn));
    if (link.dead) throw failure('E_TIMEOUT');
    // A closed connection delivers nothing any more.
    if (links.get(id) !== link) throw failure('E_NOT_CONNECTED');
    return { exitCode: 0, stdout: large ? 'x'.repeat(128 * 1024) : '__GHOSTEX_CONNECTED__', stderr: '' };
  },
};

const realNative = { ...(await import('../../modules/ghostex-native/src')) };
const realCredentials = { ...(await import('../machines/credentials')) };
const channelPressure = { ...(await import('./channelPressure')) };
mock.module('./channelPressure', () => ({ ...channelPressure, terminalsOpen: () => terminals }));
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
  mock.module('./channelPressure', () => channelPressure);
});

const { ensureConnected } = await import('./connection');
const { beginLinkTransfer, noteLinkAnswer } = await import('./linkActivity');
const { installStallWatch } = await import('./stallWatch');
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

beforeEach(() => {
  jest.useFakeTimers();
  tunnels.length = 0;
  signIns.length = 0;
  live.clear();
  beginsAfterMs = 0;
  linkMs = 0;
  anyKey = false;
  terminals = 0;
});
afterEach(() => {
  jest.useRealTimers();
  useMachinesStore.setState({ machines: before });
});

let nth = 0;
/** A computer with both routes that this phone may use. */
async function computer() {
  const id = `both${(nth += 1)}`;
  const machine = { id, name: 'pc', host: '100.64.0.5', username: 'me', port: 22 };
  const record = { ...machine, easyConnectPairedAt: '2026-12-01T00:00:00Z' };
  useMachinesStore.setState({ machines: [...before, record] });
  noteEasyConnectOn(id, true);
  setFallbackChoice(id, 'yes');
  await saveRegistered((all) => ({ ...all, [id]: 'nodekey:own' }));
  return machine;
}
const connect = (machine, options) => void ensureConnected(machine, options).catch(() => undefined);
const linkOf = ({ id }) => links.get(currentSlot(id));

test('with its first relay down, a computer that accepts only its own key is reached over the second one', async () => {
  tailscale = 'off';
  const machine = await computer();
  connect(machine);
  await advance(12_000);
  expect(new Set(tunnels)).toEqual(new Set([machine.id]));
  expect(linkOf(machine)?.route).toBe('easyConnect');
});

test('a tunnel made ready while Tailscale was still connecting is ended, also when native begins it only after that', async () => {
  tailscale = 'on';
  beginsAfterMs = 200;
  const machine = await computer();
  connect(machine);
  // Asked for after 500 ms; Tailscale is there after 600.
  await advance(650);
  expect(linkOf(machine)?.route).toBe('tailscale');
  expect(tunnels.length).toBe(1);
  await advance(100);
  // Not begun, or not over yet: nothing else gets its slot and its key.
  expect(slotBusy(tunnels[0])).toBe(true);
  await advance(21_000);
  expect([...live]).toEqual([]);
  expect(slotBusy(tunnels[0])).toBe(false);
});

test('Easy Connect joins half a second after Tailscale, not before, and Tailscale is used when it connects first', async () => {
  tailscale = 'on';
  const machine = await computer();
  connect(machine);
  await advance(450);
  expect([tunnels, signIns]).toEqual([[], []]);
  await advance(100);
  expect([tunnels.length, signIns.length]).toEqual([1, 1]);
  await advance(1_500);
  expect(linkOf(machine)?.route).toBe('tailscale');
  expect([...live]).toEqual([]);
});

test('Easy Connect takes over after the head start while Tailscale has connected but does not finish the sign-in', async () => {
  tailscale = 'no sign-in';
  const machine = await computer();
  connect(machine);
  await advance(1_900);
  expect(linkOf(machine)).toBe(undefined);
  // 0.5 s head start, 0.6 s for the first relay, which is down, and the second one.
  await advance(5_000);
  expect(linkOf(machine)?.route).toBe('easyConnect');
});

test('Tailscale that signs in but carries no large answer gives way to Easy Connect until it carries one', async () => {
  tailscale = 'small only';
  const machine = await computer();
  connect(machine);
  await advance(2_000);
  expect(linkOf(machine)?.route).toBe('tailscale');
  // The sessions list, or a chat, never comes, nor does anything after it.
  linkOf(machine).dead = true;
  connect(machine, { verify: true, reason: 'a command got no answer' });
  await advance(20_000);
  expect(linkOf(machine)?.route).toBe('easyConnect');
  const back = { reset: true, moveToTailscale: true, reason: 'moving back to Tailscale' };
  connect(machine, back);
  await advance(10_000);
  expect(linkOf(machine)?.route).toBe('easyConnect');
  tailscale = 'on';
  connect(machine, back);
  await advance(2_000);
  expect(linkOf(machine)?.route).toBe('tailscale');
});

test.each([
  ['at 400 kbit/s, behind a list of 418 KB', 8_400, 2_600],
  ['at 300 ms, before a new connection is up', 500, 1_800],
  // Lost three times and sent again after 0.5, 1 and 2 s.
  ['at 300 ms with 5% loss', 3_800, 1_800],
])('Tailscale that is only slow, %s, keeps its connection and does not count as silent', async (_what, ms, fetchMs) => {
  tailscale = 'on';
  linkMs = fetchMs;
  const machine = await computer();
  connect(machine);
  await advance(2_000);
  const link = linkOf(machine);
  link.answersAt = Date.now() + ms;
  connect(machine, { verify: true, suspicion: 2_000, reason: 'a command got no answer' });
  await advance(20_000);
  expect(linkOf(machine)).toBe(link);
  // The next connection over Tailscale has nothing to prove.
  links.clear();
  largeAsked = 0;
  connect(machine);
  await advance(2_000);
  expect(linkOf(machine)?.route).toBe('tailscale');
  expect(largeAsked).toBe(0);
});

test('where Easy Connect was not allowed, Tailscale has nothing to prove and no tunnel is started', async () => {
  tailscale = 'small only';
  const machine = await computer();
  setFallbackChoice(machine.id, 'no');
  connect(machine);
  await advance(2_000);
  linkOf(machine).dead = true;
  largeAsked = 0;
  connect(machine, { verify: true, reason: 'a command got no answer' });
  await advance(20_000);
  expect(linkOf(machine)).toEqual({ route: 'tailscale', dead: false });
  expect(largeAsked).toBe(0);
  expect(tunnels).toEqual([]);
});

test('a list still loading over a slow Tailscale arrives, also when a fast Easy Connect takes over meanwhile', async () => {
  tailscale = 'on';
  const machine = await computer();
  connect(machine);
  await advance(2_000);
  const link = linkOf(machine);
  // 418 KB at 400 kbit/s, and a new connection over Tailscale is as slow.
  link.answersAt = Date.now() + 8_400;
  tailscale = 'no sign-in';
  const slot = currentSlot(machine.id);
  let arrived = false;
  void noteLinkAnswer(machine.id, native.exec(slot, 'list', 20_000)).then(() => (arrived = true));
  connect(machine, { verify: true, suspicion: 2_000, reason: 'a command got no answer' });
  await advance(6_000);
  expect(linkOf(machine).route).toBe('easyConnect');
  expect(links.get(slot)).toBe(link);
  await advance(4_000);
  expect(arrived).toBe(true);
  expect(links.get(slot)).not.toBe(link);
});

test('a chat that waits 15 seconds for its answer has the connection asked, and only one that says nothing is suspect', async () => {
  const [asked, suspected] = [[], []];
  installStallWatch({
    check: (id) => (asked.push(id), id === 'stopped session' ? Promise.resolve('answered') : new Promise(() => undefined)),
    suspect: (id) => suspected.push(id),
    mayRecover: () => true,
    plainShells: () => 0,
  });
  beginLinkTransfer('stopped session', 25_000);
  beginLinkTransfer('stalled', 25_000);
  beginLinkTransfer('upload', 60_000, 'nothing');
  await advance(14_000);
  expect(asked).toEqual([]);
  await advance(60_000);
  expect(asked).toEqual(['stopped session', 'stalled']);
  expect(suspected).toEqual(['stalled']);
});

/**
 * Another network, where Tailscale follows only after `followsMs` and Easy Connect is there after 4.5 s (its first relay is
 * down); which way is used then.
 */
async function onAnotherNetwork(followsMs) {
  tailscale = 'on';
  anyKey = true;
  const machine = await computer();
  connect(machine);
  await advance(1_500);
  const old = linkOf(machine);
  expect(old.route).toBe('tailscale');
  await advance(20_000);
  old.answersAt = Date.now() + followsMs;
  tailscale = 'no sign-in';
  connect(machine, { verify: true, networkChanged: true, reason: 'another network' });
  await advance(followsMs + 1_000);
  return { kept: linkOf(machine) === old, route: linkOf(machine)?.route };
}

test('on another network Easy Connect is used when it is there before Tailscale has followed', async () => {
  expect(await onAnotherNetwork(6_000)).toEqual({ kept: false, route: 'easyConnect' });
});

test('but an open terminal gives the old connection time to answer, and none that never does', async () => {
  terminals = 1;
  expect(await onAnotherNetwork(6_000)).toEqual({ kept: true, route: 'tailscale' });
  expect(await onAnotherNetwork(25_000)).toEqual({ kept: false, route: 'easyConnect' });
});
