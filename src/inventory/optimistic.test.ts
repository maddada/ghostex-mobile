/** Run with `bun test src/inventory/optimistic.test.ts`: what a tap shows, and what a refusal brings back. */

import { homeChatsOf } from '../contract/homeChats';
import { parseSession, visibleSessions, type GhostexMobileSummary } from '../contract/mobileSummary';
import {
  applyOptimisticMutations,
  orderSessionIdsChildrenFirst,
  reconcileOptimisticMutations,
  type OptimisticInventoryChange,
  type PendingInventoryMutation,
} from './optimistic';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(value: unknown): void; toEqual(value: unknown): void };

const WAKE = '2026-12-25T09:00:00.000Z';

/** Two projects with a chat each. */
function list(patch: { name?: string; snoozedUntil?: string } = {}): GhostexMobileSummary {
  const name = patch.name ?? 'Site';
  return {
    projects: [
      { projectId: 'P1', name },
      { projectId: 'P2', name: 'Shop' },
    ],
    sessions: [
      { sessionId: 'G1', projectId: 'P1', projectName: name, snoozedUntil: patch.snoozedUntil },
      { sessionId: 'G2', projectId: 'P2', projectName: 'Shop' },
    ],
  } as unknown as GhostexMobileSummary;
}

function pending(change: OptimisticInventoryChange, phase: 'inFlight' | 'committed'): PendingInventoryMutation {
  const confirmAfterRevision = phase === 'committed' ? 1 : null;
  return { id: 'm1', change, phase, confirmAfterRevision, confirmationMisses: 0 };
}

const names = (summary: GhostexMobileSummary) => [
  summary.projects.map((project) => project.name),
  summary.sessions.map((session) => session.projectName),
];

test('a new project name shows on the tap, stays over an older list and is gone when refused', () => {
  const rename = pending({ kind: 'projectRename', projectId: 'P1', name: 'Website' }, 'inFlight');
  const shown = [
    ['Website', 'Shop'],
    ['Website', 'Shop'],
  ];
  expect(names(applyOptimisticMutations(list(), [rename]))).toEqual(shown);
  expect(names(reconcileOptimisticMutations(list(), [rename], 5).summary)).toEqual(shown);
  // Refused: the change is dropped, and the computer's own name is back.
  expect(names(applyOptimisticMutations(list(), []))).toEqual([
    ['Site', 'Shop'],
    ['Site', 'Shop'],
  ]);
  // Saved: the computer says it itself.
  const saved = pending(rename.change, 'committed');
  expect(reconcileOptimisticMutations(list({ name: 'Website' }), [saved], 1).pending).toEqual([]);
});

test('a closed project leaves with its chats and both are back when refused', () => {
  const hide = pending({ kind: 'projectHide', projectId: 'P1' }, 'inFlight');
  expect(names(applyOptimisticMutations(list(), [hide]))).toEqual([['Shop'], ['Shop']]);
  expect(names(applyOptimisticMutations(list(), []))).toEqual([
    ['Site', 'Shop'],
    ['Site', 'Shop'],
  ]);
});

test('a chat being moved is listed in its new project and stays the chat it was until it is there', () => {
  const move = { kind: 'sessionMove', sessionId: 'G1', projectId: 'P1', toProjectId: 'P2' } as const;
  const moving = applyOptimisticMutations(list(), [pending(move, 'inFlight')]);
  const [chat] = moving.sessions;
  expect([chat.projectId, homeChatsOf(moving).placeOf(chat)]).toEqual(['P1', 'P2']);
  // Its computer still has it in the old project, then no longer.
  expect(reconcileOptimisticMutations(list(), [pending(move, 'committed')], 1).pending.length).toBe(1);
  const gone = { ...list(), sessions: list().sessions.filter(({ sessionId }) => sessionId !== 'G1') };
  expect(reconcileOptimisticMutations(gone, [pending(move, 'committed')], 1).pending).toEqual([]);
  // Refused.
  const back = applyOptimisticMutations(list(), []);
  expect(homeChatsOf(back).placeOf(back.sessions[0])).toBe('P1');
});

test('a snooze shows on the tap and ends when the computer names the same moment', () => {
  const patch = { snoozedUntil: WAKE };
  const snooze: OptimisticInventoryChange = { kind: 'sessionPatch', sessionId: 'G1', patch, confirmPatch: patch };
  const wakeOf = (summary: GhostexMobileSummary) => summary.sessions[0].snoozedUntil;
  expect(wakeOf(applyOptimisticMutations(list(), [pending(snooze, 'inFlight')]))).toBe(WAKE);
  expect(wakeOf(applyOptimisticMutations(list(), []))).toBe(undefined);
  const same = list({ snoozedUntil: '2026-12-25T09:00:00Z' });
  expect(reconcileOptimisticMutations(same, [pending(snooze, 'committed')], 1).pending).toEqual([]);
});

test('an unsnooze shows on the tap', () => {
  const patch = { snoozedUntil: undefined };
  const wake: OptimisticInventoryChange = { kind: 'sessionPatch', sessionId: 'G1', patch, confirmPatch: patch };
  const shown = applyOptimisticMutations(list({ snoozedUntil: WAKE }), [pending(wake, 'inFlight')]);
  expect(shown.sessions[0].snoozedUntil).toBe(undefined);
});

test('closing a coordinator hides its threads, nested sub-coordinator, and subworkers atomically', () => {
  const summary = {
    projects: [{ projectId: 'P1', name: 'Site' }],
    sessions: [
      { sessionId: 'coord', projectId: 'P1', isCoordinator: true, status: 'running', isSleeping: false },
      {
        sessionId: 'worker-1',
        projectId: 'P1',
        coordinatorProjectId: 'P1',
        coordinatorSessionId: 'coord',
        coordinatorThreadState: 'working',
        status: 'running',
        isSleeping: false,
      },
      {
        sessionId: 'subworker-1',
        projectId: 'P1',
        isSubworker: true,
        leadProjectId: 'P1',
        leadSessionId: 'worker-1',
        coordinatorThreadState: 'working',
        status: 'running',
        isSleeping: false,
      },
      {
        sessionId: 'subcoord',
        projectId: 'P1',
        isCoordinator: true,
        coordinatorProjectId: 'P1',
        coordinatorSessionId: 'coord',
        status: 'running',
        isSleeping: false,
      },
      {
        sessionId: 'grandchild',
        projectId: 'P1',
        coordinatorProjectId: 'P1',
        coordinatorSessionId: 'subcoord',
        status: 'running',
        isSleeping: false,
      },
      {
        sessionId: 'cloud-worker',
        projectId: 'P1',
        coordinatorProjectId: 'P1',
        coordinatorSessionId: 'coord',
        claudeCloud: { state: 'running', url: '', branch: '', statusText: '', accountName: '', limitNotice: '' },
        status: 'running',
        isSleeping: false,
      },
      { sessionId: 'unrelated', projectId: 'P1', status: 'running', isSleeping: false },
    ],
  } as unknown as GhostexMobileSummary;

  const close: OptimisticInventoryChange = { kind: 'sessionClose', sessionId: 'coord', projectId: 'P1' };
  const after = applyOptimisticMutations(summary, [pending(close, 'inFlight')]);
  // All regular nested descendants vanish with the coordinator; awake Claude cloud child stays listed,
  // and unrelated sessions stay untouched.
  expect(after.sessions.map((s) => s.sessionId)).toEqual(['cloud-worker', 'unrelated']);
  // Rollback restores everything cleanly.
  expect(applyOptimisticMutations(summary, []).sessions.length).toBe(7);
});

test('closing a worker under an open coordinator reparents its subworker to the coordinator', () => {
  const summary = {
    projects: [{ projectId: 'P1', name: 'Site' }],
    sessions: [
      { sessionId: 'coord', projectId: 'P1', isCoordinator: true, status: 'running', isSleeping: false },
      {
        sessionId: 'worker-1',
        projectId: 'P1',
        coordinatorProjectId: 'P1',
        coordinatorSessionId: 'coord',
        status: 'running',
        isSleeping: false,
      },
      {
        sessionId: 'subworker-1',
        projectId: 'P1',
        isSubworker: true,
        leadProjectId: 'P1',
        leadSessionId: 'worker-1',
        status: 'running',
        isSleeping: false,
      },
    ],
  } as unknown as GhostexMobileSummary;

  const close: OptimisticInventoryChange = { kind: 'sessionClose', sessionId: 'worker-1', projectId: 'P1' };
  const after = applyOptimisticMutations(summary, [pending(close, 'inFlight')]);
  expect(after.sessions.map((s) => s.sessionId)).toEqual(['coord', 'subworker-1']);
  expect(after.sessions[1].leadSessionId).toBe('coord');
});

test('orderSessionIdsChildrenFirst orders lead workers before their lead', () => {
  const summary = {
    projects: [{ projectId: 'P1', name: 'Site' }],
    sessions: [
      { sessionId: 'lead', projectId: 'P1', isLead: true },
      { sessionId: 'sublead', projectId: 'P1', isLead: true, leadProjectId: 'P1', leadSessionId: 'lead' },
      { sessionId: 'worker', projectId: 'P1', leadProjectId: 'P1', leadSessionId: 'sublead' },
    ],
  } as unknown as GhostexMobileSummary;

  expect(orderSessionIdsChildrenFirst(summary, ['lead', 'sublead', 'worker'])).toEqual(['worker', 'sublead', 'lead']);
});

test('closing a coordinator leaves the workers it only stands in for, and they close like ones that stand alone', () => {
  const row = (sessionId: string, extra: object = {}) => ({
    sessionId,
    projectId: 'P1',
    status: 'running',
    isSleeping: false,
    ...extra,
  });
  const under = { coordinatorProjectId: 'P1', coordinatorSessionId: 'coord' };
  const summary = {
    projects: [{ projectId: 'P1', name: 'Site' }],
    sessions: [
      row('coord', { isCoordinator: true }),
      row('own', under),
      row('left', { ...under, coordinatorStandsIn: true }),
      row('subworker', {
        isSubworker: true,
        leadProjectId: 'P1',
        leadSessionId: 'left',
        coordinatorThreadState: 'finished',
      }),
    ],
  } as unknown as GhostexMobileSummary;
  const ids = (sessions: readonly { sessionId: string }[]) => sessions.map((session) => session.sessionId);
  const closing = (sessionId: string) => [pending({ kind: 'sessionClose', sessionId, projectId: 'P1' }, 'inFlight')];
  const shownAfterClosing = (sessionId: string) => applyOptimisticMutations(summary, closing(sessionId)).sessions;

  expect(ids(shownAfterClosing('coord'))).toEqual(['left', 'subworker']);
  expect(ids(shownAfterClosing('left'))).toEqual(['coord', 'own']);
  expect(ids(visibleSessions(shownAfterClosing('left')))).toEqual(['coord', 'own']);

  // They wait outside the lists for their next coordinator, and are back with it, or when the close is refused.
  expect(ids(visibleSessions(shownAfterClosing('coord')))).toEqual([]);
  const moved = {
    ...summary,
    sessions: [
      row('next', { isCoordinator: true }),
      row('left', { ...under, coordinatorSessionId: 'next', coordinatorStandsIn: true }),
      summary.sessions[3],
    ],
  } as unknown as GhostexMobileSummary;
  expect(ids(visibleSessions(applyOptimisticMutations(moved, closing('coord')).sessions))).toEqual([
    'next',
    'left',
    'subworker',
  ]);
  // The coordinator's project was closed on the computer: its workers elsewhere still name it, and stay listed.
  const projectClosed = {
    ...summary,
    sessions: [row('left', { ...under, projectId: 'P2', coordinatorStandsIn: true })],
  } as unknown as GhostexMobileSummary;
  expect(ids(visibleSessions(applyOptimisticMutations(projectClosed, closing('coord')).sessions))).toEqual(['left']);
  expect(ids(visibleSessions(applyOptimisticMutations(summary, []).sessions))).toEqual([
    'coord',
    'own',
    'left',
    'subworker',
  ]);
});

/** Rows as gxserver sends them, through the real parser: it moves a coordinated subworker's opener to other fields. */
function parsedTree(): GhostexMobileSummary {
  const row = (sessionId: string, extra: object = {}) =>
    parseSession({ sessionId, projectId: 'P1', status: 'running', isSleeping: false, isLive: true, ...extra });
  const under = { coordinatorProjectId: 'P1', coordinatorSessionId: 'coord' };
  const openedBy = (opener: string) => ({
    isSubworker: true,
    startedByCoordinator: true,
    leadProjectId: 'P1',
    leadSessionId: opener,
    coordinatorThreadState: 'finished',
  });
  return {
    projects: [{ projectId: 'P1', name: 'Site' }],
    sessions: [
      row('coord', { coordinatorRole: 'coordinator' }),
      row('own', under),
      row('own-sub', openedBy('own')),
      row('own-sub-sub', openedBy('own-sub')),
      row('left', { ...under, coordinatorStandsIn: true }),
      row('left-sub', openedBy('left')),
      row('left-busy-sub', { ...openedBy('left'), coordinatorThreadState: 'working', activity: 'working' }),
    ],
  } as unknown as GhostexMobileSummary;
}

const closeInTree = (sessionId: string) =>
  applyOptimisticMutations(parsedTree(), [pending({ kind: 'sessionClose', sessionId, projectId: 'P1' }, 'inFlight')])
    .sessions;

test('parsed rows: a closing coordinator takes the subworkers of its own workers along, at any depth', () => {
  expect(closeInTree('coord').map((session) => session.sessionId)).toEqual(['left', 'left-sub', 'left-busy-sub']);
});

test('parsed rows: a closing worker hands its subworkers to its open coordinator', () => {
  const after = closeInTree('own');
  const moved = after.find((session) => session.sessionId === 'own-sub');
  expect([moved?.coordinatorProjectId, moved?.coordinatorSessionId, moved?.leadSessionId]).toEqual(['P1', 'coord', '']);
  expect(after.find((session) => session.sessionId === 'own-sub-sub')?.coordinatorSessionId).toBe('own-sub');
});

test('parsed rows: a closing worker under a stand-in takes only its finished subworkers along', () => {
  const after = closeInTree('left');
  expect(after.map((session) => session.sessionId)).toEqual(['coord', 'own', 'own-sub', 'own-sub-sub', 'left-busy-sub']);
  expect(after[4].coordinatorSessionId).toBe('left');
});
