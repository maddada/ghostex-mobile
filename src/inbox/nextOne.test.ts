/**
 * Run with `bun test src/inbox/nextOne.test.ts`: which item Catch up goes on to. The user, 2026-12-31: "ALWAYS take me
 * to the next one after it in the sidebar order and we don't go back to the start". The computer's twin of this test is
 * packages/gx-core/tests/catch_up_next_one.rs in the main repo.
 */

import { joinedInbox, parseInbox, type InboxList } from './list';
import { InboxRun } from './run';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void; toEqual(expected: unknown): void };

/** `rows` in the list's order: "cakes a", "cakes ?s" for a suggestion. */
function inbox(...rows: string[]): InboxList {
  const all = rows.map((row, at) => {
    const [project = '', name = ''] = row.split(' ');
    return { project, id: name.replace('?', ''), suggests: name.startsWith('?'), at: 100 - at };
  });
  const order = ['cakes', 'bikes', 'books'];
  const projects = order.map((projectId) => {
    const own = (suggests: boolean) =>
      all
        .filter((row) => row.project === projectId && row.suggests === suggests)
        .map(({ id, at }) => ({
          id,
          at,
          sessionId: 'chat',
          kind: suggests ? 'suggestion' : 'todo',
          title: id,
          answers: [{ label: 'Yes', command: {} }],
        }));
    return { projectId, name: projectId, pings: own(false), finished: [], suggestions: own(true), snoozed: [] };
  });
  return joinedInbox([{ machineId: 'm', name: 'Computer', online: true, projects: parseInbox('m', { projects }), order }], {
    gone: {},
    notSent: {},
  });
}

const titleOn = (run: InboxRun): string => run.step()?.entries[0]?.item.title ?? run.phase;
const pick = (run: InboxRun, title: string): void => {
  const entry = run.entries.find(({ item }) => item.title === title);
  if (entry !== undefined) run.open({ item: entry.key });
};
const answer = (run: InboxRun): string => {
  run.take('answered', 'Sent', 'sent');
  return titleOn(run);
};
const skip = (run: InboxRun): string => {
  run.take('later', 'Skipped', null);
  return titleOn(run);
};
const LIST = ['cakes a', 'cakes b', 'cakes c', 'bikes d', 'bikes e', 'books ?s', 'cakes ?t'];

test('from a picked row it goes down the list, through the sections, and ends there', () => {
  const run = InboxRun.over(inbox(...LIST));
  pick(run, 'b');
  expect([answer(run), skip(run), answer(run), skip(run), answer(run), skip(run)]).toEqual(['c', 'd', 'e', 's', 't', 'end']);
  expect(run.left()).toBe(1);
});

test('what comes in moves nothing, and comes after the last one', () => {
  const run = InboxRun.over(inbox(...LIST));
  pick(run, 'e');
  run.sync(inbox('cakes new', ...LIST));
  expect(titleOn(run)).toBe('e');
  expect([answer(run), answer(run), answer(run), answer(run)]).toEqual(['s', 't', 'new', 'end']);
});

test('one that was gone for a moment is back in its place', () => {
  const run = InboxRun.over(inbox(...LIST));
  pick(run, 'a');
  run.sync(inbox(...LIST.filter((row) => row !== 'cakes b')));
  run.sync(inbox(...LIST));
  expect([answer(run), answer(run)]).toEqual(['b', 'c']);
});

test('one that came in and was gone before it was shown is still new', () => {
  const run = InboxRun.over(inbox(...LIST));
  pick(run, 't');
  run.sync(inbox('cakes new', ...LIST));
  run.sync(inbox(...LIST));
  run.sync(inbox('cakes new', ...LIST));
  expect([answer(run), answer(run)]).toEqual(['new', 'end']);
});

test('leaving out the project of a suggestion goes on below it', () => {
  const run = InboxRun.over(inbox(...LIST));
  pick(run, 's');
  run.skip(run.canSkip()?.key ?? '');
  expect(titleOn(run)).toBe('t');
  run.skip(run.canSkip()?.key ?? '');
  expect(titleOn(run)).toBe('end');
  run.skip(run.projects.find(({ name }) => name === 'bikes')?.key ?? '');
  expect(titleOn(run)).toBe('end');
});

test('Undo is back on its item, or stays when that is gone', () => {
  const run = InboxRun.over(inbox(...LIST));
  pick(run, 'c');
  answer(run);
  run.undo();
  expect(titleOn(run)).toBe('c');
  run.sync(inbox(...LIST));
  expect(skip(run)).toBe('d');
  run.sync(inbox(...LIST.filter((row) => row !== 'cakes c')));
  run.undo();
  expect(titleOn(run)).toBe('d');
});

test('it goes past a folded section, and the end says so', () => {
  const run = InboxRun.over(inbox(...LIST));
  pick(run, 'b');
  run.toggleFold(run.projects.find(({ name }) => name === 'bikes')?.key ?? '');
  expect([answer(run), answer(run)]).toEqual(['c', 's']);
  // The section of what is on screen folds under it: it stays, and the next one is below.
  run.toggleFold('suggestions');
  expect(titleOn(run)).toBe('s');
  run.sync(inbox('bikes new', ...LIST.filter((row) => row !== 'cakes b' && row !== 'cakes c')));
  expect(answer(run)).toBe('end');
  expect(run.endWords().kept).toBe('5 more wait, 4 of them in folded sections');
  run.goOn();
  expect([titleOn(run), answer(run)]).toEqual(['a', 'end']);
  expect(run.waitsFolded()).toBe(true);
  run.goOn();
  expect(titleOn(run)).toBe('new');
});
