/**
 * Run with `bun test src/inbox/newestFirst.test.ts`: Urgent is newest first over all projects, in the list and in
 * Catch up, with secret requests on top.
 */

import { joinedInbox, parseInbox, urgentIn } from './list';
import { InboxRun } from './run';

// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types).
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toEqual(expected: unknown): void };

const row = (id: string, at: number | null, kind = 'todo') => ({ id, sessionId: 'G1', kind, title: id, urgent: true, at });
const project = (projectId: string, pings: unknown[]) => ({ projectId, name: projectId, pings, finished: [], snoozed: [] });

const projects = parseInbox('m', {
  projects: [
    project('a', [row('secret-old', 10, 'secret'), row('a-new', 50), row('a-old', 20), row('approval-old', 12, 'approval')]),
    project('b', [row('secret-new', 15, 'secret'), row('b-now', null, 'approval'), row('b-newest', 60), row('b-middle', 30)]),
  ],
});
const list = joinedInbox([{ machineId: 'm', name: 'Computer', online: true, projects, order: ['a', 'b'] }], {
  gone: {},
  notSent: {},
});
const NEWEST_FIRST = ['secret-new', 'secret-old', 'b-now', 'approval-old', 'b-newest', 'a-new', 'b-middle', 'a-old'];

test('Urgent is newest first over all projects', () => {
  expect(urgentIn(list).map(({ item }) => item.id)).toEqual(NEWEST_FIRST);
});

test('Catch up goes through Urgent in the same order', () => {
  const urgent = InboxRun.over(list).sections()[0];
  expect(urgent?.entries.map(({ item }) => item.id)).toEqual(NEWEST_FIRST);
});
