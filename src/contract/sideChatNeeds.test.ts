import { notificationRows } from '../app/persistentNotificationRows';
import { buildAttentionList } from '../notifications/attentionRows';
import { buildAirList } from './airList';
import { gbotsSpace } from './gbots';
import { buildDrawerItems, machineSessionCounts } from './grouping';
import { normalizeMobileSummary } from './mobileSummary/parseSummary';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toEqual(expected: unknown): void };

function sample(bot = false) {
  const row = (sessionId: string, more = {}) => ({
    sessionId, projectId: 'P1', title: sessionId, provider: 'zmx', isLive: true, activity: 'idle', ...more,
  });
  return normalizeMobileSummary({
    builtInFeatures: ['gbots'],
    projects: [{
      projectId: 'P1', name: 'Garden',
      ...(bot ? { gbotsProject: true, gbotsBot: { id: 'garden', name: 'Garden' } } : {}),
    }],
    projectSessionOrder: 'manual',
    sessions: [
      row('a', { sidebarOrder: 1 }),
      row('b', { sidebarOrder: 2 }),
      row('c', { sidebarOrder: 3 }),
      row('question', { sideChatOf: { parentSessionId: 'b' }, pendingQuestionCount: 2 }),
      row('approval', { sideChatOf: { parentSessionId: 'c' }, awaitingApproval: true }),
      row('quiet', { sideChatParentSessionId: 'a' }),
    ],
  })!;
}

test('side chat waits reach the parent once in the project, counts and Android notification', () => {
  const summary = sample();
  const items = buildDrawerItems({
    machineId: 'm', summary, expandedProjectKeys: new Set(['id:P1']), expandedCollectionIds: new Set(),
    expandedGroupKeys: new Set(), collapsedSessionKindKeys: new Set(),
  });
  expect(items.flatMap(item => item.type === 'SESSION'
    ? [[item.session.sessionId, item.session.pendingQuestionCount, item.session.awaitingApproval]] : [],
  )).toEqual([['a', 0, false], ['b', 2, false], ['c', 0, true]]);
  const header = items.find(item => item.type === 'PROJECT_HEADER')!;
  expect([header.questionCount, header.approvalCount]).toEqual([1, 1]);
  const source = { machineId: 'm', summary };
  const inbox = buildAttentionList([{ ...source, rows: [], closed: [], machineLabel: 'One', offline: false }], new Set());
  expect(notificationRows([source], inbox).map(row => [row.sessionId, row.status])).toEqual([
    ['b', 'attention'], ['c', 'attention'], ['a', 'idle'],
  ]);
  expect(summary.sessions[1].pendingQuestionCount).toEqual(0);
});

test('the computer tab counts the parents waiting on a question and an approval', () => {
  const counts = machineSessionCounts(sample());
  expect([counts.questionCount, counts.approvalCount]).toEqual([1, 1]);
});

test('the Air project and both parent chats have a needs-you dot', () => {
  const list = buildAirList(
    [{ machineId: 'm', machineName: 'One', connected: true, summary: sample() }],
    { nowMs: 0, selectedSessionKey: null, archiveAfterDays: null },
  );
  expect(list.projects[0].dot).toEqual('needsYou');
  expect(list.projects[0].sessions.filter(chat => chat.dot === 'needsYou')
    .map(chat => chat.item.session.sessionId).sort()).toEqual(['b', 'c']);
});

test('the GBot row counts both side chat waits', () => {
  const space = gbotsSpace({
    machineId: 'm', summary: sample(true),
    fold: { expandedProjectKeys: new Set(), collapsedSessionKindKeys: new Set() },
  });
  const status = space?.bots[0].status;
  expect([status?.questionCount, status?.approvalCount]).toEqual([1, 1]);
});
