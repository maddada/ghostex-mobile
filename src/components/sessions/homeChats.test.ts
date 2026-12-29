declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toEqual(expected: unknown): void };

/** Run with `bun test src/components/sessions/homeChats.test.ts`: no chat of a home project is lost or listed twice. */
import type { MachineInventory } from '../../inventory/store';
import type { MachineRecord } from '../../machines/store';
import type { DrawerListInput } from './drawerModel';

const { parseMobileSummary } = await import('../../contract/mobileSummary/parseSummary');
const { earlierChiefRows } = await import('../../contract/chief');
const { buildDrawerList, cards } = await import('./drawerModel').then((model) => ({
  buildDrawerList: model.buildDrawerList,
  cards: (blocks: ReturnType<typeof model.buildDrawerList>) =>
    blocks.flatMap((block) => (block.kind === 'project' ? [block.card] : [])),
}));

type Raw = Record<string, unknown> & { sessionId: string };
const chat = (sessionId: string, projectId: string, more: object = {}): Raw => ({
  sessionId,
  projectId,
  projectPath: `/${projectId}`,
  title: sessionId,
  displayTitle: sessionId,
  provider: 'zmx',
  zmxName: sessionId,
  kind: 'agent',
  status: 'idle',
  isLive: true,
  globalRef: sessionId,
  ...more,
});
const asleep = { isLive: false, isSleeping: true, status: 'sleep' };

/** One computer (`id` starts every id on it) with each kind of chat its home project can hold. */
function computer(id: string, options: { noProject?: boolean; more?: object } = {}) {
  const sessions = [
    chat(`${id}-ai`, `${id}-home`, { isChief: true, coordinatorRole: 'coordinator' }),
    chat(`${id}-earlier`, `${id}-home`, { chiefEarlier: true, ...asleep }),
    chat(`${id}-earlier-awake`, `${id}-home`, { chiefEarlier: true }),
    chat(`${id}-other`, `${id}-home`),
    chat(`${id}-pinned`, `${id}-home`, { isPinned: true }),
    chat(`${id}-help`, `${id}-config`),
    chat(`${id}-worker`, `${id}-home`, { coordinatorProjectId: `${id}-home`, coordinatorSessionId: `${id}-ai` }),
    chat(`${id}-code-worker`, `${id}-code`, {
      coordinatorProjectId: `${id}-home`,
      coordinatorSessionId: `${id}-ai`,
      awaitingApproval: true,
    }),
    ...(options.noProject === false ? [] : [chat(`${id}-loose`, `${id}-none`)]),
  ];
  const summary = parseMobileSummary(
    JSON.stringify({
      sessions,
      projects: [
        { projectId: `${id}-home`, name: 'me', path: `/${id}`, isHome: true },
        ...(options.noProject === false
          ? [{ projectId: `${id}-config`, name: 'config', path: `/${id}/config` }]
          : [
              { projectId: `${id}-none`, name: 'No project', path: `/${id}/no-project`, isNoProject: true },
              { projectId: `${id}-config`, name: 'config', path: `/${id}/config`, isHelpHome: true },
            ]),
        { projectId: `${id}-code`, name: `${id}-code`, path: `/${id}/code` },
      ],
      ...options.more,
    }),
  );
  if (summary === null || summary.sessions.length !== sessions.length) throw new Error('the summary did not parse');
  return summary;
}

type Summary = ReturnType<typeof computer>;

function list(summaries: Record<string, Summary>, more: Partial<DrawerListInput> = {}) {
  const ids = Object.keys(summaries);
  const keys = ids.flatMap((id) => ['home', 'none', 'config', 'code'].map((project) => `id:${id}-${project}`));
  const blocks = buildDrawerList({
    machines: ids.map((id) => ({ id, name: id, host: id }) as unknown as MachineRecord),
    selectedMachineId: ids[0]!,
    inventoriesByMachineId: Object.fromEntries(
      ids.map((id) => [id, { summary: summaries[id], lastError: null, hasLoaded: true } as unknown as MachineInventory]),
    ),
    selectedSpaceId: 'other',
    selectedWorkspaceId: null,
    collapse: {
      expandedProjectsByMachine: { [ids[0]!]: keys },
      expandedCollectionsByMachine: {},
      expandedGroupsByMachine: {},
      collapsedSessionKindsByMachine: {},
    },
    ...more,
  });
  const shown = cards(blocks);
  const chats = (card: (typeof shown)[number] | undefined) =>
    (card?.children ?? []).flatMap((item) => (item.type === 'SESSION' ? [item.session.sessionId] : [])).sort();
  const home = shown.find((card) => card.header.isHome === true);
  return {
    row: home?.header.chiefRow,
    underRow: chats(home),
    chats: chats(shown.find((card) => card.header.isNoProject === true)),
    all: shown.flatMap(chats).sort(),
    cards: shown,
  };
}

const inChats = (id: string) =>
  ['earlier-awake', 'help', 'loose', 'other', 'pinned', 'worker'].map((name) => `${id}-${name}`);
const everyId = (summary: Summary) => summary.sessions.map((session) => session.sessionId).sort();

test('one computer: every home chat is in the row, Chats or Earlier Chats', () => {
  const summary = computer('a');
  const shown = list({ a: summary });
  expect(shown.row?.item?.session.sessionId).toEqual('a-ai');
  expect(shown.underRow).toEqual([]);
  expect(shown.chats).toEqual(inChats('a'));
  const asleepOnly = earlierChiefRows('a', [{ id: 'a', label: 'A', summary }], {})
    .map((row) => row.chat.sessionId)
    .filter((id) => !shown.all.includes(id));
  expect([...shown.all, 'a-ai', ...asleepOnly].sort()).toEqual(everyId(summary));
  const headings = shown.cards
    .find((card) => card.header.isNoProject === true)!
    .children.flatMap((item) => (item.type === 'SESSION_KIND_LABEL' ? [item.label] : []));
  expect(headings).toEqual(['Pinned', 'Sessions']);
});

test('a worker of Ghostex AI in another project still turns its row red', () => {
  const { row } = list({ a: computer('a') });
  expect(row?.item?.coordinatorBadge).toEqual({ count: 1, tone: 'approval' });
  expect(row?.item?.nesting?.threadCount).toEqual(0);
});

test('every computer in one list: the main computer gives the row, and the others open from the pill of the chat', () => {
  const summaries = { a: computer('a'), b: computer('b') };
  const shown = list(summaries, { mainMachineId: 'b' });
  expect(shown.row?.machineId).toEqual('b');
  expect(shown.row?.item?.session.sessionId).toEqual('b-ai');
  expect(list(summaries).row?.machineId).toEqual('a');
  expect(shown.underRow).toEqual([]);
  expect(shown.chats).toEqual([...inChats('a'), ...inChats('b')]);
  const earlier = earlierChiefRows(
    'b',
    [
      { id: 'a', label: 'A', summary: summaries.a },
      { id: 'b', label: 'B', summary: summaries.b },
    ],
    {},
  );
  // The other computer's chat of now opens from the pill above the chat box.
  expect(earlier.some((row) => row.chat.sessionId === 'a-ai')).toEqual(false);
  const waiting = earlier.map((row) => row.chat.sessionId).filter((id) => !shown.all.includes(id));
  expect([...shown.all, 'a-ai', 'b-ai', ...waiting].sort()).toEqual([...everyId(summaries.a), ...everyId(summaries.b)].sort());
});

test('a computer from before No project keeps its home chats under the row', () => {
  const summary = computer('a', { noProject: false });
  const shown = list({ a: summary });
  expect([...shown.all, 'a-ai'].sort()).toEqual(everyId(summary));
  expect(shown.underRow).toEqual(['a-earlier', 'a-earlier-awake', 'a-other', 'a-pinned', 'a-worker']);
});

test('with Ghostex AI in a Space and No project in Other, the home chats go with Chats', () => {
  const summary = computer('a', {
    more: { sidebarSpaces: { order: ['work'], spaces: { work: { name: 'Work', memberProjectIds: ['a-home'] } } } },
  });
  const work = list({ a: summary }, { selectedSpaceId: 'work' });
  expect(work.row?.item?.session.sessionId).toEqual('a-ai');
  expect(work.row?.item?.coordinatorBadge?.tone).toEqual('approval');
  expect(work.all).toEqual([]);
  expect(list({ a: summary }, { selectedSpaceId: 'other' }).chats).toEqual(inChats('a'));
});
