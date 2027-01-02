// Run on its own: bun test src/remote/onlySlowBuild.test.js. The same made-up phone as a 15.2 build, which sees bytes come in.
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
  netFeatures: () => ['linkPing'],
  pingConnection: async (id) => {
    const link = links.get(id);
    await new Promise((resolve) => setTimeout(resolve, Math.max(50, (link.answersAt ?? 0) - Date.now())));
    return 50;
  },
  linkStats: async (id) => {
    const link = links.get(id);
    if (!link) return null;
    const last = link.flows || Date.now() >= (link.answersAt ?? 0) ? Date.now() : link.lastByteAt;
    return { rttMs: 300, silentMs: Date.now() - last, bytesIn: 0, bytesOut: 0 };
  },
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
    await new Promise((resolve) => setTimeout(resolve, link.dead ? timeoutMs : answersIn));
    if (link.dead) throw failure('E_TIMEOUT');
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
  getEasyConnectAddresses: async () => encodeSavedAddresses({ fetchedAt: Date.now(), addresses }),
}));
afterAll(() => {
  mock.module('react-native', () => reactNative);
  mock.module('../../modules/ghostex-native/src', () => realNative);
  mock.module('../machines/credentials', () => realCredentials);
});

const { ensureConnected } = await import('./connection');
const { noteLinkAnswer } = await import('./linkActivity');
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
  const id = `slowBuild${(nth += 1)}`;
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

/** Whether the connection is still in use after 20 s, and whether the list asked over it came. */
async function ask152(ms, flows) {
  tailscale = 'on';
  const machine = await computer();
  connect(machine);
  await advance(2_000);
  linkMs = 1_800;
  const link = linkOf(machine);
  Object.assign(link, { answersAt: Date.now() + ms, lastByteAt: Date.now() - 2_000, flows });
  let arrived = false;
  void noteLinkAnswer(machine.id, native.exec(currentSlot(machine.id), 'list', 20_000)).then(() => (arrived = true));
  connect(machine, { verify: true, suspicion: 2_000, reason: 'a command got no answer' });
  await advance(20_000);
  return { kept: linkOf(machine) === link, arrived };
}
test('CONTROL 15.2: a list still coming in keeps its connection', async () => {
  expect(await ask152(8_400, true)).toEqual({ kept: true, arrived: true });
});
test('F 15.2: a list held up by 300 ms with 5% loss, sent again after 0.5, 1 and 2 s, still arrives', async () => {
  expect((await ask152(3_800, false)).arrived).toBe(true);
});
