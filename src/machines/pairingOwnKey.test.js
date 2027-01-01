// Run with bun test src/machines/pairingOwnKey.test.js. The phone hands in its own key for a computer together with the
// pairing (pairing.ts): the first dial uses it if the computer says it was saved, and otherwise all goes on as before. The
// real pairing and saving code over a made-up bridge and computer.
import { afterAll, beforeEach, expect, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';

const SHARED = 'nodekey:shared';
const real = {
  storage: { ...(await import('@react-native-async-storage/async-storage')) },
  secure: { ...(await import('expo-secure-store')) },
  native: { ...(await import('../../modules/ghostex-native/src')) },
};
const Platform = { ...reactNative.Platform, constants: { Brand: 'Test', Model: 'phone' } };
mock.module('react-native', () => ({ ...reactNative, Platform }));
const stored = new Map();
const secrets = new Map();
const drop = (map) => async (key) => void map.delete(key);
mock.module('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key) => stored.get(key) ?? null,
    setItem: async (key, value) => void stored.set(key, value),
    removeItem: drop(stored),
    getAllKeys: async () => [...stored.keys()],
    multiGet: async (keys) => keys.map((key) => [key, stored.get(key) ?? null]),
    multiSet: async (pairs) => pairs.forEach(([key, value]) => stored.set(key, value)),
    multiRemove: async (keys) => keys.forEach((key) => stored.delete(key)),
  },
}));
mock.module('expo-secure-store', () => ({
  getItem: (key) => secrets.get(key) ?? null,
  getItemAsync: async (key) => secrets.get(key) ?? null,
  setItemAsync: async (key, value) => void secrets.set(key, value),
  deleteItemAsync: drop(secrets),
}));

/** The key each entry's tunnels are made with, and how often a change of it would have cut one off. */
const dialsWith = new Map();
let switches = [];
const native = {
  addListener: () => ({ remove: () => undefined }),
  generateSshKey: async () => ({ privateKey: 'private', publicKey: 'ssh-ed25519 AAAA phone' }),
  tailcatClientPublicKey: async () => SHARED,
  tailcatMachineClientKey: async (id) => `nodekey:${id}`,
  useTailcatMachineClientKey: async (id, own) => {
    if ((dialsWith.get(id) ?? false) === own) return;
    dialsWith.set(id, own);
    switches.push([id, own]);
  },
  startTailcatForward: async () => ({ localPort: 1 }),
  stopTailcatForward: async () => undefined,
  resetHostKey: async () => undefined,
  deviceKeyPublic: async () => 'phone-key',
  deviceKeySign: async () => 'signed',
};
const ownKeyCalls = { ...native };
mock.module('../../modules/ghostex-native/src', () => ({ ...real.native, GhostexNative: native }));

const { pairEasyConnect } = await import('./pairing');
const { matchPin } = await import('./pairingWords');
const { useMachinesStore } = await import('./store');
const { loadRegistered, saveRegistered } = await import('./easyConnectLinkKeyState');

/** An address as tailcat writes one: its server key in a CBOR map. */
const address = (digit) => {
  const bytes = [0xa1, 0x61, 'p'.charCodeAt(0), 0x58, 32, ...Array(32).fill(digit)];
  return `tc${Buffer.from(bytes).toString('base64url')}`;
};
const [DOOR, HOME, OTHER] = [address(1), address(2), address(3)];

/** What the computer does with a pairing: the Ghostex there may be older, and its owner may say no. */
let computer;
const requests = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, { body }) => {
  const { params } = JSON.parse(body);
  const answer = (result) => ({ status: 200, json: async () => ({ ok: true, result }) });
  if (url.endsWith('/api/pairDevice')) {
    requests.push(params);
    const pin = matchPin(params.secret, 'phone-key');
    return answer({ status: 'pending', pendingId: 'pd_1', pin, words: [], computerName: 'Bakery' });
  }
  computer.whileWaiting?.();
  if (computer.denies) return answer({ status: 'denied' });
  if (computer.forgot) return answer({ status: 'expired' });
  return answer({
    status: 'approved',
    deviceId: 'device-1',
    deviceApiToken: 'token',
    user: 'sam',
    computerName: 'Bakery',
    easyConnectAddresses: [{ address: computer.address, relay: 'one', kind: 'ghostex' }],
    ...(computer.takes?.(requests.at(-1).tailcatLinkKey) ?? {}),
  });
};
const takes = (key) => ({ tailcatLinkKey: key });
const scan = (more = {}, options = {}) =>
  pairEasyConnect({ address: DOOR, port: 1, sshPort: 22, user: 'sam', name: 'Bakery', secret: 's', ...more }, options);
const machines = () => useMachinesStore.getState().machines;
/** A computer paired earlier, which goes by its own key already. */
const savedComputer = async (at = HOME) => {
  computer = { address: at };
  const { machine } = await scan({ address: at });
  await saveRegistered((current) => ({ ...current, [machine.id]: `nodekey:${machine.id}` }));
  dialsWith.set(machine.id, true);
  requests.length = 0;
  switches = [];
  return machine.id;
};

beforeEach(async () => {
  Object.assign(native, ownKeyCalls);
  computer = { address: HOME, takes };
  requests.length = 0;
  dialsWith.clear();
  switches = [];
  secrets.clear();
  await saveRegistered(() => ({}));
  useMachinesStore.setState({ machines: [], selectedMachineId: null });
});
afterAll(() => {
  globalThis.fetch = realFetch;
  mock.module('react-native', () => reactNative);
  mock.module('@react-native-async-storage/async-storage', () => real.storage);
  mock.module('expo-secure-store', () => real.secure);
  mock.module('../../modules/ghostex-native/src', () => real.native);
});

test('a new computer is dialled with its own key from the first moment', async () => {
  // Whoever dials as soon as the entry is there finds the key in use.
  const atFirst = [];
  const stop = useMachinesStore.subscribe(({ machines: now }) => now.forEach(({ id }) => atFirst.push(dialsWith.get(id))));
  const { ok, machine } = await scan();
  stop();
  expect(ok).toBe(true);
  expect(requests[0]).toMatchObject({ tailcatClientKey: SHARED, tailcatLinkKey: `nodekey:${machine.id}` });
  expect(await loadRegistered()).toEqual({ [machine.id]: `nodekey:${machine.id}` });
  expect(atFirst.length).toBeGreaterThan(0);
  expect(atFirst.every((own) => own === true)).toBe(true);
  expect(switches).toEqual([[machine.id, true]]);
});

test('an older computer says nothing about the key, so the phone registers it later as before', async () => {
  for (const answer of [undefined, () => ({ tailcatLinkKey: 'nodekey:another' }), () => ({ tailcatLinkKey: 7 })]) {
    useMachinesStore.setState({ machines: [], selectedMachineId: null });
    computer = { address: HOME, takes: answer };
    expect((await scan()).ok).toBe(true);
    expect(await loadRegistered()).toEqual({});
    expect(switches).toEqual([]);
  }
});

test('a pairing that was denied leaves nothing, and the next one takes its key', async () => {
  computer = { denies: true };
  expect(await scan()).toMatchObject({ ok: false, reason: 'denied' });
  expect(await loadRegistered()).toEqual({});
  expect(switches).toEqual([]);
  expect(machines()).toEqual([]);
  computer = { address: HOME, takes };
  const first = (await scan()).machine;
  expect(requests[1].tailcatLinkKey).toBe(requests[0].tailcatLinkKey);
  computer = { address: OTHER, takes };
  const second = (await scan({ address: OTHER })).machine;
  expect(second.id).not.toBe(first.id);
  expect(requests[2].tailcatLinkKey).toBe(`nodekey:${second.id}`);
});

test('no two computers get one key: not after an answer that was lost, and not at the same time', async () => {
  // Such a computer may have saved the pairing before it forgot the request.
  computer = { forgot: true };
  expect(await scan()).toMatchObject({ ok: false });
  computer = { address: HOME, takes };
  expect((await scan()).ok).toBe(true);
  computer = { denies: true };
  await Promise.all([scan({ address: OTHER }), scan({ address: OTHER })]);
  expect(new Set(requests.map(({ tailcatLinkKey }) => tailcatLinkKey)).size).toBe(4);
});

test('a saved computer paired again keeps its key, and no tunnel is cut off for it', async () => {
  const id = await savedComputer();
  computer = { address: HOME, takes };
  const { machine } = await scan({ address: HOME });
  expect(machine.id).toBe(id);
  expect(requests[0].tailcatLinkKey).toBe(`nodekey:${id}`);
  expect(await loadRegistered()).toEqual({ [id]: `nodekey:${id}` });
  expect(switches).toEqual([]);
});

test('a saved computer found only by the answer registers its own key as before', async () => {
  const id = await savedComputer();
  // Its saved list names the door the code carries.
  const { saveEasyConnectAddresses } = await import('./easyConnectDial');
  const listed = [HOME, DOOR].map((one) => ({ address: one, relay: 'one', kind: 'ghostex' }));
  expect(await saveEasyConnectAddresses(id, listed, null)).toBe(true);
  computer = { address: HOME, takes };
  const { machine } = await scan();
  expect(machine.id).toBe(id);
  expect(machines().length).toBe(1);
  expect(requests[0].tailcatLinkKey).not.toBe(`nodekey:${id}`);
  expect(await loadRegistered()).toEqual({});
  expect(dialsWith.get(id)).toBe(false);
});

test('an entry removed while the phone waited does not come back under its id', async () => {
  const id = await savedComputer();
  computer = { address: HOME, takes, whileWaiting: () => useMachinesStore.setState({ machines: [] }) };
  const { machine } = await scan({ address: HOME });
  expect(requests[0].tailcatLinkKey).toBe(`nodekey:${id}`);
  expect(machine.id).not.toBe(id);
  expect((await loadRegistered())[machine.id]).toBeUndefined();
});

test('an app build without own keys pairs as before', async () => {
  native.tailcatMachineClientKey = undefined;
  expect((await scan()).ok).toBe(true);
  expect(requests[0]).not.toHaveProperty('tailcatLinkKey');
});
