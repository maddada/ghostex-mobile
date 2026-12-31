import { mergeComputers } from '../contract/mergedComputers';
import { buildDrawerItems } from '../contract/grouping';
import { normalizeMobileSummary } from '../contract/mobileSummary/parseSummary';
import { ACTIVE_PROJECTS_FILTER_KEY, EMPTY_UNIFIED_FILTER } from '../contract/unified/build';
import { unifiedListOf } from '../contract/unified/fromSummary';
import { activeProjectIds, filterSummaryForActiveProjects } from './activeProjects';
import { HOME_SPACE_ID, rowSpaces } from './homeSpace';
import { OTHER_SIDEBAR_SPACE_ID } from './otherSpace';
import { filterSummaryForWorkspace } from '../workspaces/workspaceFilter';
import { filterSummaryForSpace, resolveSelectedSpaceId, spaceRowItems } from './spaceFilter';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void; toEqual(expected: unknown): void };

const NOW = Date.parse('2026-12-30T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const ago = (hours: number) => new Date(NOW - hours * HOUR).toISOString();

type Row = Record<string, unknown>;

const project = (projectId: string, extra: Row = {}): Row => ({
  projectId,
  name: projectId,
  path: `/home/me/${projectId}`,
  ...extra,
});
const bot = (projectId: string, made: number, look: Row = {}): Row =>
  project(projectId, {
    gbotsProject: true,
    createdAt: ago(made),
    gbotsBot: { id: `b_${projectId}`, name: projectId, ...look },
  });
const home = project('ai', { isHome: true });
const chats = project('chats', { isNoProject: true });

function computer(projects: Row[], extra: Row = {}, sessions: Row[] = []) {
  const summary = normalizeMobileSummary({
    projects,
    sessions: sessions.map((session) => ({
      provider: 'zmx',
      kind: 'agent',
      activity: 'idle',
      title: session.sessionId,
      lastInteractionAt: ago(1),
      ...session,
    })),
    ...extra,
  });
  if (summary === null) throw new Error('the made-up summary does not parse');
  return summary;
}

const space = (spaceId: string, memberProjectIds: string[]): Row => ({
  spaceId,
  name: spaceId,
  icon: 'stack',
  color: '#3aa675',
  memberCollectionIds: [],
  memberProjectIds,
});
const spacesOf = (...all: Row[]): Row => ({
  sidebarSpaces: {
    order: all.map((one) => one.spaceId),
    spaces: Object.fromEntries(all.map((one) => [one.spaceId, one])),
  },
});
const ordered = (...projectOrder: string[]): Row => ({ workspaceGroups: { projectOrder, projects: {} } });

const listed = (summary: ReturnType<typeof computer>) =>
  buildDrawerItems({
    machineId: 'm',
    summary,
    nowMs: NOW,
    expandedProjectKeys: new Set(),
    expandedCollectionIds: new Set(),
    expandedGroupKeys: new Set(),
    collapsedSessionKindKeys: new Set(),
  }).flatMap((item) => (item.type === 'PROJECT_HEADER' ? [item.projectId] : []));

test('A bot is at Home until a Space names it, and in no other Space', () => {
  const summary = computer(
    [home, chats, project('shop'), project('loose'), bot('ada', 5), bot('bo', 3)],
    spacesOf(space('work', ['shop', 'bo'])),
  );
  const inSpace = (id: string) => listed(filterSummaryForSpace(summary, id)).filter((shown) => shown !== 'chats');
  expect(inSpace(HOME_SPACE_ID)).toEqual(['ai', 'ada']);
  expect(inSpace('work')).toEqual(['bo', 'shop']);
  expect(inSpace(OTHER_SIDEBAR_SPACE_ID)).toEqual(['loose']);
});

test('Bots stand where they were dropped, new ones on top, and an old order says nothing about them', () => {
  const projects = [
    project('shop'),
    project('site'),
    bot('ada', 9),
    bot('bo', 5),
    bot('cy', 2),
    bot('pin', 20, { pinned: true }),
  ];
  const dropped = computer(projects, ordered('site', 'gbot:ada', 'shop', 'bo'));
  expect(listed(dropped)).toEqual(['pin', 'cy', 'bo', 'site', 'ada', 'shop']);
});

test('The one list of two computers keeps each bot in its place there', () => {
  const here = computer([project('shop'), bot('ada', 9)], ordered('shop', 'gbot:ada'));
  const there = computer([project('site'), bot('bo', 5), bot('cy', 2)], ordered('gbot:bo', 'site'));
  const merged = mergeComputers([
    { machineId: 'm1', summary: here },
    { machineId: 'm2', summary: there },
  ]).summary;
  expect(listed(merged)).toEqual(['cy', 'shop', 'ada', 'bo', 'site']);
});

test('The star lists a bot the user wrote to and a pinned one, never one that only worked by itself', () => {
  const chat = (projectId: string, extra: Row): Row => ({
    projectId,
    sessionId: `${projectId}-main`,
    gbotsChat: { botId: `b_${projectId}`, openedBy: 'user', main: true },
    ...extra,
  });
  const summary = computer(
    [
      project('shop'),
      bot('ada', 9),
      bot('bo', 9),
      bot('cy', 9),
      bot('left', 9, { leftActiveAt: ago(1) }),
      bot('back', 9, { leftActiveAt: ago(3) }),
      bot('pin', 9, { pinned: true }),
    ],
    { ...spacesOf(space('work', ['shop', 'ada'])), ...ordered('shop', 'gbot:ada') },
    [
      { projectId: 'shop', sessionId: 'mine', lastUserMessageAt: ago(1) },
      chat('ada', { lastUserMessageAt: ago(2) }),
      chat('bo', { activity: 'working' }),
      chat('cy', { lastUserMessageAt: ago(9) }),
      chat('left', { lastUserMessageAt: ago(2) }),
      chat('back', { lastUserMessageAt: ago(2) }),
      chat('pin', {}),
    ],
  );
  const context = { nowMs: NOW, focusedSessionId: null };
  expect([...activeProjectIds(summary, context)].sort()).toEqual(['ada', 'back', 'pin', 'shop']);
  // Each Space's in its own order, then those at Home.
  const star = filterSummaryForActiveProjects(summary, context, () => undefined);
  expect(listed(star)).toEqual(['shop', 'ada', 'pin', 'back']);
});

test('The star has Ghostex AI, the chats without a project and a bot while each is recent, first what leads Home', () => {
  const places = { ...spacesOf(space('work', ['shop'])), ...ordered('shop', 'gbot:ada', 'chats') };
  const all = [home, chats, project('shop'), bot('ada', 9), bot('bo', 9)];
  const ai = (hours: number, extra: Row = {}): Row => ({ projectId: 'ai', sessionId: 'ai', isChief: true, lastInteractionAt: ago(hours), ...extra });
  const chat = (projectId: string, hours: number, extra: Row = {}): Row => ({
    projectId,
    sessionId: `${projectId}-1`,
    lastInteractionAt: ago(hours),
    ...extra,
  });
  const ofBot = (id: string, hours: number, extra: Row = {}): Row =>
    chat(id, hours, { gbotsChat: { botId: `b_${id}`, openedBy: 'user', main: true }, lastUserMessageAt: ago(hours), ...extra });
  const star = (...sessions: Row[]) => {
    const summary = computer(all, places, sessions);
    const list = filterSummaryForActiveProjects(summary, { nowMs: NOW, focusedSessionId: null }, () => undefined);
    // The Unified list's star goes by the same rule.
    const unified = unifiedListOf(
      [{ machineId: 'm', summary, label: 'm', workspaceId: null }],
      { workingSection: false, parking: false },
      { ...EMPTY_UNIFIED_FILTER, spaces: [ACTIVE_PROJECTS_FILTER_KEY] },
      NOW,
    );
    const cards = [...unified.drafts, ...unified.pinned, ...unified.active].map((row) => row.session.projectId);
    expect([...new Set(cards)].sort()).toEqual(list.projects.map((entry) => entry.projectId).sort());
    return listed(list);
  };
  expect(star(ai(1), chat('chats', 2), chat('shop', 3), ofBot('ada', 4), ofBot('bo', 5))).toEqual(['ai', 'chats', 'shop', 'bo', 'ada']);
  expect(star(ai(9), chat('chats', 9), chat('shop', 9), ofBot('ada', 9), ofBot('bo', 9))).toEqual([]);
  expect(star(ai(9), chat('chats', 1))).toEqual(['chats']);
  expect(star(ai(1), chat('chats', 9))).toEqual(['ai']);
  expect(star(ai(9), chat('chats', 9), ofBot('ada', 1), ofBot('bo', 9))).toEqual(['ada']);
  // One that waits on the user stays for a day, and what a bot does by itself never brings it here.
  const asks = { activity: 'attention', attentionEnteredAt: ago(20) };
  expect(star(ai(20, asks), chat('chats', 20, asks), ofBot('ada', 20, asks), ofBot('bo', 1, { lastUserMessageAt: undefined }))).toEqual(['ai', 'chats', 'ada']);
  expect(star(ai(30, { ...asks, attentionEnteredAt: ago(30) }), chat('chats', 9))).toEqual([]);
  expect(star()).toEqual([]);
});

test('Ghostex AI is in the star while a chat with any computer’s is recent, the one before New Chat too', () => {
  const talked = (sessionId: string, hours: number, extra: Row = { isChief: true }): Row => ({
    projectId: 'ai',
    sessionId,
    lastInteractionAt: ago(hours),
    ...extra,
  });
  const star = (here: Row[], there: Row[]) => {
    const { summary } = mergeComputers([
      { machineId: 'm1', summary: computer([home, chats], {}, here) },
      { machineId: 'm2', summary: computer([home], {}, there) },
    ]);
    return listed(filterSummaryForActiveProjects(summary, { nowMs: NOW, focusedSessionId: null }, () => undefined));
  };
  const before = { chiefEarlier: true, isSleeping: true };
  expect(star([talked('now', 90)], [talked('now', 90)])).toEqual([]);
  expect(star([talked('now', 1)], [talked('now', 90)])).toEqual(['ai']);
  expect(star([talked('now', 90)], [talked('now', 1)])).toEqual(['ai']);
  expect(star([talked('now', 90), talked('before', 1, before)], [])).toEqual(['ai']);
  expect(star([talked('now', 90), talked('before', 90, before)], [])).toEqual([]);
});

test('Chats without a project are in the star with every chat of theirs while one of them is recent', () => {
  const star = (hours: number) => {
    const sessions = [
      { projectId: 'chats', sessionId: 'note', lastInteractionAt: ago(hours) },
      { projectId: 'chats', sessionId: 'older', lastInteractionAt: ago(90) },
      { projectId: 'shop', sessionId: 'till', lastInteractionAt: ago(1) },
    ];
    const summary = computer([chats, project('shop')], {}, sessions);
    return filterSummaryForActiveProjects(summary, { nowMs: NOW, focusedSessionId: null }, () => undefined)
      .sessions.map((session) => session.sessionId);
  };
  expect(star(1)).toEqual(['note', 'older', 'till']);
  expect(star(90)).toEqual(['till']);
});

test('An Autopilot supervisor at work never keeps Ghostex AI in the star', () => {
  const summary = computer([home, project('auto', { autopilotSupervisorProject: true })], {}, [
    { projectId: 'ai', sessionId: 'ai', isChief: true, lastInteractionAt: ago(90) },
    { projectId: 'auto', sessionId: 'supervisor', activity: 'working', lastInteractionAt: ago(0) },
  ]);
  for (const focusedSessionId of [null, 'supervisor']) {
    const star = filterSummaryForActiveProjects(summary, { nowMs: NOW, focusedSessionId }, () => undefined);
    expect(listed(star)).toEqual([]);
    expect(star.sessions.length).toBe(0);
  }
});

test('Chats stand under Ghostex AI in every list, whatever place an old order gave them', () => {
  const summary = computer([home, chats, project('shop'), bot('ada', 2)], ordered('shop', 'chats'));
  expect(listed(summary)).toEqual(['ai', 'chats', 'ada', 'shop']);
});

test('A Space with nothing but what Home has leaves the row, and one with a bot stays', () => {
  const summary = computer(
    [home, project('shop'), bot('ada', 2)],
    spacesOf(space('old', ['ai']), space('bots', ['ai', 'ada']), space('empty', []), space('work', ['shop'])),
  );
  const shown = rowSpaces(summary);
  expect(shown.order).toEqual(['bots', 'empty', 'work']);
  expect(resolveSelectedSpaceId(shown, 'old')).toBe(HOME_SPACE_ID);
  expect(resolveSelectedSpaceId(shown, HOME_SPACE_ID)).toBe(HOME_SPACE_ID);
  expect(resolveSelectedSpaceId(shown, 'gone')).toBe('bots');
});

test('Show Hidden brings back hidden Spaces and the ones with only what Home has, and a pick of one lasts as long', () => {
  const secret = { ...space('secret', ['site']), hidden: true };
  const summary = computer(
    [home, chats, project('shop'), project('site')],
    spacesOf(space('old', ['chats']), secret, space('work', ['shop'])),
  );
  const row = (hidden: boolean) =>
    spaceRowItems(hidden ? summary.sidebarSpaces : rowSpaces(summary), {}, hidden).map((item) => [item.spaceId, item.hidden === true]);
  expect(row(false)).toEqual([['work', false]]);
  expect(row(true)).toEqual([['old', false], ['secret', true], ['work', false]]);
  expect(resolveSelectedSpaceId(summary.sidebarSpaces, 'secret', false, true)).toBe('secret');
  expect(resolveSelectedSpaceId(rowSpaces(summary), 'secret')).toBe('work');
  // Its projects stay its own meanwhile, so they are not in Other.
  expect(listed(filterSummaryForSpace(summary, OTHER_SIDEBAR_SPACE_ID)).includes('site')).toBe(false);
});

test('Another workspace’s Spaces stand where the user dragged them among the own ones, and Hide Here hides one', () => {
  const of = (workspaceId: string, id: string) => ({ ...space(id, []), workspaceId });
  const workspaces = {
    order: ['mine', 'job'],
    defaultWorkspaceId: 'mine',
    workspaces: { mine: { name: 'Mine', showSpacesFrom: ['job'], hiddenSpaceIds: ['late'] }, job: { name: 'Job' } },
  };
  const summary = computer([project('shop')], {
    ...spacesOf(of('mine', 'a'), of('job', 'desk'), of('mine', 'b'), of('job', 'late')),
    sidebarWorkspaces: workspaces,
  });
  const row = (id: string, hidden = false) =>
    spaceRowItems(filterSummaryForWorkspace(summary, id).sidebarSpaces, {}, hidden).map((item) => item.spaceId);
  expect(row('mine')).toEqual(['a', 'desk', 'b']);
  expect(row('mine', true)).toEqual(['a', 'desk', 'b', 'late']);
  expect(row('job')).toEqual(['desk', 'late']);
});

test('While GBots are off none of their folders is in the list', () => {
  const summary = computer([project('shop'), project('ada', { gbotsProject: true })]);
  expect(listed(summary)).toEqual(['shop']);
});
