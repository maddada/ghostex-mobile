declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toEqual(expected: unknown): void };

/** Run with `bun test src/contract/workerFolders.test.ts`: a folder only a worker made a project is no project of the user's. */
import type { MachineInventory } from '../inventory/store';
import type { MachineRecord } from '../machines/store';

const { parseMobileSummary } = await import('./mobileSummary/parseSummary');
const { projectHeaderOf } = await import('./grouping');
const { buildDrawerList } = await import('../components/sessions/drawerModel');

const chat = (sessionId: string, projectId: string, more: object = {}) => ({
  sessionId,
  projectId,
  projectPath: `/${projectId}`,
  title: sessionId,
  displayTitle: sessionId,
  provider: 'zmx',
  zmxName: sessionId,
  kind: 'agent',
  status: 'idle',
  isLive: true,
  globalRef: sessionId,
  ...more,
});
const worker = { coordinatorProjectId: 'shop', coordinatorSessionId: 'lead', coordinatorRole: 'thread' };
const lead = chat('lead', 'shop', { coordinatorRole: 'coordinator' });
const shop = { projectId: 'shop', name: 'shop', path: '/shop' };
const clock = { projectId: 'clock', name: 'clock', path: '/clock', addedByAgent: true };
const remote = { gitRemoteOriginUrl: 'https://github.com/example/clock.git', gitRepositoryRootPath: '/clock' };

type Computer = { sessions: object[]; projects: object[]; more?: object };

/** Each listed project with the chats under it, one inside a coordinator's fold included. */
function listed(...computers: Computer[]): Record<string, string[]> {
  const ids = computers.map((_, index) => `m${index}`);
  const blocks = buildDrawerList({
    machines: ids.map((id) => ({ id, name: id, host: id }) as unknown as MachineRecord),
    selectedMachineId: ids[0]!,
    inventoriesByMachineId: Object.fromEntries(
      computers.map(({ sessions, projects, more }, index) => {
        const summary = parseMobileSummary(JSON.stringify({ sessions, projects, ...more }));
        return [ids[index]!, { summary, lastError: null, hasLoaded: true } as unknown as MachineInventory];
      }),
    ),
    selectedSpaceId: null,
    selectedWorkspaceId: null,
    collapse: {
      expandedProjectsByMachine: { m0: ['shop', 'clock', 'clock2', 'tree'].map((id) => `id:${id}`) },
      expandedCollectionsByMachine: {},
      expandedGroupsByMachine: {},
      collapsedSessionKindsByMachine: {},
    },
    expandedCoordinatorKeys: new Set(['shop:lead', 'shop\nlead']),
  } as unknown as Parameters<typeof buildDrawerList>[0]);
  return Object.fromEntries(
    blocks.flatMap((block) =>
      block.kind === 'project'
        ? [[block.card.header.projectId, block.card.children.flatMap((i) => (i.type === 'SESSION' ? [i.session.sessionId] : []))]]
        : [],
    ),
  );
}

test('a folder only a worker made a project is not listed, during its work or after', () => {
  const working = listed({ sessions: [lead, chat('build', 'clock', { ...worker, status: 'working' })], projects: [shop, clock] });
  expect(Object.keys(working)).toEqual(['shop']);
  expect(Object.keys(listed({ sessions: [lead], projects: [shop, clock] }))).toEqual(['shop']);
  // The same folder, added by the user.
  const added = { ...clock, addedByAgent: undefined };
  expect(Object.keys(listed({ sessions: [lead], projects: [shop, added] }))).toEqual(['shop', 'clock']);
});

test('it is listed while it holds a chat of its own', () => {
  const own = listed({ sessions: [lead, chat('mine', 'clock')], projects: [shop, clock] });
  expect(own.clock).toEqual(['mine']);
  // Its coordinator is gone, so nothing else lists the worker.
  expect(listed({ sessions: [chat('build', 'clock', worker)], projects: [shop, clock] }).clock).toEqual(['build']);
});

test("the user's own copy or worktree keeps the entry", () => {
  const marked = { ...clock, ...remote };
  const mine = { projectId: 'clock2', name: 'clock2', path: '/clock2', ...remote, gitRepositoryRootPath: '/clock2' };
  expect(Object.keys(listed({ sessions: [], projects: [marked, mine] }))).toEqual(['clock']);
  expect(Object.keys(listed({ sessions: [], projects: [marked] }, { sessions: [], projects: [mine] }))).toEqual(['clock']);
  const both = { ...mine, addedByAgent: true };
  expect(Object.keys(listed({ sessions: [], projects: [marked, both] }))).toEqual([]);
  expect(Object.keys(listed({ sessions: [], projects: [marked] }, { sessions: [], projects: [both] }))).toEqual([]);
  const tree = { projectId: 'tree', name: 'tree', path: '/tree', worktree: { parentProjectId: 'clock', name: 'tree' } };
  expect(Object.keys(listed({ sessions: [], projects: [clock, tree] }))).toEqual(['clock']);
});

test("a worker's menus still find the folder it works in", () => {
  const sessions = [lead, chat('build', 'clock', worker)];
  const summary = parseMobileSummary(JSON.stringify({ sessions, projects: [shop, clock] }))!;
  expect(projectHeaderOf('m0', summary, 'clock', { throughCollections: true })?.projectPath).toEqual('/clock');
});
