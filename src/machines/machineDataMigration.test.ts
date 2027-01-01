/** Run with `bun test src/machines/machineDataMigration.test.ts`: a chat's unsent text survives the move to another entry. */

import { planStorageMigration } from './machineDataMigration';

declare const require: (name: string) => any;
const { expect, test } = require('bun:test');

const [HIDDEN, KEPT] = ['11111111-aaaa-4aaa-8aaa-000000000001', '22222222-bbbb-4bbb-8bbb-000000000002'];
const key = (id: string): string => `ghostex.sessionChat.draft.remote-${id}:P9o0q:G0s7v`;
const draft = (text: string, at: number): string =>
  JSON.stringify({ w: at, v: JSON.stringify({ text, updatedAt: at, submitted: text === '', parked: false }) });

/** The draft left when `hidden` moves to an entry that holds `kept`. */
function moved(hidden: string, kept: string): string {
  const rows: [string, string][] = [
    [key(HIDDEN), hidden],
    [key(KEPT), kept],
  ];
  const plan = planStorageMigration(rows, new Map([[HIDDEN, KEPT]]));
  expect(plan.remove).toEqual([key(HIDDEN)]);
  return new Map([...rows, ...plan.set]).get(key(KEPT))!;
}

test('unsent text is not lost to the empty draft a chat keeps after a send', () => {
  expect(moved(draft('half a thought', 1), draft('', 2))).toBe(draft('half a thought', 1));
  expect(moved(draft('', 2), draft('half a thought', 1))).toBe(draft('half a thought', 1));
});

test('of two unsent texts the later one stays', () => {
  expect(moved(draft('newer', 2), draft('older', 1))).toBe(draft('newer', 2));
  expect(moved(draft('older', 1), draft('newer', 2))).toBe(draft('newer', 2));
});

test('messages both entries keep for the computer all stay, each once', () => {
  const unsent = (id: string) => `ghostex.sessionChat.unsend.remote-${id}:P9o0q:G0s7v`;
  const record = (ids: string[], at: number) => JSON.stringify({ w: at, v: JSON.stringify(ids.map((id) => ({ id, text: id }))) });
  const plan = planStorageMigration(
    [
      [unsent(HIDDEN), record(['a', 'b'], 2)],
      [unsent(KEPT), record(['b', 'c'], 1)],
    ],
    new Map([[HIDDEN, KEPT]]),
  );
  expect(plan).toEqual({ set: [[unsent(KEPT), record(['a', 'b', 'c'], 2)]], remove: [unsent(HIDDEN)] });
});

test('a moved message goes on under the kept entry\'s pairing, but not one from an earlier pairing', () => {
  const unsent = (id: string) => `ghostex.sessionChat.unsend.remote-${id}:P9o0q:G0s7v`;
  const record = (messages: object[]) => JSON.stringify({ w: 1, v: JSON.stringify(messages) });
  const marks = new Map([
    [HIDDEN, 'hidden-2'],
    [KEPT, 'kept-5'],
  ]);
  const messages = [
    { id: 'a', unsent: { waits: true, pairing: 'hidden-2' } },
    { id: 'b', goes: { waits: true, pairing: 'hidden-2' } },
    { id: 'c', unsent: { waits: true, pairing: 'hidden-1' } },
    { id: 'd', unsent: { waits: true } },
    { id: 'e', text: '', boxed: true },
  ];
  const moved = [
    { id: 'a', unsent: { waits: true, pairing: 'kept-5' } },
    { id: 'b', goes: { waits: true, pairing: 'kept-5' } },
    ...messages.slice(2),
  ];
  const own = { id: 'z', unsent: { waits: true, pairing: 'kept-5' } };
  const plan = (rows: [string, string][], known = marks) =>
    planStorageMigration(rows, new Map([[HIDDEN, KEPT]]), new Set(), known).set;
  const dropped: [string, string] = [unsent(HIDDEN), record(messages)];
  expect(plan([dropped])).toEqual([[unsent(KEPT), record(moved)]]);
  expect(plan([dropped, [unsent(KEPT), record([own])]])).toEqual([[unsent(KEPT), record([...moved, own])]]);
  // Without both marks nothing is said to be from the kept entry's pairing.
  expect(plan([dropped], new Map([[KEPT, 'kept-5']]))).toEqual([[unsent(KEPT), record(messages)]]);
});
