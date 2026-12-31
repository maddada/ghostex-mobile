// Run on its own: bun test src/remote/onlySlow.test.js. A slow connection must not count as a silent one.
import { afterAll, afterEach, beforeEach, expect, jest, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';
import { currentSlot, withConnectionSlots } from '../../modules/ghostex-native/src/connectionSlots';

const links = new Map();
/** What Tailscale does: `off` on this phone, `no sign-in` once it connected, `small only` (large packets vanish), `on`. */
let tailscale = 'off';
let largeAsked = 0;
/** How long 128 KB take over the link. */
let linkMs = 0;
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
  probeLane: () => true,
  isConnected: async (id) => links.has(id),
  isTailscaleConnected: async () => tailscale !== 'off',
  tailcatMachineClientKey: async () => 'nodekey:own',
  useTailcatMachineClientKey: async () => undefined,
  connect: async (id, { tailcatToken }) => {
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
    await answered(id, address, 300);
    return { localPort: 1 };
  },
  stopTailcatForward: end,
  exec: async (id, command, timeoutMs) => {
    const link = links.get(id);
    const large = command.startsWith('yes ');
    if (large) largeAsked += 1;
    if (link.route === 'tailscale' && large && tailscale === 'small only') link.dead = true;
    const fetches = Number(/head -c (\d+)/.exec(command)?.[1] ?? 0);
    const answersIn = Math.max(50 + (linkMs * fetches) / (128 * 1024), (link.answersAt ?? 0) - Date.now());
    // As native: a command without an answer in its time ends, however alive its connection is.
    await new Promise((resolve) => setTimeout(resolve, link.dead ? timeoutMs : Math.min(timeoutMs, answersIn)));
    if (link.dead || answersIn > timeoutMs) throw failure('E_TIMEOUT');
    // A closed connection delivers nothing any more.
    if (links.get(id) !== link) throw failure('E_NOT_CONNECTED');
    return { exitCode: 0, stdout: large ? 'x'.repeat(128 * 1024) : '__GHOSTEX_CONNECTED__', stderr: '' };
  },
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
  getEasyConnectAddresses: async () => encodeSavedAddresses({ fetchedAt: Date.now(), addresses, checked: true }),
}));
afterAll(() => {
  mock.module('react-native', () => reactNative);
  mock.module('../../modules/ghostex-native/src', () => realNative);
  mock.module('../machines/credentials', () => realCredentials);
});

const { ensureConnected } = await import('./connection');
const { beginLinkTransfer, linkTransferring } = await import('./linkActivity');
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
  linkMs = 0;
});
afterEach(() => {
  jest.useRealTimers();
  useMachinesStore.setState({ machines: before });
});

let nth = 0;
/** A computer with both routes that this phone may use. */
async function computer() {
  const id = `slow${(nth += 1)}`;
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

const { setActiveRoute } = await import('../machines/easyConnectRoute');
const { noteOperationStarted } = await import('./stallWatch');
const { withCommandChannel } = await import('./channelBudget');
const { noteLinkAnswer } = await import('./linkActivity');
/** The sessions list as the phone asks for it (`execRemoteCommand`). */
function loadList({ id }) {
  const list = { arrived: false };
  withCommandChannel(id, 20_000, () => noteLinkAnswer(id, native.exec(currentSlot(id), 'list', 20_000))).then(
    () => (list.arrived = true),
    () => undefined,
  );
  return list;
}

/** Connected over Tailscale, on a link where 128 KB take `fetchMs`; whatever is asked now is answered after `ms`. */
async function slowLink(ms, fetchMs) {
  tailscale = 'on';
  const machine = await computer();
  connect(machine);
  await advance(2_000);
  linkMs = fetchMs;
  largeAsked = 0;
  const link = linkOf(machine);
  link.answersAt = Date.now() + ms;
  return { machine, link };
}

test('CONTROL a request without an answer keeps the slow connection', async () => {
  const { machine, link } = await slowLink(4_000, 2_600);
  connect(machine, { verify: true, suspicion: 2_000, reason: 'a command got no answer' });
  await advance(20_000);
  expect(linkOf(machine)).toBe(link);
});

test('A opening a terminal while a list loads for 4 s keeps the slow connection', async () => {
  const { machine, link } = await slowLink(4_000, 2_600);
  loadList(machine);
  connect(machine, { verify: true, dialNow: true, reason: 'opening an agent terminal' });
  await advance(20_000);
  expect(linkOf(machine) === link).toBe(true);
});

test('A one whose check runs out after 5 s gets a second one beside it, and still brings its list', async () => {
  const { machine, link } = await slowLink(8_400, 2_600);
  const slot = currentSlot(machine.id);
  const list = loadList(machine);
  connect(machine, { verify: true, dialNow: true, reason: 'opening an agent terminal' });
  await advance(8_000);
  expect([linkOf(machine) === link, links.get(slot) === link, list.arrived]).toEqual([false, true, false]);
  await advance(1_000);
  expect(list.arrived).toBe(true);
});

test('B a picture of 3 MB at 2 Mbit/s keeps its connection until it is there, whichever is in use by then', async () => {
  const { machine, link } = await slowLink(12_600, 524);
  const slot = currentSlot(machine.id);
  const picture = beginLinkTransfer(machine.id, 60_000, 'file');
  connect(machine, { verify: true, suspicion: 1_000, reason: 'a chat request got no answer' });
  await advance(40_000);
  expect(links.get(slot) === link).toBe(true);
  picture(true);
  await advance(1_000);
  expect(links.has(slot)).toBe(linkOf(machine) === link);
});

test('a picture of 84 s keeps its connection while its pieces are seen to arrive, whatever else waits behind it', async () => {
  const { machine, link } = await slowLink(10_000_000, 2_600);
  const { size } = links;
  const picture = beginLinkTransfer(machine.id, 75_000, 'file');
  for (let second = 1; second <= 84; second += 1) {
    await advance(1_000);
    picture.came(48_000);
    if (second % 5 === 0)
      connect(machine, { verify: true, suspicion: 1_000, reason: 'a chat request got no answer' });
    // Not even a second connection was made, which would share the slow line.
    expect(links.size).toBe(size);
  }
  expect(linkOf(machine) === link).toBe(true);
  expect(linkTransferring(machine.id)).toBe(true);
  // Without further pieces it counts as ended.
  await advance(16_000);
  expect(linkTransferring(machine.id)).toBe(false);
});

test('a fresh dial never ends the Tailscale in use for a key that a connection before it holds', async () => {
  tailscale = 'off';
  const machine = await computer();
  connect(machine);
  await advance(30_000);
  const easyConnect = linkOf(machine);
  expect(easyConnect.route).toBe('easyConnect');
  // Still on its way when the phone goes back to Tailscale.
  const upload = beginLinkTransfer(machine.id, 120_000, 'nothing');
  tailscale = 'on';
  connect(machine, { reset: true, moveToTailscale: true, reason: 'moving back to Tailscale' });
  await advance(2_000);
  const inUse = linkOf(machine);
  expect(inUse.route).toBe('tailscale');
  expect([...links.values()]).toContain(easyConnect);
  connect(machine, { reset: true, reason: 'the chat kept reconnecting' });
  await advance(400);
  expect([...links.values()]).toContain(inUse);
  await advance(3_000);
  expect(linkOf(machine).route).toBe('tailscale');
  upload(true);
});

test('C with its route unknown, a fast Easy Connect takes over, and the list on the slow Tailscale still arrives', async () => {
  const { machine, link } = await slowLink(8_400, 0);
  setActiveRoute(machine.id, null);
  tailscale = 'no sign-in';
  const slot = currentSlot(machine.id);
  const list = loadList(machine);
  connect(machine, { verify: true, suspicion: 2_000, reason: 'a command got no answer' });
  await advance(6_000);
  expect(linkOf(machine) === link).toBe(false);
  expect(links.get(slot) === link).toBe(true);
  await advance(4_000);
  expect(list.arrived).toBe(true);
  expect(links.get(slot) === link).toBe(false);
});

test('a Tailscale that was only slow is not in doubt afterwards, nor given up again at its next silence', async () => {
  const { machine } = await slowLink(8_400, 0);
  tailscale = 'no sign-in';
  const list = loadList(machine);
  const suspicion = { verify: true, suspicion: 2_000, reason: 'a command got no answer' };
  connect(machine, suspicion);
  await advance(10_000);
  expect(linkOf(machine).route).toBe('easyConnect');
  expect(list.arrived).toBe(true);
  // The phone goes back as soon as Tailscale reaches the computer (routeMoveBack.ts).
  tailscale = 'on';
  largeAsked = 0;
  connect(machine, { reset: true, moveToTailscale: true, reason: 'moving back to Tailscale' });
  await advance(3_000);
  const back = linkOf(machine);
  expect(back.route).toBe('tailscale');
  expect(largeAsked).toBe(0);
  back.answersAt = Date.now() + 8_400;
  tailscale = 'no sign-in';
  const next = loadList(machine);
  connect(machine, suspicion);
  await advance(12_000);
  expect(next.arrived).toBe(true);
  expect(linkOf(machine) === back).toBe(true);
});

test('D Tailscale that has carried a large answer has nothing to prove after a short outage', async () => {
  const { machine, link } = await slowLink(0, 0);
  beginLinkTransfer(machine.id, 25_000)(true, 40_000);
  await advance(5_000);
  link.dead = true;
  connect(machine, { verify: true, reason: 'a command got no answer' });
  await advance(20_000);
  expect(linkOf(machine) === link).toBe(false);
  expect(largeAsked).toBe(0);
});

test('E a file that takes 20 s is not replaced as stuck', async () => {
  const id = 'stuck';
  const replaced = [];
  const replace = async (machineId) => void replaced.push(machineId);
  installStallWatch({
    check: () => new Promise((resolve) => setTimeout(() => resolve('stalled'), 8_000)),
    replace,
    replaceBeside: replace,
    suspect: () => undefined,
    mayRecover: () => true,
    plainShells: () => 0,
    offerReset: () => undefined,
  });
  // As `readRemoteFiles` does it.
  beginLinkTransfer(id, 60_000, 'file');
  noteOperationStarted(id);
  await advance(20_000);
  expect(replaced).toEqual([]);
});

test('E what still runs on a connection that opens nothing new arrives after its replacement', async () => {
  const { machine, link } = await slowLink(12_000, 100);
  const slot = currentSlot(machine.id);
  const list = loadList(machine);
  connect(machine, { verify: true, stuck: true, reason: 'the connection stopped opening channels' });
  await advance(5_000);
  expect(linkOf(machine) === link).toBe(false);
  expect(links.get(slot) === link).toBe(true);
  await advance(8_000);
  expect(list.arrived).toBe(true);
  expect(links.get(slot) === link).toBe(false);
});

test('an upload whose connection may be dead holds up the rest no longer than a silent one may last, and runs on', async () => {
  const { machine, link: dead } = await slowLink(10_000_000, 0);
  const slot = currentSlot(machine.id);
  installStallWatch({
    mayRecover: () => true,
    plainShells: () => 0,
    offerReset: () => undefined,
    check: () => new Promise(() => undefined),
    replace: async () => undefined,
    replaceBeside: async () => undefined,
    suspect: (_, reason, suspicion) => connect(machine, { verify: true, suspicion, reason }),
  });
  const upload = beginLinkTransfer(machine.id, 120_000, 'nothing');
  noteOperationStarted(machine.id);
  await advance(14_000);
  expect(linkOf(machine) === dead).toBe(true);
  await advance(5_000);
  expect(linkOf(machine) === dead).toBe(false);
  // It may be only slow, so the upload keeps its connection until it ends.
  await advance(5_000);
  expect(links.get(slot) === dead).toBe(true);
  upload(true);
  await advance(1_000);
  expect(links.has(slot)).toBe(false);
});

test('a dead connection with the only key ends once it is known to be stuck, though a dial already waits for that key', async () => {
  tailscale = 'off';
  const machine = await computer();
  connect(machine);
  await advance(30_000);
  const dead = linkOf(machine);
  expect(dead.route).toBe('easyConnect');
  dead.dead = true;
  connect(machine, { verify: true, suspicion: 2_000, reason: 'a command got no answer' });
  await advance(12_000);
  // A suspicion alone doesn't end it: it may only be slow.
  expect(linkOf(machine) === dead).toBe(true);
  connect(machine, { verify: true, stuck: true, reason: 'the connection stopped opening channels' });
  await advance(30_000);
  expect(linkOf(machine) !== undefined && linkOf(machine) !== dead).toBe(true);
});
