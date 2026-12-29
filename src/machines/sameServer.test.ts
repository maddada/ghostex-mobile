/** Run with `bun test src/machines/sameServer.test.ts`: a computer that is saved twice shows its chats once. */

declare const require: (name: string) => any;
const { afterAll, beforeEach, expect, mock, test } = require('bun:test');

const realAsyncStorage = { ...(await import('@react-native-async-storage/async-storage')) };
const stored = new Map<string, string>();
mock.module('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => stored.get(key) ?? null,
    setItem: async (key: string, value: string) => void stored.set(key, value),
    removeItem: async (key: string) => void stored.delete(key),
    getAllKeys: async () => [...stored.keys()],
    multiGet: async (keys: string[]) => keys.map((key) => [key, stored.get(key) ?? null]),
    multiSet: async (pairs: [string, string][]) => pairs.forEach(([key, value]) => stored.set(key, value)),
    multiRemove: async (keys: string[]) => keys.forEach((key) => stored.delete(key)),
  },
}));
afterAll(() => {
  stored.clear();
  mock.module('@react-native-async-storage/async-storage', () => realAsyncStorage);
});

const { mergeComputers } = await import('../contract/mergedComputers');
const { normalizeMobileSummary } = await import('../contract/mobileSummary');
const { buildDrawerList } = await import('../components/sessions/drawerModel');
const { listsOfOneComputer, oneEntryPerComputer } = await import('./sameServer');
const { pushMachineId } = await import('../notifications/pushMessage');
const { hideSameComputers, movesSavedData, noteSameComputer, SAME_COMPUTER_STORAGE_KEY } =
  await import('./sameServerHeal');
type MachineRecord = import('./store').MachineRecord;

const entry = (id: string, more: Partial<MachineRecord> = {}): MachineRecord => ({
  id,
  name: id,
  host: `${id}.example`,
  username: 'sam',
  port: 22,
  savePassword: false,
  lastConnectedAt: null,
  ...more,
});

/** What the computer `serverId` answers, read anew each time as each entry does. */
const answer = (serverId: string, project = 'P1') => {
  const summary = normalizeMobileSummary({
    ok: true,
    projects: [
      { projectId: project, name: 'shop', path: '/home/sam/shop', gitRemoteOriginUrl: 'git@example.com:sam/shop.git' },
    ],
    sessions: ['G1', 'G2'].map((sessionId) => ({
      projectId: project,
      sessionId,
      provider: 'zmx',
      globalRef: `${serverId}:${project}:${sessionId}`,
      title: `Chat ${sessionId}`,
      agent: 'claude',
      status: 'idle',
      isRunning: true,
      createdAt: '2026-12-20T10:00:00Z',
      lastActiveAt: '2026-12-20T10:00:00Z',
    })),
  });
  return { summary: summary!, lastError: null as string | null, fromCache: false, hasLoaded: true, loadedAt: 1 };
};
type Lists = Record<string, ReturnType<typeof answer>>;

/** The chats the one list of every computer draws, as `entry:chat`. */
function drawn(machines: MachineRecord[], lists: Lists): string[] {
  const blocks = buildDrawerList({
    machines,
    selectedMachineId: machines[0]!.id,
    inventoriesByMachineId: lists as never,
    selectedSpaceId: 'other',
    selectedWorkspaceId: null,
    collapse: {
      expandedProjectsByMachine: { [machines[0]!.id]: ['id:P1'] },
      expandedCollectionsByMachine: {},
      expandedGroupsByMachine: {},
      collapsedSessionKindsByMachine: {},
    },
  });
  return blocks.flatMap((block) =>
    block.kind === 'project'
      ? block.card.children.flatMap((item) =>
          item.type === 'SESSION' ? [`${item.machineId}:${item.session.sessionId}`] : [],
        )
      : [],
  );
}

beforeEach(() => stored.clear());

test('a computer saved under two addresses draws each chat once', () => {
  const machines = [entry('old'), entry('new')];
  const lists: Lists = { old: answer('S1'), new: answer('S1') };
  const merged = mergeComputers(machines.map(({ id }) => ({ machineId: id, summary: lists[id]!.summary })));
  expect(merged.summary.sessions.map((session) => session.sessionId)).toEqual(['G1', 'G2']);
  expect(oneEntryPerComputer(machines, lists).map(({ id }) => id)).toEqual(['old']);
  expect(drawn(machines, lists)).toEqual(['old:G1', 'old:G2']);
});

test('the entry that answers stands for the computer, then the open or selected one, then the one read last', () => {
  const machines = [entry('old'), entry('new')];
  const lists: Lists = { old: answer('S1'), new: answer('S1') };
  const shown = (prefer: string[] = []) => oneEntryPerComputer(machines, lists, prefer).map(({ id }) => id);
  expect(shown(['new'])).toEqual(['new']);
  lists.new!.lastError = 'gone';
  expect(shown(['new'])).toEqual(['old']);
  lists.old!.lastError = 'gone';
  lists.new!.loadedAt = 2;
  expect(shown()).toEqual(['new']);
});

test('two computers stay two, also with the same short id or no chats', () => {
  const machines = [entry('a'), entry('b')];
  expect(oneEntryPerComputer(machines, { a: answer('S1'), b: answer('S2') })).toBe(machines);
  expect(oneEntryPerComputer(machines, { a: answer('S1'), b: answer('S1', 'P2') })).toBe(machines);
  expect(oneEntryPerComputer(machines, {})).toBe(machines);
  expect(listsOfOneComputer(answer('S1').summary, null)).toBe(false);
});

test('at the next start the extra entry is hidden, keeps its login and hands its data over', async () => {
  const typed = entry('old', { savePassword: true });
  const paired = entry('new', { deviceId: 'mesh-1' });
  const machines = [typed, paired];
  const lists: Lists = { old: answer('S1'), new: answer('S1') };
  stored.set('machines.selectedId', 'old');
  stored.set('drafts:old:G1', 'half a sentence');
  await noteSameComputer('old', machines, lists, () => true);
  expect(await movesSavedData()).toBe(true);
  const next = await hideSameComputers(machines, 'machines.v1', new Set());
  expect(await movesSavedData()).toBe(false);
  expect(next.map(({ id, disabled }) => [id, disabled === true])).toEqual([
    ['old', true],
    ['new', false],
  ]);
  expect(next[0]).toMatchObject(typed);
  expect(stored.get('machines.selectedId')).toBe('new');
  expect(stored.get('drafts:new:G1')).toBe('half a sentence');
  expect(JSON.parse(stored.get('machines.v1')!)).toEqual(next);
  // Shown again by the person: it stays.
  expect(JSON.parse(stored.get(SAME_COMPUTER_STORAGE_KEY)!)).toEqual({ hide: {}, hidden: { old: 'new' } });
  // A notification sent before that names the hidden entry: its tap opens the kept one.
  expect(pushMachineId('old', [paired])).toBe('new');
  expect(pushMachineId('gone', [paired])).toBe(null);
  expect(await hideSameComputers(machines, 'machines.v1', new Set())).toBe(machines);
});

test('an entry is not hidden when neither gets there from anywhere', async () => {
  const machines = [entry('wifi'), entry('cable')];
  await noteSameComputer('wifi', machines, { wifi: answer('S1'), cable: answer('S1') }, () => false);
  expect(stored.has(SAME_COMPUTER_STORAGE_KEY)).toBe(false);
});
