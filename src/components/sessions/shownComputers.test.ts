/** Run with `bun test src/components/sessions/shownComputers.test.ts`: which computers the one list shows. */

declare const require: (name: string) => any;
const { expect, test } = require('bun:test');

const { normalizeMobileSummary } = await import('../../contract/mobileSummary');
const { buildDrawerList } = await import('./drawerModel');
const { copyKey, hidingOpenedChat, shownCopyOf } = await import('./shownComputers');
type HiddenComputers = import('./shownComputers').HiddenComputers;
type MachineRecord = import('../../machines/store').MachineRecord;

const computer = (id: string): MachineRecord => ({
  id,
  name: id,
  host: `${id}.example`,
  username: 'sam',
  port: 22,
  savePassword: false,
  lastConnectedAt: null,
});

/** `shop` is on every computer, and each has one project of its own. */
const answer = (id: string, asks = false) => {
  const chat = (projectId: string, sessionId: string, more = {}) => ({
    projectId,
    sessionId,
    provider: 'zmx',
    globalRef: `${id}:${projectId}:${sessionId}`,
    title: sessionId,
    agent: 'claude',
    status: 'idle',
    isRunning: true,
    createdAt: `2026-12-2${id.length}T10:00:00Z`,
    lastActiveAt: '2026-12-20T10:00:00Z',
    ...more,
  });
  const summary = normalizeMobileSummary({
    ok: true,
    projects: [
      { projectId: `${id}-shop`, name: 'shop', path: '/w/shop', gitRemoteOriginUrl: 'git@example.com:sam/shop.git' },
      { projectId: `${id}-own`, name: `${id} notes`, path: `/w/${id}-notes` },
    ],
    sessions: [
      chat(`${id}-shop`, `${id}-chat`, asks ? { activity: 'attention', status: 'attention' } : {}),
      chat(`${id}-own`, `${id}-note`),
    ],
  });
  return { summary: summary!, lastError: null, fromCache: false, hasLoaded: true, loadedAt: 1 };
};

const machines = ['one', 'four', 'seven77'].map(computer);
const lists = { one: answer('one'), four: answer('four', true), seven77: answer('seven77') };

const blocks = (hiddenComputers: HiddenComputers, on = machines) =>
  buildDrawerList({
    machines: on,
    selectedMachineId: 'one',
    inventoriesByMachineId: lists as never,
    selectedSpaceId: 'other',
    selectedWorkspaceId: null,
    hiddenComputers,
    collapse: {
      expandedProjectsByMachine: { one: ['id:one-shop', 'id:one-own', 'id:four-own', 'id:seven77-own'] },
      expandedCollectionsByMachine: {},
      expandedGroupsByMachine: {},
      collapsedSessionKindsByMachine: {},
    },
  });

const drawn = (hidden: HiddenComputers, on = machines): Record<string, string[]> =>
  Object.fromEntries(
    blocks(hidden, on).flatMap((block) =>
      block.kind === 'project'
        ? [
            [
              block.card.header.title,
              block.card.children.flatMap((item) => (item.type === 'SESSION' ? [item.session.sessionId] : [])).sort(),
            ],
          ]
        : [],
    ),
  );
const shop = (hidden: HiddenComputers) => {
  const found = blocks(hidden).find((block) => block.kind === 'project' && block.card.header.title === 'shop');
  if (found?.kind !== 'project') throw new Error('no shop');
  return found.card.header;
};

test('a hidden computer leaves every project, with the projects only it has', () => {
  expect(drawn({ machines: ['four'], copies: [] })).toEqual({
    shop: ['one-chat', 'seven77-chat'],
    'one notes': ['one-note'],
    'seven77 notes': ['seven77-note'],
  });
});

test('hiding the computer the list is read from keeps the shared project, which then starts chats elsewhere', () => {
  const hidden = { machines: ['one'], copies: [] };
  expect(Object.keys(drawn(hidden)).sort()).toEqual(['four notes', 'seven77 notes', 'shop']);
  const header = shop(hidden);
  expect(header.actionTarget?.machineId).not.toBe('one');
  expect(header.closeTarget?.machineId).not.toBe('one');
  expect(header.computers?.map((row) => row.machineId)).toEqual(['four', 'seven77']);
});

test('a project can hide one of its computers alone, and says what waits there', () => {
  const hidden = { machines: [], copies: [copyKey('four', 'four-shop')] };
  expect(drawn(hidden).shop).toEqual(['one-chat', 'seven77-chat']);
  expect(drawn(hidden)['four notes']).toEqual(['four-note']);
  const row = shop(hidden).computers?.find((entry) => entry.machineId === 'four');
  expect(row).toMatchObject({ hidden: true, wait: 'attention' });
});

test("a project's choice does not count while it is on one shown computer", () => {
  const hidden = { machines: ['one', 'seven77'], copies: [copyKey('four', 'four-shop')] };
  expect(drawn(hidden).shop).toEqual(['four-chat']);
});

test('with every computer hidden the list says so, and with one computer nothing is hidden', () => {
  const none = blocks({ machines: ['one', 'four', 'seven77'], copies: [] });
  const cards = none.flatMap((block) => (block.kind === 'row' && block.item.type === 'STATE_CARD' ? [block.item] : []));
  expect(cards.map((card) => [card.title, card.hiddenComputers])).toEqual([['No computer is picked', true]]);
  expect(Object.keys(drawn({ machines: ['one'], copies: [] }, [machines[0]!])).sort()).toEqual(['one notes', 'shop']);
});

test('an opened chat shows its own computer again, and its copy of the project, and nothing else', () => {
  const hidden = { machines: ['four', 'one'], copies: [copyKey('four', 'four-shop'), copyKey('one', 'one-shop')] };
  const opened = (sessionId: string) =>
    hidingOpenedChat({ machineId: 'four', summary: lists.four.summary }, sessionId, hidden);
  expect(opened('four-chat')).toEqual({ machines: ['four'], copies: [copyKey('four', 'four-shop')] });
  expect(opened('four-note')).toEqual({ machines: ['four'], copies: [] });
  expect(opened('gone')).toEqual({ machines: [], copies: [] });
});

test('a new session from a chat on a hidden computer starts on one that shows', () => {
  const every = machines.map(({ id }) => ({ machineId: id, summary: lists[id as keyof typeof lists].summary }));
  const from = (machineId: string, projectId: string, hidden: Partial<HiddenComputers>) =>
    shownCopyOf(every, { machineId, projectId }, { machines: [], copies: [], ...hidden });
  expect(from('one', 'one-shop', {})).toEqual({ machineId: 'one', projectId: 'one-shop' });
  // The newest chat's computer, of the ones that show.
  expect(from('one', 'one-shop', { machines: ['one'] })).toEqual({ machineId: 'seven77', projectId: 'seven77-shop' });
  expect(from('one', 'one-shop', { machines: ['one', 'seven77'] })).toEqual({ machineId: 'four', projectId: 'four-shop' });
  expect(from('one', 'one-shop', { copies: [copyKey('one', 'one-shop')] }).machineId).toBe('seven77');
  // Nobody else has it.
  expect(from('one', 'one-own', { machines: ['one'] })).toEqual({ machineId: 'one', projectId: 'one-own' });
});
