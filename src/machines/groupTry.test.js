// What waits for a computer goes again after a try at another address, but only when nothing else changed meanwhile.
import { afterAll, beforeEach, expect, mock, test } from 'bun:test';

const real = {
  credentials: { ...(await import('./credentials')) },
  link: { ...(await import('../chat/rust/machine-link')) },
  card: { ...(await import('./phoneCard')) },
};
/** The secure store, by what is kept. */
let kept = {};
/** What happens while the computer at the new address is asked. */
let meanwhile = async () => undefined;
/** What happens as something is written to the secure store. */
let onWrite = async () => undefined;
const names = ['DeviceApiToken', 'DeviceTokenExpiresAt', 'EasyConnectAddresses', 'EasyConnectPublicKey'];
names.push('EasyConnectSshKey', 'PublicKey', 'SshKey', 'Passphrase', 'CredentialsBefore', 'TailcatToken');
const secure = {};
for (const name of names) {
  secure[`get${name}`] = async () => kept[name] ?? null;
  secure[`set${name}`] = async (_id, value) => {
    kept[name] = value;
    await onWrite(name);
  };
}
mock.module('./credentials', () => ({
  ...real.credentials,
  ...secure,
  readPassphrase: secure.getPassphrase,
  readPublicKey: secure.getPublicKey,
  readSshKey: secure.getSshKey,
  getSavedPassword: async () => null,
  setSavedPassword: async () => undefined,
  deleteSavedPassword: async () => undefined,
}));
const link = { forgetEndpoint() {}, forgetRoute() {}, newRoute: () => meanwhile() };
mock.module('../chat/rust/machine-link', () => ({ ...real.link, chatMachineLink: () => link }));
mock.module('./phoneCard', () => ({ ...real.card, cardSshKey: async () => ({ privateKey: 'card', publicKey: 'card' }) }));
const { useMachinesStore } = await import('./store');
const { endOpenTry, goOn } = await import('./groupTry');
const before = useMachinesStore.getState();
afterAll(() => {
  mock.module('./credentials', () => real.credentials);
  mock.module('../chat/rust/machine-link', () => real.link);
  mock.module('./phoneCard', () => real.card);
  useMachinesStore.setState(before, true);
});

const pc = { id: 'pc', name: 'Studio', host: 'old', username: 'sam', port: 22, savePassword: false, transport: 'ssh' };
const store = () => useMachinesStore.getState();
const now = () => store().machines[0];
/** Each try has its own address, because one that failed rests for a while. */
let tries = 0;
const tryAnother = () => goOn('pc', 'mesh-1', { key: false, to: { host: `new-${(tries += 1)}`, port: 22 } });
/** The app ends while the new address is asked, and is opened again. */
async function endedDuring() {
  const open = Promise.withResolvers();
  meanwhile = () => (open.resolve(), new Promise(() => {}));
  void tryAnother();
  await open.promise;
  expect(now().host).toBe(`new-${tries}`);
  useMachinesStore.setState({ machines: JSON.parse(JSON.stringify(store().machines)) });
}
/** The try ends in the running app, or by what the next start does. */
const ways = {
  running: async (change) => {
    meanwhile = change;
    expect(await tryAnother()).toBe(false);
  },
  'closed and opened again': async (change) => {
    await endedDuring();
    await change();
    await endOpenTry('pc');
  },
};
beforeEach(() => {
  kept = { DeviceApiToken: 'token' };
  onWrite = async () => undefined;
  useMachinesStore.setState({ machines: [{ ...pc, lastConnectedAt: null, deviceId: 'd', pairingMark: 'first' }] });
});

for (const [way, tried] of Object.entries(ways)) {
  test(`nothing answers at the new address: the mark before counts again (${way})`, async () => {
    let during;
    await tried(async () => (during = now().pairingMark));
    expect(during).not.toBe('first');
    expect(now()).toMatchObject({ host: 'old', pairingMark: 'first' });
    expect(now().markBefore).toBeUndefined();
    expect(kept.DeviceApiToken).toBe('token');
  });

  test(`the person changes the user name during the try: it stays a new pairing (${way})`, async () => {
    await tried(async () => {
      const { name, host, port, savePassword, transport } = now();
      const saved = await store().updateMachine('pc', { name, host, port, savePassword, transport, username: 'kim' });
      expect(saved.ok).toBe(true);
    });
    expect(now()).toMatchObject({ host: 'old', username: 'kim' });
    expect(now().pairingMark).not.toBe('first');
  });

  test(`the host key of the address before is reset during the try: it stays a new pairing (${way})`, async () => {
    await tried(() => store().markAddressAnew('OLD', 22));
    expect(now().host).toBe('old');
    expect(now().pairingMark).not.toBe('first');
  });
}

// Before the address is back, and after it.
for (const written of ['EasyConnectAddresses', 'DeviceApiToken']) {
  test(`the host key of the address before is reset while the entry goes back there (${written})`, async () => {
    let host = null;
    meanwhile = async () => {
      onWrite = async (name) => {
        if (name !== written || host !== null) return;
        host = now().host;
        await store().markAddressAnew('old', 22);
      };
    };
    expect(await tryAnother()).toBe(false);
    expect(host).toBe(written === 'DeviceApiToken' ? 'old' : `new-${tries}`);
    expect(now().host).toBe('old');
    expect(now().pairingMark).not.toBe('first');
  });
}

test('the computer answers at the new address: the entry stays there, as a new pairing', async () => {
  meanwhile = async () => void (kept.DeviceApiToken = 'given');
  expect(await tryAnother()).toBe(true);
  expect(now().host).toBe(`new-${tries}`);
  expect(now().pairingMark).not.toBe('first');
  expect(now().markBefore).toBeUndefined();
});
