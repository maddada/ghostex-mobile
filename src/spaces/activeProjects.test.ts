import { buildDrawerItems } from '../contract/grouping';
import { mergeComputers } from '../contract/mergedComputers';
import { normalizeMobileSummary } from '../contract/mobileSummary/parseSummary';
import { EMPTY_UNIFIED_FILTER } from '../contract/unified/build';
import { unifiedListOf } from '../contract/unified/fromSummary';
import { activeProjectIds, filterSummaryForActiveProjects, isAgentsFolder } from './activeProjects';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void; toEqual(expected: unknown): void };

const NOW = Date.parse('2026-12-30T00:38:00.000Z');
const HOUR = 60 * 60 * 1000;
const ago = (hours: number) => new Date(NOW - hours * HOUR).toISOString();

type Row = Record<string, unknown>;

function computer(server: string, projects: [id: string, path: string, extra?: Row][], sessions: Row[]) {
  const summary = normalizeMobileSummary({
    projects: projects.map(([projectId, path, extra]) => ({ projectId, name: path.split('/').pop(), path, ...extra })),
    sessions: sessions.map((session) => ({
      provider: 'zmx',
      kind: 'agent',
      activity: 'idle',
      title: session.sessionId,
      lastInteractionAt: ago(1),
      globalRef: `${server}:${session.projectId}:${session.sessionId}`,
      ...session,
    })),
  });
  if (summary === null) throw new Error('the made-up summary does not parse');
  return summary;
}

const thread = (projectId: string, sessionId: string, extra: Row = {}): Row => ({
  projectId,
  sessionId,
  startedByCoordinator: true,
  coordinatorProjectId: 'shop',
  coordinatorSessionId: 'lead',
  ...extra,
});

const active = (summary: ReturnType<typeof computer>, focusedSessionId: string | null = null) =>
  [...activeProjectIds(summary, { nowMs: NOW, focusedSessionId })].sort();

const lead: Row = { projectId: 'shop', sessionId: 'lead', coordinatorRole: 'coordinator' };
const WORK = '/home/me/.local/share/agent-work/Shop/release';

test('Of two computers only the project the user works on shows, and its coordinator keeps its threads', () => {
  const here = computer(
    'S1',
    [
      ['shop', '/home/me/shop'],
      ['work', WORK],
      ['old', '/home/me/.local/share/ghostex/i/shop-old'],
    ],
    [
      {
        ...lead,
        coordinatorRemoteThreads: [
          { serverId: 'S2', projectId: 'code', sessionId: 'helper', globalRef: 'S2:code:helper', isSubworker: true },
          { serverId: 'S2', projectId: 'work2', sessionId: 'build', globalRef: 'S2:work2:build', startedByCoordinator: true },
        ],
      },
      thread('work', 'rebuild'),
      { projectId: 'work', sessionId: 'sleeper', lastInteractionAt: ago(120) },
      { projectId: 'old', sessionId: 'start.sh', kind: 'terminal' },
    ],
  );
  const there = computer(
    'S2',
    [
      ['code', '/Users/me/code'],
      ['work2', '/Users/me/.local/share/agent-work/Shop/release'],
    ],
    [
      { projectId: 'code', sessionId: 'helper', isSubworker: true, startedByCoordinator: true, activity: 'attention' },
      { projectId: 'work2', sessionId: 'build', startedByCoordinator: true },
    ],
  );
  const { summary } = mergeComputers([
    { machineId: 'here', summary: here },
    { machineId: 'there', summary: there },
  ]);
  expect(active(summary)).toEqual(['shop']);
  const list = filterSummaryForActiveProjects(summary, { nowMs: NOW, focusedSessionId: null }, () => undefined);
  expect(list.sessions.map((session) => session.sessionId).sort()).toEqual(['build', 'helper', 'lead', 'rebuild']);
  const items = buildDrawerItems({
    machineId: 'here',
    summary: list,
    expandedProjectKeys: new Set(['id:shop']),
    expandedCollectionIds: new Set(),
    expandedGroupKeys: new Set(),
    collapsedSessionKindKeys: new Set(),
    nowMs: NOW,
  } as unknown as Parameters<typeof buildDrawerItems>[0]);
  expect(items.filter((item) => item.type === 'PROJECT_HEADER').length).toBe(1);
});

test('A project another project’s coordinator works in shows only while the thread works and with a chat to open', () => {
  const projects: [string, string][] = [
    ['shop', '/home/me/shop'],
    ['site', '/home/me/site'],
  ];
  const own = { projectId: 'site', sessionId: 'own', lastInteractionAt: ago(50) };
  const working = thread('site', 'T', { activity: 'working' });
  expect(active(computer('S1', projects, [lead, working, own]))).toEqual(['shop', 'site']);
  expect(active(computer('S1', projects, [lead, working]))).toEqual(['shop']);
  expect(active(computer('S1', projects, [lead, thread('site', 'T'), own]))).toEqual(['shop']);
  // The user wrote in the thread: it counts like their own chats.
  const wrote = thread('site', 'T', { lastUserMessageAt: ago(2) });
  expect(active(computer('S1', projects, [lead, wrote, own]))).toEqual(['shop', 'site']);
});

test('What the user or Ghostex AI started counts, in an agents’ folder only once the user wrote in it', () => {
  const chief = { projectId: 'home', sessionId: 'ai', isChief: true, lastInteractionAt: ago(90) };
  const asked = { ...thread('site', 'T'), coordinatorProjectId: 'home', coordinatorSessionId: 'ai' };
  const home: [string, string, Row] = ['home', '/home/me/.config/ghostex', { isHome: true }];
  expect(active(computer('S1', [home, ['site', '/home/me/site']], [chief, asked]))).toEqual(['site']);
  const chat = { projectId: 'work', sessionId: 'mine' };
  expect(active(computer('S1', [['work', WORK]], [chat]))).toEqual([]);
  expect(active(computer('S1', [['work', WORK]], [chat]), 'mine')).toEqual(['work']);
  expect(active(computer('S1', [['work', WORK]], [{ ...chat, lastUserMessageAt: ago(1) }]))).toEqual(['work']);
  expect(active(computer('S1', [['site', '/home/me/site']], [{ projectId: 'site', sessionId: 'T', kind: 'terminal' }]))).toEqual(['site']);
});

const HOME: [string, string, Row] = ['home', '/home/me/.config/ghostex/home', { isHome: true }];
const chief = (extra: Row = {}): Row => ({ projectId: 'home', sessionId: 'ai', isChief: true, lastInteractionAt: ago(90), ...extra });

/** The active projects of two computers in the Project list, and the chats the Unified list keeps for them. */
function ofBoth(here: ReturnType<typeof computer>, there: ReturnType<typeof computer>) {
  const computers = [
    { machineId: 'here', summary: here },
    { machineId: 'there', summary: there },
  ];
  const unified = unifiedListOf(
    computers.map((entry) => ({ ...entry, label: entry.machineId, workspaceId: null })),
    { workingSection: false, parking: false },
    EMPTY_UNIFIED_FILTER,
    NOW,
  );
  // A chat of Ghostex AI is a card of its own or a thread of that card.
  const cards = [...unified.drafts, ...unified.pinned, ...unified.active].flatMap((row) => [row, ...(row.threads ?? [])]);
  const rows = cards.filter((row) => row.projectActive === true);
  return { projects: active(mergeComputers(computers).summary), chats: rows.map((row) => row.session.sessionId).sort() };
}

test('What a Ghostex AI started counts once it is done, the one of another computer or for another computer', () => {
  const site: [string, string] = ['site', '/Users/me/site'];
  const theirs = { ...thread('site', 'asked'), coordinatorProjectId: 'home', coordinatorSessionId: 'ai' };
  const other = ofBoth(computer('S1', [HOME], [chief()]), computer('S2', [HOME, site], [chief(), theirs]));
  expect(other.projects.includes('site')).toBe(true);
  expect(other.chats.includes('asked')).toBe(true);
  const names = { serverId: 'S2', projectId: 'site', sessionId: 'asked', globalRef: 'S2:site:asked', startedByCoordinator: true };
  const asker = computer('S1', [HOME], [chief({ coordinatorRemoteThreads: [names] })]);
  const started = (sessionId: string) => computer('S2', [site], [{ projectId: 'site', sessionId, startedByCoordinator: true }]);
  const asked = ofBoth(asker, started('asked'));
  expect(asked.projects.includes('site')).toBe(true);
  expect(asked.chats.includes('asked')).toBe(true);
  // The same chat, which no Ghostex AI names.
  const unnamed = ofBoth(asker, started('other'));
  expect(unnamed.projects.includes('site')).toBe(false);
  expect(unnamed.chats.includes('other')).toBe(false);
});

test('Agents’ clone listed first does not make the user’s folder an agents’ folder', () => {
  const origin = { gitRemoteOriginUrl: 'https://github.com/me/release.git' };
  const terminal = (projectId: string, hours: number) => ({ projectId, sessionId: 'T', kind: 'terminal', lastInteractionAt: ago(hours) });
  const used = (clone: number, folder: number) =>
    ofBoth(
      computer('S1', [['work', WORK, origin]], [terminal('work', clone)]),
      computer('S2', [['mine', '/Users/me/release', origin]], [terminal('mine', folder)]),
    ).projects;
  // One entry, by the first copy's id.
  expect(used(90, 1)).toEqual(['work']);
  expect(used(1, 90)).toEqual([]);
});

test('An agent’s chat that asks the user keeps its project when no coordinator is listed', () => {
  const site: [string, string][] = [['site', '/home/me/site']];
  expect(active(computer('S1', site, [thread('site', 'T', { pendingQuestionCount: 1 })]))).toEqual(['site']);
  expect(active(computer('S1', site, [thread('site', 'T', { awaitingApproval: true })]))).toEqual(['site']);
  expect(active(computer('S1', site, [thread('site', 'T', { activity: 'attention' })]))).toEqual([]);
});

test('The agents’ folders', () => {
  for (const path of [WORK, '/data/agent-work/x', '/home/me/.local/state/ghostex/a', '/home/me/.config/ghostex', '/tmp/claude-1000/a/b/scratchpad/c']) {
    expect(isAgentsFolder(path)).toBe(true);
  }
  for (const path of ['/home/me/ghostex', '/home/me/dev/claude-tools', '/home/me/scratchpad', '~/share/ghostex', '']) {
    expect(isAgentsFolder(path)).toBe(false);
  }
});
