// A kept message remembers its pairing: an entry has a new mark on the disk before it has a new address.
import { afterAll, beforeEach, expect, mock, test } from 'bun:test';

const real = { ...(await import('./credentials')) };
const storage = (await import('@react-native-async-storage/async-storage')).default;
const setItem = storage.setItem;
/** What reached the disk, in order: the saved list, or a computer's new address. */
const saved = [];
let listFails = false;
let addressFails = false;
let address = null;
const nothing = async () => undefined;
mock.module('./credentials', () => ({
  ...real,
  getTailcatToken: async () => address,
  setTailcatToken: async (_id, token) => {
    if (addressFails) throw new Error('the app ends here');
    saved.push(['address', token]);
  },
  getSavedPassword: async () => null,
  setSavedPassword: nothing,
  deleteSavedPassword: nothing,
  getEasyConnectAddresses: async () => null,
  setEasyConnectAddresses: nothing,
  setEasyConnectSshKey: nothing,
  setEasyConnectPublicKey: nothing,
}));
storage.setItem = async (key, value) => {
  if (key !== 'machines.v1') return;
  if (listFails) throw new Error('no room');
  saved.push(['list', JSON.parse(value)[0]]);
};
const { useMachinesStore } = await import('./store');
const { markedPairings, pairingMarksOf } = await import('./pairingMark');
const before = useMachinesStore.getState();
afterAll(() => {
  mock.module('./credentials', () => real);
  storage.setItem = setItem;
  useMachinesStore.setState(before, true);
});

const pc = { name: 'Studio', host: 'studio', username: 'me', port: 22, savePassword: false, transport: 'ssh' };
const update = (input) => useMachinesStore.getState().updateMachine('pc', { ...pc, ...input });
const now = () => useMachinesStore.getState().machines[0];
beforeEach(() => {
  saved.length = 0;
  [listFails, addressFails, address] = [false, false, null];
  useMachinesStore.setState({ machines: [{ ...pc, id: 'pc', lastConnectedAt: null, pairingMark: 'first' }] });
});

test('the new mark is saved before the new address, also when the app ends in between', async () => {
  expect((await update({ transport: 'tailcat', tailcatToken: 'tc-new' })).ok).toBe(true);
  expect(saved[0][0]).toBe('list');
  expect(saved[0][1]).toMatchObject({ host: 'studio', transport: 'ssh' });
  const mark = saved[0][1].pairingMark;
  expect(mark).not.toBe('first');
  expect(saved[1]).toEqual(['address', 'tc-new']);
  expect(saved.at(-1)[1]).toMatchObject({ transport: 'tailcat', pairingMark: mark });
  expect(now().pairingMark).toBe(mark);
});

test('the app ends before the new address is saved: what waits is for the pairing before', async () => {
  addressFails = true;
  await expect(update({ transport: 'tailcat', tailcatToken: 'tc-new' })).rejects.toThrow();
  expect(saved).toHaveLength(1);
  expect(saved[0][1].pairingMark).not.toBe('first');
});

test('without the new mark on the disk the entry keeps its address', async () => {
  listFails = true;
  expect((await update({ host: 'another' })).ok).toBe(false);
  expect(saved).toEqual([]);
  expect(now().host).toBe('studio');
});

test('another host or port is another pairing, another name or password is not', async () => {
  await update({ name: 'Office' });
  expect(now()).toMatchObject({ name: 'Office', pairingMark: 'first' });
  await update({ host: 'another' });
  const second = now().pairingMark;
  expect(second).not.toBe('first');
  await update({ host: 'another', port: 2222 });
  expect([second, 'first']).not.toContain(now().pairingMark);
});

test('an Easy Connect address with another key is another pairing, a new address with the same key is not', async () => {
  // `{ p: <key>, x: <more> }` as an address writes it.
  const addressOf = (key, more) =>
    `tc${Buffer.from([0xa2, 0x61, 0x70, 0x42, key, key, 0x61, 0x78, more]).toString('base64url')}`;
  address = addressOf(1, 1);
  useMachinesStore.setState({ machines: [{ ...now(), transport: 'tailcat' }] });
  await update({ transport: 'tailcat', tailcatToken: addressOf(1, 2) });
  expect(now().pairingMark).toBe('first');
  await update({ transport: 'tailcat', tailcatToken: addressOf(2, 1) });
  expect(now().pairingMark).not.toBe('first');
});

test('an entry that lost its Easy Connect route is paired anew', async () => {
  useMachinesStore.setState({ machines: [{ ...now(), easyConnectPairedAt: '2026-11-12T00:00:00Z' }] });
  await update({ host: 'another' });
  expect(now().easyConnectPairedAt).toBeUndefined();
  expect(saved[0][1].pairingMark).toBe(now().pairingMark);
  expect(now().pairingMark).not.toBe('first');
});

test('back at the address before, the mark before counts again once that address is saved', async () => {
  await update({ host: 'another', addressTry: 'starts' });
  saved.length = 0;
  await update({ host: 'studio', addressTry: 'goesBack' });
  expect(saved.map(([, entry]) => entry.pairingMark)).not.toContain('first');
  await useMachinesStore.getState().endAddressTry('pc');
  expect(now()).toMatchObject({ host: 'studio', pairingMark: 'first' });
  expect(saved.at(-1)[1]).toMatchObject({ host: 'studio', pairingMark: 'first' });
  expect(saved.at(-1)[1]).not.toHaveProperty('markBefore');
});

test('a try that stays keeps its own mark, and a later way back is a new pairing', async () => {
  await update({ host: 'another', addressTry: 'starts' });
  const tried = now().pairingMark;
  await useMachinesStore.getState().endAddressTry('pc');
  expect(now().pairingMark).toBe(tried);
  await update({ host: 'studio', addressTry: 'goesBack' });
  await useMachinesStore.getState().endAddressTry('pc');
  expect(['first', tried]).not.toContain(now().pairingMark);
});

test('a Save that changes no address, but ends after the entry went back, does not keep the mark before', async () => {
  await update({ host: 'another', addressTry: 'starts' });
  const renaming = update({ name: 'Office', host: 'another' });
  const back = useMachinesStore.getState().machines.map((entry) => ({ ...entry, host: 'studio' }));
  useMachinesStore.setState({ machines: back.map((entry) => ({ ...entry, pairingMark: 'first', markBefore: undefined })) });
  await renaming;
  expect(now()).toMatchObject({ name: 'Office', host: 'another' });
  expect(now().pairingMark).not.toBe('first');
});

test('another user name is another Ghostex, and a reset host key may be another computer', async () => {
  await update({ username: 'you' });
  const second = now().pairingMark;
  expect(second).not.toBe('first');
  const { markAddressAnew } = useMachinesStore.getState();
  await markAddressAnew('elsewhere', 22);
  expect(now().pairingMark).toBe(second);
  await markAddressAnew(' Studio', 22);
  expect(now().pairingMark).not.toBe(second);
  expect(saved.at(-1)[1].pairingMark).toBe(now().pairingMark);
});

test('entries from before get a mark, and the others keep theirs', () => {
  let next = 0;
  const mark = () => `new-${(next += 1)}`;
  const marked = markedPairings([{ id: 'a' }, { id: 'b', pairingMark: 'b1' }, { id: 'c' }], mark);
  expect([...pairingMarksOf(marked)]).toEqual([
    ['a', 'new-1'],
    ['b', 'b1'],
    ['c', 'new-2'],
  ]);
  expect(markedPairings(marked, mark)).toBe(marked);
  expect([...pairingMarksOf([{ id: 'a' }])]).toEqual([]);
});
