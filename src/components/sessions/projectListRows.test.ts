import { sessionItemCoordinatorKey } from '../../contract/grouping';
import { normalizeMobileSummary } from '../../contract/mobileSummary/parseSummary';
import type { MachineInventory } from '../../inventory/store';
import type { MachineRecord } from '../../machines/store';
import { ACTIVE_SPACE_ID } from '../../spaces/activeProjects';
import { buildDrawerList, type DrawerCollapseInput } from './drawerModel';
import { projectListRows, reuseRows } from './projectListRows';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void; toEqual(expected: unknown): void };

const NOW = Date.now();

/** A computer with one project of the same repository and these chats. */
function computer(sessions: Record<string, unknown>[]): MachineInventory {
  const at = new Date(NOW - 60_000).toISOString();
  const summary = normalizeMobileSummary({
    projects: [{ projectId: 'P', name: 'shop', path: '~/code/shop', gitRemoteOriginUrl: 'git@example.com:a/shop.git' }],
    sessions: sessions.map((session) => ({
      provider: 'zmx',
      projectId: 'P',
      title: session.sessionId,
      activity: 'working',
      lastInteractionAt: at,
      ...session,
    })),
    sidebarActiveProjects: true,
  });
  return { summary, hasLoaded: true, lastError: null } as unknown as MachineInventory;
}

test('A coordinator on another computer opens in the list of every computer, by the fold of the computer whose list it is', () => {
  const inventoriesByMachineId = {
    here: computer([{ sessionId: 'S' }]),
    there: computer([
      { sessionId: 'C', coordinatorRole: 'coordinator' },
      { sessionId: 'W', coordinatorProjectId: 'P', coordinatorSessionId: 'C', startedByCoordinator: true },
    ]),
  };
  const rows = (expandedCoordinatorsByMachine: Record<string, string[]>) => {
    const none: DrawerCollapseInput = {
      expandedProjectsByMachine: {},
      expandedCollectionsByMachine: {},
      expandedGroupsByMachine: {},
      collapsedSessionKindsByMachine: {},
    };
    const list = (collapse: DrawerCollapseInput) =>
      projectListRows(
        buildDrawerList({
          nowMs: NOW,
          machines: [{ id: 'here', name: 'here' }, { id: 'there', name: 'there' }] as MachineRecord[],
          selectedMachineId: 'here',
          inventoriesByMachineId,
          selectedSpaceId: ACTIVE_SPACE_ID,
          selectedWorkspaceId: null,
          collapse,
        }),
        null,
      );
    const open = list(none).flatMap((row) => (row.kind === 'project' ? [row.header.projectKey] : []));
    return list({ ...none, expandedProjectsByMachine: { here: open }, expandedCoordinatorsByMachine }).flatMap((row) =>
      row.kind === 'chat' ? [row] : [],
    );
  };
  const ids = (shown: ReturnType<typeof rows>) => shown.map((row) => row.item.session.sessionId).sort();
  const closed = rows({});
  expect(ids(closed)).toEqual(['C', 'S']);
  const coordinator = closed.find((row) => row.item.session.sessionId === 'C')!;
  expect(coordinator.machineId).toBe('here');
  expect(coordinator.item.machineId).toBe('there');
  const key = sessionItemCoordinatorKey(coordinator.item);
  expect(ids(rows({ [coordinator.item.machineId]: [key] }))).toEqual(['C', 'S']);
  expect(ids(rows({ [coordinator.machineId]: [key] }))).toEqual(['C', 'S', 'W']);
});

test('A list built anew keeps the rows that say the same, so only the others are drawn again', () => {
  const inventoriesByMachineId = { here: computer([{ sessionId: 'S' }, { sessionId: 'T' }]) };
  const build = (open: string[]) =>
    projectListRows(
      buildDrawerList({
        nowMs: NOW,
        machines: [{ id: 'here', name: 'here' }] as MachineRecord[],
        selectedMachineId: 'here',
        inventoriesByMachineId,
        selectedSpaceId: ACTIVE_SPACE_ID,
        selectedWorkspaceId: null,
        collapse: {
          expandedProjectsByMachine: { here: open },
          expandedCollectionsByMachine: {},
          expandedGroupsByMachine: {},
          collapsedSessionKindsByMachine: {},
        },
      }),
      null,
    );
  const open = build([]).flatMap((row) => (row.kind === 'project' ? [row.header.projectKey] : []));
  const before = build(open);
  expect(reuseRows(before, build(open)) === before).toBe(true);
  const closed = reuseRows(before, build([]));
  expect(closed.map((row) => row.kind)).toEqual(['project']);
  const opened = reuseRows(closed, build(open));
  expect(opened.filter((row) => !before.some((old) => old.key === row.key))).toEqual([]);
  // Only the project itself says something else; its chats are the computer's own, so they say the same.
  expect(reuseRows(before, build(open)).every((row, index) => row === before[index])).toBe(true);
});
