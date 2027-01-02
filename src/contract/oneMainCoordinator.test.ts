declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toEqual(expected: unknown): void; toBe(expected: unknown): void };

import { parseMobileSummary } from './mobileSummary';
import { mainCoordinatorToWriteTo, withOneMainCoordinator, type ComputerList } from './oneMainCoordinator';

// The same cases as packages/gx-core/tests/one_main_coordinator.rs.
const EARLY = '2026-11-01T00:00:00.000Z';
const LATE = '2026-12-01T00:00:00.000Z';
const PICKED = '2026-12-20T10:00:00.000Z';

type Made = { projectId: string; createdAt: string; mainCoordinatorPickedAt?: string; path?: string; parent?: string };

function list(projects: Made[], extra: Partial<ComputerList> = {}, settings = {}): ComputerList {
  const summary = parseMobileSummary(
    JSON.stringify({
      capabilities: { oneMainCoordinator: true },
      ...settings,
      projects: projects.map(({ projectId, path = '/home/me/garden', parent }) => ({
        projectId,
        path,
        name: projectId,
        gitRemoteOriginUrl: 'git@github.com:example/garden.git',
        gitRepositoryRootPath: path,
        ...(parent === undefined ? {} : { worktree: { parentProjectId: parent, name: 'work', branch: 'work' } }),
      })),
      sessions: projects.map(({ projectId, createdAt, mainCoordinatorPickedAt }) => ({
        provider: 'zmx',
        sessionId: `${projectId}-lead`,
        projectId,
        createdAt,
        mainCoordinatorPickedAt,
        title: projectId,
        status: 'running',
        coordinatorRole: 'coordinator',
        isMainCoordinator: true,
      })),
    }),
  );
  return { summary, hasLoaded: true, lastError: null, ...extra };
}

const crowns = (lists: Record<string, ComputerList>): string[] =>
  Object.values(withOneMainCoordinator(lists))
    .flatMap(({ summary }) => summary?.sessions ?? [])
    .filter((session) => session.isMainCoordinator)
    .map((session) => session.projectId)
    .sort();

test('two computers with one project show one crown, by the last pick, else the oldest', () => {
  const desk = (createdAt: string, mainCoordinatorPickedAt?: string) =>
    list([{ projectId: 'DESK', createdAt, mainCoordinatorPickedAt }]);
  const laptop = (createdAt: string, mainCoordinatorPickedAt?: string) =>
    list([{ projectId: 'LAP', createdAt, mainCoordinatorPickedAt }]);
  expect(crowns({ a: desk(EARLY), b: laptop(LATE) })).toEqual(['DESK']);
  expect(crowns({ a: laptop(EARLY), b: desk(LATE) })).toEqual(['LAP']);
  expect(crowns({ a: desk(EARLY), b: laptop(LATE, PICKED) })).toEqual(['LAP']);
  expect(crowns({ a: desk(EARLY, PICKED), b: laptop(LATE, '2026-12-20T13:30:00.000+04:00') })).toEqual(['DESK']);
});

test('settling again changes nothing, and a pick on the other computer gives the crown back', () => {
  const a = list([{ projectId: 'DESK', createdAt: EARLY }]);
  const first = withOneMainCoordinator({ a, b: list([{ projectId: 'LAP', createdAt: LATE }]) });
  expect(withOneMainCoordinator(first)).toBe(first);
  const b = list([{ projectId: 'LAP', createdAt: LATE, mainCoordinatorPickedAt: PICKED }]);
  expect(crowns({ ...first, b })).toEqual(['LAP']);
  expect(crowns({ a: withOneMainCoordinator({ ...first, b }).a! })).toEqual(['DESK']);
});

test('a computer that is away keeps the crown, and the one here is written to', () => {
  const a = list([{ projectId: 'DESK', createdAt: LATE }]);
  const b = list([{ projectId: 'LAP', createdAt: EARLY }]);
  const away = { ...b, lastError: 'Not connected' };
  expect(crowns({ a, b: away })).toEqual(['LAP']);
  expect(mainCoordinatorToWriteTo({ a, b }, 'a', 'DESK')?.machineId).toBe('b');
  expect(mainCoordinatorToWriteTo({ a, b: away }, 'a', 'DESK')?.machineId).toBe('a');
  const hidden = list([{ projectId: 'DESK', createdAt: LATE }], {}, { sidebarHideDisconnectedMachines: true });
  expect(crowns({ a: hidden, b: away })).toEqual(['DESK']);
});

test('projects that are drawn apart keep their own', () => {
  const projects: Made[] = [
    { projectId: 'ONE', createdAt: EARLY },
    { projectId: 'TWO', createdAt: LATE, path: '/home/me/garden-2' },
    { projectId: 'WORK', createdAt: LATE, path: '/home/me/garden-work', parent: 'ONE' },
  ];
  expect(crowns({ a: list(projects) })).toEqual(['ONE']);
  expect(crowns({ a: list(projects, {}, { sidebarMergeRepositoryCopies: false }) })).toEqual(['ONE', 'TWO']);
  // A computer of an older version that still sends its old one tab per computer is read as the one list.
  expect(crowns({ a: list(projects, {}, { sidebarSeparateByMachine: true }) })).toEqual(['ONE']);
  // A copy without one of its own never gets the other copy's.
  const apart = list(projects.slice(0, 2), {}, { sidebarMergeRepositoryCopies: false });
  apart.summary!.sessions = apart.summary!.sessions.filter((session) => session.projectId === 'ONE');
  expect(mainCoordinatorToWriteTo({ a: apart }, 'a', 'TWO')).toEqual(null);
});

test('computers from before 15.1 keep one crown each, until one of them is updated', () => {
  const old = { capabilities: {} };
  const a = list([{ projectId: 'DESK', createdAt: EARLY }], {}, old);
  const b = list([{ projectId: 'LAP', createdAt: LATE }], {}, old);
  expect(crowns({ a, b })).toEqual(['DESK', 'LAP']);
  expect(mainCoordinatorToWriteTo({ a, b }, 'b', 'LAP')?.machineId).toBe('b');
  const updated = list([{ projectId: 'LAP', createdAt: LATE, mainCoordinatorPickedAt: PICKED }]);
  expect(crowns({ a, b: updated })).toEqual(['LAP']);
  // Also two copies on one such computer.
  const copies: Made[] = [
    { projectId: 'ONE', createdAt: EARLY },
    { projectId: 'TWO', createdAt: LATE, path: '/home/me/garden-2' },
  ];
  expect(crowns({ a: list(copies, {}, old) })).toEqual(['ONE', 'TWO']);
});
