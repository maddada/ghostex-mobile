import { notificationRows } from '../app/persistentNotificationRows';
import { buildAttentionList } from '../notifications/attentionRows';
import { buildDrawerItems } from './grouping';
import { normalizeMobileSummary } from './mobileSummary/parseSummary';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toEqual(expected: unknown): void };

test('side chat waits reach the parent once in the project, counts and Android notification', () => {
  const row = (sessionId: string, more = {}) => ({
    sessionId, projectId: 'P1', title: sessionId, provider: 'zmx', isLive: true, activity: 'idle', ...more,
  });
  const summary = normalizeMobileSummary({
    projects: [{ projectId: 'P1', name: 'Garden' }],
    projectSessionOrder: 'manual',
    sessions: [
      row('a', { sidebarOrder: 1 }),
      row('b', { sidebarOrder: 2 }),
      row('c', { sidebarOrder: 3 }),
      row('question', { sideChatParentSessionId: 'b', pendingQuestionCount: 2 }),
      row('approval', { sideChatParentSessionId: 'c', awaitingApproval: true }),
      row('quiet', { sideChatParentSessionId: 'a' }),
    ],
  })!;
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
