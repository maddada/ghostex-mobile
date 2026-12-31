/** Run with `bun test src/machines/groupComputers.test.ts`: a computer already on this phone isn't added a second time. */

declare const require: (name: string) => any;
const { afterAll, beforeEach, expect, mock, test } = require('bun:test');

const reach = {
  deviceId: 'mesh-1',
  user: 'sam',
  ssh: true,
  sshPort: 22,
  port: 58744,
  tailscale: '100.64.0.7',
  easy: [],
};
/** What the laptop says: it is in the group, and the studio lets this phone in too. */
const view = {
  version: 1,
  state: 'in',
  serverId: 'S2',
  computers: [
    { serverId: 'S2', name: 'Laptop', here: true, online: true, ready: true, reach: null },
    { serverId: 'S1', name: 'Studio', here: false, online: true, ready: true, reach },
  ],
};
const link = {
  route: async () => undefined,
  rpc: async () => ({ error: null, result: view }),
  forgetEndpoint: () => undefined,
  forgetRoute: () => undefined,
};
const machineLink = { ...(await import('../chat/rust/machine-link')) };
mock.module('../chat/rust/machine-link', () => ({ ...machineLink, chatMachineLink: () => link }));
const card = { ...(await import('./phoneCard')) };
mock.module('./phoneCard', () => ({
  ...card,
  phoneCard: async () => ({ body: '{}', signature: '' }),
  cardSshKey: async () => ({ privateKey: 'made-up', publicKey: 'made-up' }),
}));
const deviceKey = { ...(await import('./deviceKey')) };
mock.module('./deviceKey', () => ({ ...deviceKey, hasDeviceKey: () => true }));
const groupTry = { ...(await import('./groupTry')) };
/** Whether a computer takes this phone over the approval for all; null for the real code. */
let takesOver: boolean | null = null;
mock.module('./groupTry', () => ({
  ...groupTry,
  goOn: async (...asked: Parameters<typeof groupTry.goOn>) => takesOver ?? groupTry.goOn(...asked),
}));
afterAll(() => {
  mock.module('./groupTry', () => groupTry);
  mock.module('../chat/rust/machine-link', () => machineLink);
  mock.module('./phoneCard', () => card);
  mock.module('./deviceKey', () => deviceKey);
});

const { normalizeMobileSummary } = await import('../contract/mobileSummary');
const { emptyMachineInventory, useInventoryStore } = await import('../inventory/store');
const { useMachinesStore } = await import('./store');
const { checkGroup } = await import('./groupComputers');
const { groupEntries } = await import('./groupEntries');
type MachineRecord = import('./store').MachineRecord;

const entry = (id: string, host: string): MachineRecord => ({
  id,
  name: id,
  host,
  username: 'sam',
  port: 22,
  savePassword: false,
  lastConnectedAt: null,
});

/** The computer behind the entry `id` answers with its list. */
function hears(id: string, serverId: string): void {
  const summary = normalizeMobileSummary({
    ok: true,
    projects: [{ projectId: 'P1', name: 'shop', path: '/home/sam/shop' }],
    sessions: [{ projectId: 'P1', sessionId: 'G1', provider: 'zmx', globalRef: `${serverId}:P1:G1`, title: 'Chat' }],
  });
  useInventoryStore.setState((state) => ({
    inventoriesByMachineId: {
      ...state.inventoriesByMachineId,
      [id]: { ...emptyMachineInventory(), summary, hasLoaded: true, lastError: null, loadedAt: 1 },
    },
  }));
}

beforeEach(() => {
  takesOver = null;
  useInventoryStore.setState({ inventoriesByMachineId: {} });
  useMachinesStore.setState({ hydrated: true, machines: [entry('laptop', 'laptop'), entry('typed', 'studio')] });
  hears('laptop', 'S2');
});
const ids = () => useMachinesStore.getState().machines.map(({ id }) => id);

test('a computer the person typed in is waited for, not saved a second time', async () => {
  setTimeout(() => hears('typed', 'S1'), 300);
  await checkGroup(entry('laptop', 'laptop'));
  expect(ids()).toEqual(['laptop', 'typed']);
});

test('a computer this phone does not have is added', async () => {
  hears('typed', 'S3');
  await checkGroup(entry('laptop', 'laptop'));
  expect(ids().length).toBe(3);
  expect(useMachinesStore.getState().machines[2]).toMatchObject({
    name: 'Studio',
    host: '100.64.0.7',
    deviceId: 'mesh-1',
  });
});

test('a computer the person had paired themself is still known as theirs after the approval for all took it over', async () => {
  (await groupEntries()).delete('S1');
  const paired = { deviceId: 'own-1', pairedAt: '2026-12-01T00:00:00Z', gxserverPort: 58744 };
  useMachinesStore.setState({ machines: [entry('laptop', 'laptop'), { ...entry('scanned', '100.64.0.7'), ...paired }] });
  hears('scanned', 'S1');
  takesOver = true;
  await checkGroup(entry('laptop', 'laptop'));
  expect((await groupEntries()).get('S1')).toMatchObject({ machineId: 'scanned', deviceId: 'mesh-1', own: true });
});
