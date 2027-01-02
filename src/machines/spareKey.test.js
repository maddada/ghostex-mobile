// Run with bun test src/machines/spareKey.test.js. A computer added over Tailscale that is reached through Easy Connect:
// this phone registers a second key there, and moves to another network. A made-up native part and computer under the real
// dialling code.
import { afterAll, afterEach, beforeEach, expect, jest, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';
import { currentSlot, occupySlot, setCurrentSlot, slotBusy, withConnectionSlots } from '../../modules/ghostex-native/src/connectionSlots';

const links = new Map();
/** What the computer accepts, and which key each slot's tunnel dials with (the phone's shared one without an entry). */
let accepted = new Set();
const keyOf = new Map();
const tunnels = [];
const ended = [];
const calledOff = new Map();
const failure = (code) => Object.assign(new Error(code), { code });

/** The phone's network: what was dialled on another one gets no answer any more. */
let network = 0;
const answered = (id, ms) =>
  new Promise((resolve, reject) => {
    const on = network;
    calledOff.set(id, [...(calledOff.get(id) ?? []), () => reject(failure('E_CANCELLED'))]);
    // As the bridge: it goes on asking, and gives up a computer that says nothing.
    let asked = 0;
    const ask = () => {
      if (on === network && accepted.has(keyOf.get(id) ?? 'nodekey:shared')) setTimeout(resolve, ms);
      else if ((asked += 500) < 20_000) setTimeout(ask, 500);
      else reject(failure('E_TIMEOUT'));
    };
    ask();
  });
const end = async (id) => {
  for (const stop of calledOff.get(id) ?? []) stop();
  calledOff.delete(id);
};
/** The tunnels native has, by id. */
const live = new Set();
/** On a busy phone native begins what it was asked a moment later; what is ended before that has not been there yet. */
let beginsAfterMs = 0;
const begins = () => new Promise((resolve) => (beginsAfterMs === 0 ? resolve() : setTimeout(resolve, beginsAfterMs)));
/** A tunnel that fails on the phone itself, as without a free port. */
let failsAtOnce = false;
let disconnectMs = 0;
const native = {
  addListener: () => ({ remove: () => undefined }),
  probeLane: () => true,
  isConnected: async (id) => links.has(id),
  isTailscaleConnected: async () => false,
  tailcatMachineClientKey: async (id) => `nodekey:${id}`,
  useTailcatMachineClientKey: async (id, own) => void (own ? keyOf.set(id, `nodekey:${id}`) : keyOf.delete(id)),
  connect: async (id, { tailcatToken }) => {
    if (tailcatToken === undefined) return new Promise(() => undefined);
    await begins();
    await answered(id, 900);
    links.set(id, { dead: false, at: Date.now() });
  },
  disconnect: async (id) => {
    if (links.delete(id)) ended.push({ id, at: Date.now() });
    await end(id);
    await new Promise((resolve) => (disconnectMs === 0 ? resolve() : setTimeout(resolve, disconnectMs)));
  },
  startTailcatForward: async (id) => {
    tunnels.push({ id, at: Date.now() });
    if (failsAtOnce) throw failure('E_TAILCAT_FAILED');
    await begins();
    live.add(id);
    await answered(id, 300).catch((error) => {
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
    await new Promise((resolve) => setTimeout(resolve, link.dead ? timeoutMs : (link.answersMs ?? 50)));
    if (link.dead) throw failure('E_TIMEOUT');
    if (links.get(id) !== link) throw failure('E_NOT_CONNECTED');
    return { exitCode: 0, stdout: command.startsWith('yes ') ? 'x'.repeat(128 * 1024) : '__GHOSTEX_CONNECTED__', stderr: '' };
  },
};

let addresses = ['tc1'];
/** The computer's side: what it has this phone paired with, and what it was asked. */
let pairedKey = '';
const asked = [];
/** What happens while the computer is asked. */
let whileAsked = () => undefined;
const rpc = async (endpoint, params) => {
  asked.push(endpoint);
  whileAsked();
  whileAsked = () => undefined;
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
/** What the dial at the start of the app has: native's modules themselves, and the file it keeps. */
let keptFile = null;
const keptSecrets = {};
const realGlobals = { expo: globalThis.expo, __DEV__: globalThis.__DEV__ };
Object.assign(globalThis, {
  expo: {
    modules: {
      GhostexNative: native,
      ExpoSecureStore: { getValueWithKeySync: (key) => keptSecrets[key] ?? null },
      FileSystem: {
        documentDirectory: 'file:///d/',
        FileSystemFile: class {
          get exists() {
            return keptFile !== null;
          }
          textSync() {
            return keptFile;
          }
          writeSync(text) {
            keptFile = text;
          }
        },
      },
    },
  },
});
const turboModule = { getConstants: () => ({ initialAppState: 'active' }), installModules() {} };
mock.module('react-native', () => ({
  ...reactNative,
  AppState: appState,
  NativeModules: {},
  TurboModuleRegistry: { get: () => turboModule },
}));
mock.module('../../modules/ghostex-native/src', () => ({ GhostexNative: withConnectionSlots(native) }));
mock.module('../chat/rust/machine-link', () => ({ ...realLink, chatMachineLink: () => ({ rpc }) }));
mock.module('./credentials', () => ({
  ...realCredentials,
  resolveSshConfig: async () => ({ host: '100.64.0.5', port: 22, username: 'me', password: 'x' }),
  getEasyConnectSshKey: async () => 'key',
  getTailcatToken: async () => null,
  getEasyConnectAddresses: async () =>
    encodeSavedAddresses({
      fetchedAt: Date.now(),
      addresses: addresses.map((address, i) => ({ address, relay: `${address}.example`, kind: i === 0 ? 'ghostex' : 'public' })),
    }),
}));
afterAll(() => {
  Object.assign(globalThis, realGlobals);
  mock.module('react-native', () => reactNative);
  mock.module('../../modules/ghostex-native/src', () => realNative);
  mock.module('../chat/rust/machine-link', () => realLink);
  mock.module('./credentials', () => realCredentials);
});

const { ensureConnected } = await import('../remote/connection');
const { beginLinkTransfer, noteAsked, noteLinkAnswer, noteLinkProgress } = await import('../remote/linkActivity');
const { connectsUnderWay, dialInSlot, emptySlot, noteInheritedTunnel, takeBackSharedKey } = await import(
  '../remote/slotDial'
);
const { adoptInherited, dialKeptComputers, earlyConnectWaits, keepEarlyConnect } = await import('../remote/earlyConnect');
const { credentialKey } = await import('./credentialKeys');
const { useMachinesStore } = await import('./store');
const { noteEasyConnectOn, setActiveRoute, setFallbackChoice } = await import('./easyConnectRoute');
const { forgetEasyConnectLinkKey, loadRegistered, saveRegistered } = await import('./easyConnectLinkKeyState');
const { noteNewEasyConnectPairing, pairedWith, registerSpareKeyWhenQuiet } = await import('./easyConnectSpareKey');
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
  live.clear();
  [beginsAfterMs, disconnectMs, failsAtOnce] = [0, 0, false];
  addresses = ['tc1'];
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

test('a picture that comes on after a long silence keeps its connection, also when its key is needed', async () => {
  const machine = await connected({ spare: true });
  const first = linkOf(machine);
  const picture = beginLinkTransfer(machine.id, 60_000);
  first.dead = true;
  connect(machine, moved);
  await advance(2_000);
  const second = linkOf(machine);
  expect(second).not.toBe(first);
  // The new one goes silent too, so the old one is still there when its time is up.
  second.dead = true;
  await advance(4_000);
  expect([...links.values()]).toContain(first);
  picture.came(32_768);
  await advance(10);
  connect(machine, moved);
  await advance(300);
  expect([...links.values()]).toContain(first);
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

/** The computer no longer takes the second key, and the phone changes the network. */
async function secondKeyRefused(more = {}) {
  const machine = await connected({ spare: true });
  accepted.delete(`nodekey:${machine.id}#2`);
  await networkChange(machine, more);
  return machine;
}

async function networkChange(machine, { waits = 9_000 } = {}) {
  const old = linkOf(machine);
  old.dead = true;
  network += 1;
  connect(machine, moved);
  await advance(waits);
  expect(linkOf(machine)).toBeDefined();
  expect(linkOf(machine)).not.toBe(old);
  noteLinkProgress(machine.id);
}

for (const all of [['tc1'], ['tc1', 'tc2'], ['tc1', 'tc2', 'tc3']]) {
  test(`a second key the computer no longer takes is forgotten after one change of network, with ${all.length} addresses`, async () => {
    addresses = all;
    const machine = await secondKeyRefused();
    expect(currentSlot(machine.id)).toBe(machine.id);
    const inUse = linkOf(machine);
    await advance(28_000);
    expect(await saved(machine)).toBeUndefined();
    // Asked beside the connection in use, which went on.
    expect(linkOf(machine)).toBe(inUse);
    expect(slotBusy(`${machine.id}#2`)).toBe(false);
  });
}

test('with one address the first key waits no longer for a refused second one than without it', async () => {
  // 5 s until the old one is known to be dead, and the dial.
  await secondKeyRefused({ waits: 7_500 });
});

test('a second key that only got no answer in time stays, and its question leaves no tunnel', async () => {
  const machine = await secondKeyRefused();
  accepted.add(`nodekey:${machine.id}#2`);
  await advance(28_000);
  expect(await saved(machine)).toBeDefined();
  expect(slotBusy(`${machine.id}#2`)).toBe(false);
  // The next change of network uses it.
  tunnels.length = 0;
  await networkChange(machine, { waits: 3_000 });
  expect(currentSlot(machine.id)).toBe(`${machine.id}#2`);
});

test('silence says nothing about the second key while the phone sleeps, or the connection in use is silent as well', async () => {
  const machine = await secondKeyRefused();
  await advance(3_000);
  appGoes('background');
  await advance(28_000);
  appGoes('active');
  expect(await saved(machine)).toBeDefined();
  await networkChange(machine);
  await advance(3_000);
  linkOf(machine).dead = true;
  await advance(28_000);
  expect(await saved(machine)).toBeDefined();
});

test('the question about the second key gives way to a dial that may need it', async () => {
  const machine = await secondKeyRefused();
  await advance(3_000);
  expect(slotBusy(`${machine.id}#2`)).toBe(true);
  accepted.add(`nodekey:${machine.id}#2`);
  tunnels.length = 0;
  await networkChange(machine, { waits: 3_000 });
  expect(tunnels[0].id).toBe(`${machine.id}#2`);
  expect(currentSlot(machine.id)).toBe(`${machine.id}#2`);
  await advance(28_000);
  expect(linkOf(machine)?.dead).toBe(false);
  expect(await saved(machine)).toBeDefined();
});

/** A change of network with a refused second key, until the phone asks about it. `then` as the first key got through. */
async function asksAboutKey(then) {
  const machine = await connected({ spare: true });
  accepted.delete(`nodekey:${machine.id}#2`);
  const old = linkOf(machine);
  old.dead = true;
  network += 1;
  connect(machine, moved);
  for (let waited = 0; waited < 9_000 && (linkOf(machine) ?? old) === old; waited += 25) await advance(25);
  then(machine);
  tunnels.length = 0;
  for (let waited = 0; waited < 1_000 && tunnels.length === 0; waited += 25) await advance(25);
  expect(tunnels.map(({ id }) => id)).toEqual([`${machine.id}#2`]);
  return machine;
}

for (const hangs of [0, 3_000]) {
  test(`a question that is ended before native has begun its tunnel leaves none behind, a disconnect takes ${hangs} ms`, async () => {
    const machine = await asksAboutKey(({ id }) => {
      accepted.add(`nodekey:${id}#2`);
      [beginsAfterMs, disconnectMs] = [100, hangs];
    });
    const slot = `${machine.id}#2`;
    appGoes('background');
    await advance(50);
    // Its key may still come into use, so nothing else gets it.
    expect(slotBusy(slot)).toBe(true);
    await advance(1_000 + 2 * hangs);
    expect(live.has(slot)).toBe(false);
    expect(slotBusy(slot)).toBe(false);
    appGoes('active');
  });
}

test('a second key that is answered late, but answered, stays', async () => {
  const machine = await asksAboutKey(() => undefined);
  // It counts among the connects, of which the iPhone gets few at once.
  await advance(500);
  expect(connectsUnderWay()).toBe(1);
  await advance(16_500);
  accepted.add(`nodekey:${machine.id}#2`);
  await advance(8_000);
  expect(connectsUnderWay()).toBe(0);
  expect(await saved(machine)).toBeDefined();
  expect(slotBusy(`${machine.id}#2`)).toBe(false);
});

test('a tunnel that fails on the phone itself says nothing about the second key', async () => {
  const machine = await asksAboutKey(() => {
    failsAtOnce = true;
  });
  await advance(5_000);
  expect(await saved(machine)).toBeDefined();
  expect(slotBusy(`${machine.id}#2`)).toBe(false);
});

test('two computers whose second keys are refused are asked one after the other', async () => {
  const machines = [await connected({ spare: true }), await connected({ spare: true })];
  accepted = new Set(machines.map(({ id }) => `nodekey:${id}`));
  useMachinesStore.setState({ machines: [...before, ...machines] });
  let most = 0;
  const change = async () => {
    for (const machine of machines) linkOf(machine).dead = true;
    network += 1;
    for (const machine of machines) connect(machine, moved);
    await advance(9_000);
    for (let waited = 0; waited < 28_000; waited += 100) {
      await advance(100);
      most = Math.max(most, machines.filter(({ id }) => live.has(`${id}#2`)).length);
    }
    return (await Promise.all(machines.map(saved))).filter((key) => key === undefined).length;
  };
  expect(await change()).toBe(1);
  expect(await change()).toBe(2);
  expect(most).toBe(1);
});

test('a connection that comes up while its end still hangs is ended as well', async () => {
  const machine = await computer({ spare: true });
  const slot = `${machine.id}#3`;
  occupySlot(slot);
  accepted.add('nodekey:shared');
  beginsAfterMs = 100;
  disconnectMs = 3_000;
  const dial = dialInSlot(machine.id, slot, { host: 'h', port: 22, username: 'me', tailcatToken: 'tc1' });
  dial.up.catch(() => undefined);
  await advance(50);
  dial.end();
  await advance(10_000);
  expect(links.has(slot)).toBe(false);
  expect(live.has(slot)).toBe(false);
  expect(slotBusy(slot)).toBe(false);
});

const register = 'registerEasyConnectClientKey';

const leave = async () => {
  appGoes('background');
  await advance(500);
  appGoes('active');
};
const saved = async ({ id }) => (await loadRegistered())[`${id}#2`];

test('the second key is registered once, when the person leaves the app, not while they use it', async () => {
  const machine = await connected({ spare: false });
  const redialled = [];
  registerSpareKeyWhenQuiet(machine, register, (id) => redialled.push(id));
  registerSpareKeyWhenQuiet(machine, register, (id) => redialled.push(id));
  await advance(60_000);
  expect(asked).not.toContain('pairedDevices');
  await leave();
  expect(asked.slice(-2)).toEqual(['pairedDevices', register]);
  expect(await saved(machine)).toBe(`nodekey:${machine.id}#2`);
  // The tunnel in use ended with the computer's helper.
  expect(redialled).toEqual([machine.id]);
  registerSpareKeyWhenQuiet(machine, register, (id) => redialled.push(id));
  await leave();
  expect(asked.filter((endpoint) => endpoint === register).length).toBe(1);
});

test('a phone that gets through over Tailscale restarts nothing', async () => {
  const machine = await computer({ spare: false });
  setActiveRoute(machine.id, 'tailscale');
  registerSpareKeyWhenQuiet(machine, register, () => undefined);
  await leave();
  expect(asked).toEqual([]);
});

test('a new pairing registers both keys at once, over Tailscale', async () => {
  const machine = await computer({ spare: false });
  setActiveRoute(machine.id, 'tailscale');
  // Heard of before the pairing already.
  registerSpareKeyWhenQuiet(machine, register, () => undefined);
  noteNewEasyConnectPairing(machine.id);
  registerSpareKeyWhenQuiet(machine, register, () => undefined);
  await advance(500);
  expect(asked).toEqual(['pairedDevices', register]);
  expect(await saved(machine)).toBeDefined();
});

test('a pairing beside an old connection registers no second key yet', async () => {
  const { endOldConnections, letOldFinish } = await import('../remote/oldConnection');
  const machine = await computer({ spare: false });
  setActiveRoute(machine.id, 'tailscale');
  letOldFinish(machine.id, `${machine.id}#3`, () => undefined, () => undefined);
  noteNewEasyConnectPairing(machine.id);
  registerSpareKeyWhenQuiet(machine, register, () => undefined);
  await advance(500);
  expect(asked).toEqual([]);
  endOldConnections(machine.id, 'the test is over');
});

test('a pairing over Easy Connect waits until the person leaves the app', async () => {
  const machine = await connected({ spare: false });
  noteNewEasyConnectPairing(machine.id);
  registerSpareKeyWhenQuiet(machine, register, () => undefined);
  await advance(500);
  expect(asked).not.toContain(register);
  await leave();
  expect(asked).toContain(register);
});

test('the key in use is never replaced by the second one', async () => {
  const machine = await connected({ spare: false });
  // This phone's key was registered later, so the computer would put the second one in its place.
  pairedKey = 'nodekey:another';
  registerSpareKeyWhenQuiet(machine, register, () => undefined);
  await leave();
  expect(asked).toContain('pairedDevices');
  expect(asked).not.toContain(register);
  expect(await saved(machine)).toBeUndefined();
});

test('the key waits for what is on its way as the person leaves, and for a message that follows its draft', async () => {
  const machine = await connected({ spare: false });
  const [note, draft, message] = [Promise.withResolvers(), Promise.withResolvers(), Promise.withResolvers()];
  const sends = (method, { promise }) => realLink.whileWriting(machine.id, method, {}, () => promise);
  void noteLinkAnswer(machine.id, note.promise);
  void sends('setSessionChatDraft', draft);
  registerSpareKeyWhenQuiet(machine, register, () => undefined);
  appGoes('background');
  await advance(500);
  expect(asked).not.toContain('pairedDevices');
  note.resolve({ exitCode: 0, stdout: '', stderr: '' });
  await advance(100);
  expect(asked).not.toContain('pairedDevices');
  whileAsked = () => void sends('sendSessionChatMessage', message);
  draft.resolve();
  await advance(500);
  expect(asked).toContain('pairedDevices');
  expect(asked).not.toContain(register);
  message.resolve();
  await advance(500);
  expect(await saved(machine)).toBeDefined();
});

test('a chat that is still loading as the person leaves is not waited for', async () => {
  const machine = await connected({ spare: false });
  const loading = beginLinkTransfer(machine.id, 25_000);
  registerSpareKeyWhenQuiet(machine, register, () => undefined);
  await leave();
  expect(await saved(machine)).toBeDefined();
  loading(true);
});

test('what waited while the phone slept is not registered as the person comes back; the next time they leave it is', async () => {
  const machine = await connected({ spare: false });
  const answer = Promise.withResolvers();
  void noteLinkAnswer(machine.id, answer.promise);
  registerSpareKeyWhenQuiet(machine, register, () => undefined);
  appGoes('background');
  await advance(7_000);
  // Its answer is heard before the app hears that it is in front again.
  answer.resolve({ exitCode: 0, stdout: '', stderr: '' });
  await advance(500);
  expect(asked).not.toContain('pairedDevices');
  appGoes('active');
  await leave();
  expect(await saved(machine)).toBeDefined();
});

test('a wait that never ends does not hold up the next time the person leaves', async () => {
  const machine = await connected({ spare: false });
  const end = noteAsked(machine.id);
  registerSpareKeyWhenQuiet(machine, register, () => undefined);
  await leave();
  expect(asked).not.toContain('pairedDevices');
  end(false);
  await leave();
  expect(await saved(machine)).toBeDefined();
  expect(asked.filter((endpoint) => endpoint === register).length).toBe(1);
});

test('nothing is registered once the person is back before the computer was asked', async () => {
  const machine = await connected({ spare: false });
  registerSpareKeyWhenQuiet(machine, register, () => undefined);
  appGoes('background');
  appGoes('active');
  await advance(500);
  expect(asked).not.toContain(register);
});

test('a tunnel from before the script restarted is dialled again in its slot once its connection dropped', async () => {
  const os = process.env.EXPO_OS;
  process.env.EXPO_OS = 'ios';
  const machine = { id: 'inherited', name: 'pc', host: 'tailcat-x', username: 'me', port: 22, transport: 'tailcat' };
  useMachinesStore.setState({ machines: [...before, machine] });
  links.set('inherited#2', { dead: false });
  await adoptInherited('inherited');
  links.delete('inherited#2');
  connect(machine, { verify: true, reason: 'back in front' });
  await advance(1_000);
  // The computer's own key is not registered yet, and the tunnel still there has the shared one: not a second one beside it.
  expect(tunnels.map(({ id }) => id)).toEqual(['inherited#2']);
  await emptySlot('inherited#2');
  setCurrentSlot('inherited', 'inherited');
  if (os === undefined) delete process.env.EXPO_OS;
  else process.env.EXPO_OS = os;
});

/** The keep-alive was changed since: the dial at the start of the app has other details and ends unused. */
test('a dial at the start of the app that is not taken over does not keep the shared key', async () => {
  const machine = { id: 'cold', name: 'pc', host: 'tailcat-y', username: 'me', port: 22, transport: 'tailcat' };
  useMachinesStore.setState({ machines: [...before, machine] });
  accepted = new Set(['nodekey:shared']);
  const kept = { host: '100.64.0.5', port: 22, username: 'me', password: 'x', keepAliveIntervalSec: 30, tailcatToken: 'tc1' };
  Object.assign(keptSecrets, { [credentialKey('cold', 'password')]: 'x', [credentialKey('cold', 'tailcattoken')]: 'tc1' });
  keepEarlyConnect('cold', kept, { ownKey: false, tailscale: false });
  globalThis.__DEV__ = false;
  dialKeptComputers();
  globalThis.__DEV__ = realGlobals.__DEV__;
  expect(earlyConnectWaits('cold')).toBe(true);
  let through = false;
  void ensureConnected(machine).then(
    () => (through = true),
    () => undefined,
  );
  await advance(5_000);
  expect([through, linkOf(machine)?.dead]).toEqual([true, false]);
});

test('the shared key of such a tunnel is taken back when another computer needs it', async () => {
  occupySlot('lends#2');
  setCurrentSlot('lends', 'lends#2');
  noteInheritedTunnel('lends', true);
  await takeBackSharedKey();
  expect(slotBusy('lends#2')).toBe(false);
  setCurrentSlot('lends', 'lends');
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

/** The second key's dial has given up by itself when the first one, begun later, gets through: it said nothing about the key. */
test('an outage that ends between the two dials does not cost the second key, however often', async () => {
  const machine = await connected({ spare: true });
  const both = accepted;
  for (let time = 0; time < 3; time += 1) {
    linkOf(machine).dead = true;
    accepted = new Set();
    connect(machine, moved);
    await advance(21_500);
    expect(linkOf(machine)).toBeUndefined();
    accepted = both;
    await advance(4_000);
    // The first key's dial of the same attempt got through.
    expect([currentSlot(machine.id), linkOf(machine)?.dead]).toEqual([machine.id, false]);
  }
  expect(await saved(machine)).toBeDefined();
});

/** Nothing got through for a while, with either key. That says nothing about the second one. */
test('an outage does not cost the second key', async () => {
  const machine = await connected({ spare: true });
  const both = accepted;
  linkOf(machine).dead = true;
  accepted = new Set();
  connect(machine, moved);
  await advance(45_000);
  accepted = both;
  connect(machine, { verify: true, reason: 'retry', withinWait: true });
  await advance(10_000);
  expect(linkOf(machine)).toBeDefined();
  expect((await loadRegistered())[`${machine.id}#2`]).toBeDefined();
});

async function replaced(machine, first) {
  for (let waited = 0; waited < 20_000 && linkOf(machine) === first; waited += 100) await advance(100);
  const second = linkOf(machine);
  expect(second).toBeDefined();
  expect(second).not.toBe(first);
  noteLinkProgress(machine.id);
  return second;
}

/** The small question waits behind the upload on its line, so its silence says nothing (`mayBeDead` in oldConnection.ts). */
test('an upload still going on the old connection is not ended for its key', async () => {
  const machine = await connected({ spare: true });
  const first = linkOf(machine);
  const upload = beginLinkTransfer(machine.id, 60_000, 'nothing');
  first.answersMs = 40_000;
  connect(machine, moved);
  const second = await replaced(machine, first);
  await advance(1_500);
  second.dead = true;
  connect(machine, moved);
  await advance(2_500);
  expect([...links.values()]).toContain(first);
  upload(true);
});

/** The new line is fast, so the old one has one second (`MIN_ASK_MS`) before it counts as silent. */
test('an old connection that needs 2.5 s for an answer is not ended after one second', async () => {
  const machine = await connected({ spare: true });
  const first = linkOf(machine);
  void noteLinkAnswer(machine.id, new Promise(() => undefined));
  first.answersMs = 2_500;
  connect(machine, moved);
  const second = await replaced(machine, first);
  await advance(1_300);
  second.dead = true;
  connect(machine, moved);
  await advance(500);
  expect([...links.values()]).toContain(first);
});

test('the second key waits for an old connection that still runs', async () => {
  const { endOldConnections, letOldFinish } = await import('../remote/oldConnection');
  const machine = await connected({ spare: false });
  letOldFinish(machine.id, `${machine.id}#3`, () => undefined, () => undefined);
  registerSpareKeyWhenQuiet(machine, register, () => undefined);
  await leave();
  expect(asked).not.toContain(register);
  endOldConnections(machine.id, 'the test is over');
  await leave();
  expect(asked).toContain(register);
});
