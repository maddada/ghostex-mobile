// Run with bun test src/machines/easyConnectYes.test.js. Whose yes to "Fall back to Easy Connect?" a computer has: only the
// person's own, tapped or scanned on this phone, lets the list go before SSH has checked the computer (remote/listFirst.ts).
// The real code for scanning, for two entries that become one, and for settings sync, over made-up storage.
import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';

const reals = {
  native: { ...(await import('../../modules/ghostex-native/src')) },
  storage: { ...(await import('@react-native-async-storage/async-storage')) },
  credentials: { ...(await import('./credentials')) },
  deviceKey: { ...(await import('./deviceKey')) },
};
/** What the phone keeps, by name; `secrets` is the keychain, by computer. */
let kept = new Map();
let secrets = new Map();
const storage = {
  getItem: async (key) => kept.get(key) ?? null,
  setItem: async (key, value) => void kept.set(key, value),
  removeItem: async (key) => void kept.delete(key),
  getAllKeys: async () => [...kept.keys()],
  multiGet: async (keys) => keys.map((key) => [key, kept.get(key) ?? null]),
  multiSet: async (pairs) => pairs.forEach(([key, value]) => kept.set(key, value)),
  multiRemove: async (keys) => keys.forEach((key) => kept.delete(key)),
};
const secret = (name) => ({
  [`get${name}`]: async (id) => secrets.get(`${name} ${id}`) ?? null,
  [`set${name}`]: async (id, value) => void secrets.set(`${name} ${id}`, value),
});
const names = ['SshKey', 'PublicKey', 'Passphrase', 'TailcatToken', 'EasyConnectAddresses', 'EasyConnectSshKey', 'EasyConnectPublicKey', 'DeviceApiToken', 'DeviceTokenExpiresAt'];
mock.module('@react-native-async-storage/async-storage', () => ({ ...reals.storage, ...storage, default: { ...reals.storage.default, ...storage } }));
mock.module('./credentials', () => ({ ...reals.credentials, ...Object.assign({}, ...names.map(secret)) }));
mock.module('./deviceKey', () => ({ ...reals.deviceKey, hasDeviceKey: () => true, deviceKeyPublic: async () => 'device', deviceKeySign: async () => 'signed' }));
const native = {
  addListener: () => ({ remove() {} }),
  generateSshKey: async () => ({ privateKey: 'private', publicKey: 'public' }),
  tailcatClientPublicKey: async () => 'nodekey:phone',
  startTailcatForward: async () => ({ localPort: 7 }),
  stopTailcatForward: async () => undefined,
  resetHostKey: async () => undefined,
  disconnect: async () => undefined,
};
mock.module('../../modules/ghostex-native/src', () => ({ ...reals.native, GhostexNative: native }));
const phone = { ...reactNative.Platform, constants: { Brand: 'Made', Model: 'Up' } };
mock.module('react-native', () => ({ ...reactNative, Platform: phone }));
const realFetch = globalThis.fetch;
afterAll(() => {
  mock.module('react-native', () => reactNative);
  mock.module('@react-native-async-storage/async-storage', () => reals.storage);
  mock.module('./credentials', () => reals.credentials);
  mock.module('./deviceKey', () => reals.deviceKey);
  mock.module('../../modules/ghostex-native/src', () => reals.native);
  globalThis.fetch = realFetch;
});

const { adoptEasyConnectRoute } = await import('./easyConnectAdopt');
const { sshProofScope } = await import('./computerIdentity');
const { reconcileDuplicateComputers } = await import('./duplicateComputers');
const { encodeSavedAddresses } = await import('./easyConnectAddresses');
const { changeFallback } = await import('./easyConnectFallbackAsk');
const { fallbackChoice, forgetFallbackChoice, personSaidYes } = await import('./easyConnectRoute');
const { GROUP_COMPUTERS_STORAGE_KEY } = await import('./groupEntries');
const { pairEasyConnect } = await import('./pairing');
const { matchPin } = await import('./pairingWords');
const { recordProvenAddress } = await import('./provenComputer');
const { hideSameComputers, SAME_COMPUTER_STORAGE_KEY } = await import('./sameServerHeal');
const { useMachinesStore } = await import('./store');
const { ensureSettingsSyncLoaded } = await import('../settingsSync/settingsSync?easyConnectYes');

/** An address whose computer has the key `key`: a map with the one field the app reads. */
const addressOf = (key) => `tc${Buffer.from([0xa1, 0x61, 0x70, 0x44, key, 1, 2, 3]).toString('base64url')}`;
const listed = (key) => [{ address: addressOf(key), relay: 'one.example', kind: 'ghostex' }];

const before = useMachinesStore.getState().machines;
beforeEach(() => {
  kept = new Map();
  secrets = new Map();
});
afterEach(() => {
  useMachinesStore.setState({ machines: before });
  globalThis.fetch = realFetch;
});

let nth = 0;
/** A computer saved with Tailscale and, when `twice`, a second time with Easy Connect; both know its key. */
async function computer({ twice = false } = {}) {
  nth += 1;
  const tailscale = { id: `yes-${nth}`, name: 'pc', host: `100.64.1.${nth}`, username: 'me', port: 22, savePassword: false, lastConnectedAt: null };
  const easy = { ...tailscale, id: `easy-${nth}`, host: '', transport: 'tailcat', pairedAt: `2026-12-2${nth % 10}T00:00:00.000Z` };
  if (twice) {
    secrets.set(`SshKey ${easy.id}`, 'private');
    secrets.set(`PublicKey ${easy.id}`, 'public');
    secrets.set(`TailcatToken ${easy.id}`, addressOf(nth));
    secrets.set(`EasyConnectAddresses ${easy.id}`, encodeSavedAddresses({ fetchedAt: Date.now(), addresses: listed(nth) }));
  }
  const machines = twice ? [tailscale, easy] : [tailscale];
  useMachinesStore.setState({ machines: [...before, ...machines] });
  await recordProvenAddress(tailscale.id, sshProofScope(tailscale), addressOf(nth));
  return { tailscale, easy, address: addressOf(nth), addresses: listed(nth) };
}
/** Another computer had named the entry `machineId`, which was then added over Easy Connect. */
const named = (machineId, more = {}) =>
  kept.set(GROUP_COMPUTERS_STORAGE_KEY, JSON.stringify({ S1: { machineId, deviceId: 'd', host: null, toldBy: ['S2'], ...more } }));
const entryOf = (id) => useMachinesStore.getState().machines.find((machine) => machine.id === id);

test('a yes the person tapped is theirs, and a no after it is none', async () => {
  const { tailscale } = await computer();
  expect(await personSaidYes(tailscale.id)).toBe(false);
  changeFallback(tailscale, true);
  expect(await personSaidYes(tailscale.id)).toBe(true);
  changeFallback(tailscale, false);
  expect(await personSaidYes(tailscale.id)).toBe(false);
});

test("scanning the computer's Easy Connect code counts as the person's yes", async () => {
  const { tailscale, address, addresses } = await computer();
  globalThis.fetch = async (url) => {
    const result = String(url).endsWith('/api/pairDevice')
      ? { status: 'pending', pendingId: 'p', pin: matchPin('secret', 'device') }
      : { status: 'approved', deviceId: 'd', deviceApiToken: 't', user: 'me', computerName: 'pc', easyConnectAddresses: addresses };
    return new Response(JSON.stringify({ ok: true, result }));
  };
  const paired = await pairEasyConnect({ address, port: 58744, sshPort: 22, name: 'pc', user: 'me', secret: 'secret' });
  expect(paired).toMatchObject({ ok: true, machine: { id: tailscale.id } });
  expect(await fallbackChoice(tailscale.id)).toBe('yes');
  expect(await personSaidYes(tailscale.id)).toBe(true);
});

/** The ways two entries of one computer become one: while the app runs, and at its next start. */
const merges = {
  'while the app runs': async ({ tailscale }) => reconcileDuplicateComputers(tailscale.id, () => undefined),
  'at the start': async ({ tailscale, easy }) => {
    kept.set(SAME_COMPUTER_STORAGE_KEY, JSON.stringify({ hide: { [easy.id]: tailscale.id }, hidden: {} }));
    const machines = await hideSameComputers([tailscale, easy], 'machines.test', new Set([GROUP_COMPUTERS_STORAGE_KEY]));
    useMachinesStore.setState({ machines: [...before, ...machines] });
  },
};
for (const [when, merge] of Object.entries(merges)) {
  test(`two entries of a computer become one ${when}: the yes counts when the person had paired the other one`, async () => {
    const both = await computer({ twice: true });
    await merge(both);
    expect(entryOf(both.tailscale.id).easyConnectPairedAt).toBe(both.easy.pairedAt);
    expect(entryOf(both.easy.id).disabled).toBe(true);
    expect(await fallbackChoice(both.tailscale.id)).toBe('yes');
    expect(await personSaidYes(both.tailscale.id)).toBe(true);
  });

  test(`two entries of a computer become one ${when}: no yes of the person's from one another computer had named`, async () => {
    const both = await computer({ twice: true });
    named(both.easy.id);
    // The question to the person looks for an answer before; at the start nothing has yet.
    if (when === 'while the app runs') expect(await fallbackChoice(both.tailscale.id)).toBeUndefined();
    await merge(both);
    // It still falls back to Easy Connect, as before.
    expect(await fallbackChoice(both.tailscale.id)).toBe('yes');
    expect(await personSaidYes(both.tailscale.id)).toBe(false);
    changeFallback(both.tailscale, true);
    expect(await personSaidYes(both.tailscale.id)).toBe(true);
  });
}

test('an entry the person had paired themself stays theirs when the others name it later', async () => {
  const both = await computer({ twice: true });
  named(both.easy.id, { own: true });
  await adoptEasyConnectRoute(both.tailscale, [both.easy]);
  expect(await personSaidYes(both.tailscale.id)).toBe(true);
});

test("the person's own answer stays theirs when a named entry is merged into the computer", async () => {
  const both = await computer({ twice: true });
  changeFallback(both.tailscale, true);
  named(both.easy.id);
  await adoptEasyConnectRoute(both.tailscale, [both.easy]);
  expect(await personSaidYes(both.tailscale.id)).toBe(true);
});

test('a yes saved before 15.2 counts, unless its Easy Connect came with an entry another computer had named', async () => {
  const old = async (setUp) => {
    const both = await computer({ twice: true });
    kept.set(`easyConnect.fallback.${both.tailscale.id}`, 'yes');
    const tailscale = { ...both.tailscale, easyConnectPairedAt: both.easy.pairedAt };
    useMachinesStore.setState({ machines: [...before, tailscale, ...setUp(both)] });
    return personSaidYes(tailscale.id);
  };
  // Never merged, or with an entry of the person's own.
  expect(await old(() => [])).toBe(true);
  // Hidden, and still there under its own id.
  expect(await old(({ easy }) => (named(easy.id), [{ ...easy, disabled: true }]))).toBe(false);
  // Gone since the last start, which gave its place in the list to the one kept.
  expect(await old(({ tailscale }) => (named(tailscale.id), []))).toBe(false);
  // Named with its Tailscale address: the yes can only have been tapped.
  expect(await old(({ tailscale }) => (named(tailscale.id, { host: tailscale.host }), []))).toBe(true);
});

test('settings that came from another device bring no yes', async () => {
  const { tailscale } = await computer();
  const entries = Object.fromEntries(
    [`easyConnect.fallback.${tailscale.id}`, `easyConnect.fallbackFrom.${tailscale.id}`]
      .flatMap((name) => [name, `general/setting/${name}`])
      .map((key) => [key, { key, value: key.includes('From') ? 'person' : 'yes', hlc: '1', origin: 'laptop' }]),
  );
  kept.set('settingsSync.v1', JSON.stringify({ phoneId: 'phone', entries }));
  await ensureSettingsSyncLoaded();
  expect(await fallbackChoice(tailscale.id)).toBeUndefined();
  expect(await personSaidYes(tailscale.id)).toBe(false);
});

test('storage that does not answer brings no yes, and a computer taken off the phone leaves none behind', async () => {
  const { tailscale } = await computer();
  changeFallback(tailscale, true);
  forgetFallbackChoice(tailscale.id);
  expect([...kept.keys()].filter((key) => key.startsWith('easyConnect.fallback'))).toEqual([]);
  expect(await personSaidYes(tailscale.id)).toBe(false);
  const other = (await computer()).tailscale;
  kept.set(`easyConnect.fallback.${other.id}`, 'yes');
  expect(await fallbackChoice(other.id)).toBe('yes');
  kept.get = () => {
    throw new Error('the storage is locked');
  };
  expect(await personSaidYes(other.id)).toBe(false);
});
