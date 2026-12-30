/**
 * Run with `bun test src/contract/terminalsSection.test.ts`. A project's plain terminals sit under Terminals, right below
 * Sessions (gx-core sidebar_view/ordering.rs `is_plain_terminal`).
 */

import { sessionRevealPlan } from './draftArrivals';
import { buildDrawerItems } from './grouping';
import { normalizeMobileSummary } from './mobileSummary/parseSummary';

// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types).
type Matchers = { toEqual(expected: unknown): void };
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => Matchers;

const AT = '2026-12-01T12:00:00Z';
const terminal = (sessionId: string, more: Record<string, unknown> = {}) => ({
  sessionId,
  projectId: 'P1',
  provider: 'zmx',
  title: sessionId,
  kind: 'terminal',
  createdAt: AT,
  lastInteractionAt: AT,
  ...more,
});

/** The open project's headings (as `# heading`) and rows, from top to bottom. */
function listed(
  sessions: Record<string, unknown>[],
  folded: string[] = [],
  more: Record<string, unknown> = {},
  openGroups: string[] = [],
): string[] {
  const summary = normalizeMobileSummary({ projects: [{ projectId: 'P1', name: 'Shop' }], sessions, ...more })!;
  const build = (expanded: string[]) =>
    buildDrawerItems({
      nowMs: Date.parse('2026-12-29T12:00:00Z'),
      machineId: 'm1',
      summary,
      expandedProjectKeys: new Set(expanded),
      expandedCollectionIds: new Set<string>(),
      expandedGroupKeys: new Set(openGroups),
      collapsedSessionKindKeys: new Set(expanded.flatMap((key) => folded.map((section) => `${key}|${section}`))),
    });
  const keys = build([]).flatMap((item) => (item.type === 'PROJECT_HEADER' ? [item.projectKey] : []));
  return build(keys).flatMap((item) =>
    item.type === 'SESSION_KIND_LABEL' ? [`# ${item.label}`] : item.type === 'SESSION' ? [item.session.sessionId] : [],
  );
}

const CHAT = terminal('chat', { agentIcon: 'claude', agentName: 'Claude' });

test('plain terminals follow the sessions under their own heading', () => {
  expect(listed([terminal('shell'), CHAT])).toEqual(['# Sessions', 'chat', '# Terminals', 'shell']);
});

test('a terminal with an agent in it stays a session, also when only its name says so', () => {
  expect(listed([CHAT, terminal('named', { agentName: 'codex' })]).sort()).toEqual(['chat', 'named']);
});

test('a pinned terminal stays under Pinned', () => {
  expect(listed([terminal('shell', { isPinned: true }), CHAT])).toEqual(['# Pinned', 'shell', '# Sessions', 'chat']);
});

test('the Terminals heading folds its rows', () => {
  expect(listed([terminal('shell'), CHAT], ['terminals'])).toEqual(['# Sessions', 'chat', '# Terminals']);
});

test('a terminal with an agent this phone does not know stays a session', () => {
  const kimi = { agent: 'kimi', agentIcon: 'kimi', agentName: 'kimi' };
  expect(listed([CHAT, terminal('kimi', kimi)]).sort()).toEqual(['chat', 'kimi']);
  expect(listed([CHAT, terminal('kimi', { agent: 'kimi' })]).sort()).toEqual(['chat', 'kimi']);
});

test('plain terminals stand last in a session group', () => {
  const groups = [{ groupId: 'g1', title: 'Till', sessionIds: ['shell', 'chat'] }];
  const more = { workspaceGroups: { projects: { P1: { groups } } } };
  expect(listed([terminal('shell'), CHAT], [], more, ['id:P1|g1', 'id:P1:g1'])).toEqual(['chat', 'shell']);
});

test('a terminal under its coordinator opens the heading it is drawn under', () => {
  const lead = { ...CHAT, coordinatorRole: 'coordinator' };
  const thread = terminal('thread', { coordinatorProjectId: 'P1', coordinatorSessionId: 'chat' });
  const summary = normalizeMobileSummary({
    projects: [{ projectId: 'P1', name: 'Shop' }],
    sessions: [lead, thread, terminal('shell')],
  })!;
  const heading = (id: string) =>
    sessionRevealPlan(summary, summary.sessions.find((one) => one.sessionId === id)!, Date.parse(AT)).kindCollapseKey;
  expect(heading('thread')).toEqual(heading('chat'));
  expect(heading('shell').endsWith('|terminals')).toEqual(true);
});
