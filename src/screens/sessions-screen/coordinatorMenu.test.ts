import { normalizeMobileSummary } from '../../contract/mobileSummary';
import { sessionMenuLayoutNow } from '../../session-menu/layout';
import { buildSessionMenu, sessionMenuInputFromSummary } from './sidebar-menus';

// The repo has no types for `bun:test`.
declare const require: (name: string) => any;
const { expect, test } = require('bun:test');

/** What the Coordinator submenu of a coordinator's row says; null for a line. */
function coordinatorRows(more: Record<string, unknown> = {}): (string | null)[] {
  const summary = normalizeMobileSummary({
    projects: [{ projectId: 'P1', name: 'Site' }],
    sessions: [
      { sessionId: 'S1', projectId: 'P1', provider: 'zmx', title: 'PM', isLive: true, coordinatorRole: 'coordinator', ...more },
    ],
  })!;
  const menu = buildSessionMenu(sessionMenuInputFromSummary(summary, summary.sessions[0]), sessionMenuLayoutNow());
  const submenu = menu.find(({ label }) => label === 'Coordinator');
  return (submenu?.children ?? []).map((row) => (row.separator ? null : (row.label ?? '')));
}

test('a coordinator has its Control panel and what the user does with its row', () => {
  expect(coordinatorRows()).toEqual(['Control Panel…', null, 'Make Main Coordinator', 'Sleep Inactive Threads']);
  expect(coordinatorRows({ isMainCoordinator: true })).toEqual(['Control Panel…', null, 'Sleep Inactive Threads']);
});
