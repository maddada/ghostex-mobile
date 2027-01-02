import { normalizeMobileSummary } from '../../contract/mobileSummary';
import { sessionMenuLayoutNow } from '../../session-menu/layout';
import { buildSessionMenu, sessionMenuInputFromSummary, type SidebarMenuItem } from './sidebar-menus';

// The repo has no types for `bun:test`.
declare const require: (name: string) => any;
const { expect, test } = require('bun:test');

function coordinatorSubmenu(more: Record<string, unknown>): SidebarMenuItem[] {
  const summary = normalizeMobileSummary({
    projects: [{ projectId: 'P1', name: 'Site' }],
    sessions: [
      { sessionId: 'S1', projectId: 'P1', provider: 'zmx', title: 'PM', isLive: true, coordinatorRole: 'coordinator', ...more },
    ],
  })!;
  const menu = buildSessionMenu(sessionMenuInputFromSummary(summary, summary.sessions[0]), sessionMenuLayoutNow());
  return menu.find(({ label }) => label === 'Coordinator')?.children ?? [];
}

/** What the Coordinator submenu of a coordinator's row says; null for a line. */
const coordinatorRows = (more: Record<string, unknown> = {}): (string | null)[] =>
  coordinatorSubmenu(more).map((row) => (row.separator ? null : (row.label ?? '')));

test('a coordinator has its Control panel and what the user does with its row', () => {
  expect(coordinatorRows()).toEqual(['Control Panel…', null, 'Make Main Coordinator', 'Sleep Inactive Threads']);
  expect(coordinatorRows({ isMainCoordinator: true })).toEqual(['Control Panel…', null, 'Sleep Inactive Threads']);
});

// The user (2026-11-16), of this menu: "view playbook didn't have icon".
test('every row of it has an icon', () => {
  // The glyphs draw with react-native-svg, which doesn't load here, so the map is read as text.
  const glyphs: string = require('node:fs').readFileSync(`${__dirname}/../../session-menu/glyphs.tsx`, 'utf8');
  const icons = coordinatorSubmenu({}).flatMap(({ icon }) => (icon === undefined ? [] : [icon]));
  expect(icons.length).toBe(3);
  expect(icons.filter((icon) => !new RegExp(`^  '?${icon}'?: `, 'm').test(glyphs))).toEqual([]);
});
