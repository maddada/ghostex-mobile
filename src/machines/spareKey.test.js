// Run with bun test src/machines/spareKey.test.js. A computer added over Tailscale that is reached through Easy Connect:
// this phone registers a second key there, and moves to another network. A made-up native part and computer under the real
// dialling code.
import { afterAll, afterEach, beforeEach, expect, jest, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';
import { currentSlot, withConnectionSlots } from '../../modules/ghostex-native/src/connectionSlots';

const links = new Map();
/** What the computer accepts, and which key each slot's tunnel dials with (the phone's shared one without an entry). */
let accepted = new Set();
const keyOf = new Map();
const tunnels = [];
const ended = [];
const calledOff = new Map();
const failure = (code) => Object.assign(new Error(code), { code });

const answered = (id, ms) =>
  new Promise((resolve, reject) => {
    calledOff.set(id, [...(calledOff.get(id) ?? []), () => reject(failure('E_CANCELLED'))]);
    if (accepted.has(keyOf.get(id) ?? 'nodekey:shared')) setTimeout(resolve, ms);
    // As the bridge gives up a computer that says nothing.
    else setTimeout(() => reject(failure('E_TIMEOUT')), 20_000);
  });
const end = async (id) => {
  for (const stop of calledOff.get(id) ?? []) stop();
  calledOff.delete(id);
};
const native = {
  addListener: () => ({ remove: () => undefined }),
  probeLane: () => true,
  isConnected: async (id) => links.has(id),
  isTailscaleConnected: async () => false,
  tailcatMachineClientKey: async (id) => `nodekey:${id}`,
  useTailcatMachineClientKey: async (id, own) => void (own ? keyOf.set(id, `nodekey:${id}`) : keyOf.delete(id)),
  connect: async (id, { tailcatToken }) => {
    if (tailcatToken === undefined) return new Promise(() => undefined);
    await answered(id, 900);
    links.set(id, { dead: false, at: Date.now() });
  },
  disconnect: async (id) => {
    if (links.delete(id)) ended.push({ id, at: Date.now() });
    await end(id);
  },
  startTailcatForward: async (id) => {
    tunnels.push({ id, at: Date.now() });
    await answered(id, 300);
    return { localPort: 1 };
  },
  stopTailcatForward: end,
  exec: async (id, command, timeoutMs) => {
    const link = links.get(id);
    await new Promise((resolve) => setTimeout(resolve, link.dead ? timeoutMs : (link.answersMs ?? 50)));
    if (link.dead) throw failure('E_TIMEOUT');
    if (links.get(id) !== link) throw failure('E_NOT_CONNECTED');
    return { exitCode: 0, stdout: command.startsWith('yes ') ? 'x'.repeat(128 * 1024) : '__GHOSTEX_CONNECTED__', stderr: '' };
  },
};

/** The computer's side: what it has this phone paired with, and what it was asked. */
let pairedKey = '';
const asked = [];
const rpc = async (endpoint, params) => {
  asked.push(endpoint);
  if (endpoint === 'pairedDevices') {
    return { error: null, result: { devices: [{ id: 'd', name: 'phone', status: 'paired', tailcatClientKey: pairedKey }] } };
  }
  accepted.add(params.clientKey);
  return { error: null, result: { clientKey: params.clientKey, changed: true } };
};

const realNative = { ...(await import('../../modules/ghostex-native/src')) };
const realCredentials = { ...(await import('./credentials')) };
const realLink = { ...(await import('../chat/rust/machine-link')) };
const { encodeSavedAddresses } = await import('./easyConnectAddresses');
const appState = {
  currentState: 'active',
  listeners: new Set(),
  addEventListener: (_name, listener) => {
    appState.listeners.add(listener);
    return { remove: () => void appState.listeners.delete(listener) };
  },
};
const appGoes = (next) => {
  appState.currentState = next;
  for (const listener of [...appState.listeners]) listener(next);
};
mock.module('react-native', () => ({ ...reactNative, AppState: appState }));
mock.module('../../modules/ghostex-native/src', () => ({ GhostexNative: withConnectionSlots(native) }));
mock.module('../chat/rust/machine-link', () => ({ ...realLink, chatMachineLink: () => ({ rpc }) }));
mock.module('./credentials', () => ({
  ...realCredentials,
  resolveSshConfig: async () => ({ host: '100.64.0.5', port: 22, username: 'me', password: 'x' }),
  getEasyConnectSshKey: async () => 'key',
  getTailcatToken: async () => null,
  getEasyConnectAddresses: async () =>
    encodeSavedAddresses({ fetchedAt: Date.now(), addresses: [{ address: 'tc1', relay: 'tc1.example', kind: 'ghostex' }] }),
}));
afterAll(() => {
  mock.module('react-native', () => reactNative);
  mock.module('../../modules/ghostex-native/src', () => realNative);
  mock.module('../chat/rust/machine-link', () => realLink);
  mock.module('./credentials', () => realCredentials);
});

const { ensureConnected } = await import('../remote/connection');
const { beginLinkTransfer, noteLinkAnswer, noteLinkProgress } = await import('../remote/linkActivity');
const { useMachinesStore } = await import('./store');
const { noteEasyConnectOn, setActiveRoute, setFallbackChoice } = await import('./easyConnectRoute');
const { forgetEasyConnectLinkKey, loadRegistered, saveRegistered } = await import('./easyConnectLinkKeyState');
const { SPARE_KEY_DELAY_MS, pairedWith, spareKeySoon } = await import('./easyConnectSpareKey');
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
  appState.currentState = 'active';
  for (const list of [tunnels, ended, asked]) list.length = 0;
});
afterEach(() => {
  jest.useRealTimers();
  useMachinesStore.setState({ machines: before });
});

let nth = 0;
async function computer({ spare }) {
  const id = `spare${(nth += 1)}`;
  const machine = { id, name: 'pc', host: '100.64.0.5', username: 'me', port: 22, easyConnectPairedAt: '2026-12-01T00:00:00Z' };
  useMachinesStore.setState({ machines: [...before, machine] });
  noteEasyConnectOn(id, true);
  setFallbackChoice(id, 'yes');
  pairedKey = `nodekey:${id}`;
  accepted = new Set([pairedKey, ...(spare ? [`nodekey:${id}#2`] : [])]);
  await saveRegistered((all) => ({ ...all, [id]: pairedKey, ...(spare ? { [`${id}#2`]: `nodekey:${id}#2` } : {}) }));
  return machine;
}
const connect = (machine, options) => void ensureConnected(machine, options).catch(() => undefined);
const linkOf = ({ id }) => links.get(currentSlot(id));
async function connected(options) {
  const machine = await computer(options);
  connect(machine);
  await advance(3_000);
  expect(linkOf(machine)).toBeDefined();
  tunnels.length = 0;
  ended.length = 0;
  return machine;
}
const moved = { verify: true, reason: 'the network changed', networkChanged: true };

test('on another network the tunnel with the second key is made at once, and the old one ends only after it', async () => {
  const machine = await connected({ spare: true });
  const old = linkOf(machine);
  old.dead = true;
  const from = Date.now();
  connect(machine, moved);
  await advance(2_500);
  expect(tunnels[0].id).toBe(`${machine.id}#2`);
  expect(tunnels[0].at - from).toBeLessThanOrEqual(50);
  expect(linkOf(machine)).not.toBe(old);
  expect(linkOf(machine).at - from).toBeLessThanOrEqual(1_000);
  expect(ended.every(({ at }) => at >= linkOf(machine).at)).toBe(true);
});

test('the next change of network goes back to the first key', async () => {
  const machine = await connected({ spare: true });
  linkOf(machine).dead = true;
  connect(machine, moved);
  await advance(2_500);
  // The app's list comes over the new one.
  noteLinkProgress(machine.id);
  await advance(500);
  const second = linkOf(machine);
  second.dead = true;
  tunnels.length = 0;
  connect(machine, moved);
  await advance(2_500);
  expect(tunnels[0].id).toBe(machine.id);
  expect(linkOf(machine)).not.toBe(second);
});

test('a picture still open on a dead connection does not hold the key back from the network after the next', async () => {
  const machine = await connected({ spare: true });
  const first = linkOf(machine);
  void noteLinkAnswer(machine.id, new Promise(() => undefined));
  first.dead = true;
  connect(machine, moved);
  await advance(2_500);
  noteLinkProgress(machine.id);
  const second = linkOf(machine);
  await advance(500);
  // Silent for all the time an answer could take, but not given up yet.
  expect([...links.values()]).toContain(first);
  second.dead = true;
  tunnels.length = 0;
  connect(machine, moved);
  await advance(2_500);
  expect(tunnels[0]?.id).toBe(machine.id);
  expect([first, second]).not.toContain(linkOf(machine));
});

test('a picture whose pieces come after all keeps its connection on the network after the next', async () => {
  const machine = await connected({ spare: true });
  const first = linkOf(machine);
  const picture = beginLinkTransfer(machine.id, 60_000);
  first.dead = true;
  connect(machine, moved);
  await advance(2_500);
  noteLinkProgress(machine.id);
  expect(linkOf(machine)).not.toBe(first);
  // It was only slow, and says so before it had all its time.
  first.dead = false;
  const pieces = setInterval(() => picture.came(32_768), 500);
  await advance(1_500);
  linkOf(machine).dead = true;
  connect(machine, moved);
  await advance(2_500);
  expect([...links.values()]).toContain(first);
  clearInterval(pieces);
  picture(true);
  await advance(8_000);
});

test('a connection that still answers on the new network stays', async () => {
  const machine = await connected({ spare: true });
  const old = linkOf(machine);
  connect(machine, moved);
  await advance(6_000);
  expect(linkOf(machine)).toBe(old);
  expect(ended).toEqual([]);
});

test('without a second key there is never a second tunnel beside the one in use', async () => {
  const machine = await connected({ spare: false });
  linkOf(machine).dead = true;
  connect(machine, moved);
  await advance(4_000);
  expect(tunnels).toEqual([]);
  await advance(6_000);
  expect(tunnels.map(({ id }) => id)).toEqual([machine.id]);
});

test('a second key the computer no longer takes is forgotten, and the computer is still reached', async () => {
  const machine = await connected({ spare: true });
  accepted.delete(`nodekey:${machine.id}#2`);
  const old = linkOf(machine);
  old.dead = true;
  connect(machine, moved);
  await advance(45_000);
  connect(machine, { verify: true, reason: 'retry' });
  await advance(10_000);
  expect(linkOf(machine)).toBeDefined();
  expect(linkOf(machine)).not.toBe(old);
  expect((await loadRegistered())[`${machine.id}#2`]).toBeUndefined();
});

const register = 'registerEasyConnectClientKey';

test('the second key is registered once, some time after the handshake', async () => {
  const machine = await computer({ spare: false });
  setActiveRoute(machine.id, 'tailscale');
  const redialled = [];
  spareKeySoon(machine, register, (id) => redialled.push(id));
  spareKeySoon(machine, register, (id) => redialled.push(id));
  await advance(SPARE_KEY_DELAY_MS - 100);
  expect(asked).toEqual([]);
  await advance(500);
  expect(asked).toEqual(['pairedDevices', register]);
  expect((await loadRegistered())[`${machine.id}#2`]).toBe(`nodekey:${machine.id}#2`);
  // Its connection doesn't go through the helper the computer restarts.
  expect(redialled).toEqual([]);
  spareKeySoon(machine, register, (id) => redialled.push(id));
  await advance(SPARE_KEY_DELAY_MS + 500);
  expect(asked.length).toBe(2);
});

test('the key in use is never replaced by the second one', async () => {
  const machine = await computer({ spare: false });
  setActiveRoute(machine.id, 'tailscale');
  // This phone's key was registered later, so the computer would put the second one in its place.
  pairedKey = 'nodekey:another';
  spareKeySoon(machine, register, () => undefined);
  await advance(SPARE_KEY_DELAY_MS + 500);
  expect(asked).toEqual(['pairedDevices']);
  expect((await loadRegistered())[`${machine.id}#2`]).toBeUndefined();
});

test('over Easy Connect the second key is registered when the person leaves the app, not while they use it', async () => {
  const machine = await connected({ spare: false });
  const redialled = [];
  spareKeySoon(machine, register, (id) => redialled.push(id));
  await advance(SPARE_KEY_DELAY_MS + 60_000);
  expect(asked).not.toContain('pairedDevices');
  appGoes('background');
  await advance(500);
  expect(asked.slice(-2)).toEqual(['pairedDevices', register]);
  expect((await loadRegistered())[`${machine.id}#2`]).toBeDefined();
  // The tunnel in use ended with the computer's helper.
  expect(redialled).toEqual([machine.id]);
});

test('nothing is registered over Easy Connect while an answer is on its way there', async () => {
  const machine = await connected({ spare: false });
  const answer = Promise.withResolvers();
  void noteLinkAnswer(machine.id, answer.promise);
  spareKeySoon(machine, register, () => undefined);
  await advance(SPARE_KEY_DELAY_MS + 500);
  appGoes('background');
  await advance(500);
  expect(asked).not.toContain('pairedDevices');
  answer.resolve({ exitCode: 0, stdout: '', stderr: '' });
  await advance(100);
});

test('a computer paired again takes the second key anew', async () => {
  const machine = await computer({ spare: true });
  await forgetEasyConnectLinkKey(machine.id);
  expect(Object.keys(await loadRegistered()).filter((id) => id.startsWith(machine.id))).toEqual([]);
});

test('only a device still paired with this very key counts', () => {
  const row = (device) => ({ devices: [null, device] });
  expect(pairedWith(row({ tailcatClientKey: 'k', status: 'paired' }), 'k')).toBe(true);
  expect(pairedWith(row({ tailcatClientKey: 'k', status: 'legacy' }), 'k')).toBe(false);
  expect(pairedWith(row({ tailcatClientKey: null, status: 'paired' }), 'k')).toBe(false);
  expect(pairedWith({}, 'k')).toBe(false);
});
