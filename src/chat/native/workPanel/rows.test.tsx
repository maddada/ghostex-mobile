/** Run with `bun test src/chat/native/workPanel/rows.test.tsx`: where a jump lands, and a work item as an Inbox row. */
type Matchers = { toBe(expected: unknown): void; toEqual(expected: unknown): void };
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => Matchers;

import '../../../../test/setup';

const { panelTarget } = await import('../cards/WorkCards');
const { asInboxRow } = await import('../cards/CoordinatorBoard');

const lists = {
  rows: [{ key: 'question:Q1' }],
  statusRows: [{ key: 'status:S1' }],
  groups: [
    { id: 'waiting', rows: [{ key: 'work:6' }] },
    { id: 'done', rows: [] },
  ],
  beingBuilt: true,
};
const at = (key: string, group?: string, beingBuilt = true) =>
  panelTarget({ key, ...(group === undefined ? {} : { group }), seq: 1 }, { ...lists, beingBuilt });

test('a jump lands on its row, wherever in the panel that is', () => {
  expect(at('question:Q1', 'needs')).toBe('ping:question:Q1');
  expect(at('status:S1')).toBe('status:status:S1');
  expect(at('work:6', 'waiting')).toBe('item:work:6');
});

test('a jump to a group lands on its title, or on the Inbox section that lists it', () => {
  expect(at('', 'waiting')).toBe('head:waiting');
  expect(at('gone', 'done')).toBe('head:done');
  expect(at('', 'needs')).toBe('head:pings');
  expect(at('', 'blocked')).toBe('head:pings');
  expect(at('', 'moving')).toBe('head:beingBuilt');
  expect(at('', 'moving', false)).toBe('head:pings');
});

test('a work item is one line of the Inbox: its mark, title and age', () => {
  expect(asInboxRow({ key: 'work:6', title: 'Terrace permit', age: '3h', detail: 'January' }, 'waiting')).toEqual({
    key: 'work:6',
    title: 'Terrace permit',
    age: '3h',
    kind: 'item',
    agentIcon: '',
    status: 'waiting',
  });
  expect(asInboxRow({ key: 't', title: 'Prices', agentIcon: 'claude' }, 'done').kind).toBe('thread');
});
