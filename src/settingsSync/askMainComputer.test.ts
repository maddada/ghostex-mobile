/**
 * Run with `bun test src/settingsSync/askMainComputer.test.ts`: picking a main computer on the phone shows what
 * changes on the other computers first, picks at once when that is nothing, and says so when no computer can tell.
 */

declare const require: (name: string) => any;
const { afterAll, beforeEach, expect, mock, test } = require('bun:test');

type Reply = { error: null; result: unknown } | { error: { code: string; message: string } };
/** What each saved computer answers, by its id; one that isn't here isn't connected. */
let replies: Record<string, () => Promise<Reply>> = {};
let asked: [string, string, unknown][] = [];

const machineLink = { ...(await import('../chat/rust/machine-link')) };
mock.module('../chat/rust/machine-link', () => ({
  ...machineLink,
  chatMachineLink: (machine: { id: string }) => ({
    current: () => (replies[machine.id] === undefined ? null : 'socket'),
    rpc: (method: string, params: unknown) => {
      asked.push([machine.id, method, params]);
      return replies[machine.id]?.() ?? Promise.resolve({ error: { code: 'unreachable', message: "Couldn't reach it" } });
    },
  }),
}));
afterAll(() => {
  mock.module('../chat/rust/machine-link', () => machineLink);
});

const { useMachinesStore } = await import('../machines/store');
const { answerMainComputer, askMainComputer, forgetMainComputerAsk, showMainComputerAsk, useMainComputerAsk } = await import(
  './askMainComputer'
);
type MachineRecord = import('../machines/store').MachineRecord;

const machine = (id: string): MachineRecord => ({
  id,
  name: id,
  host: id,
  username: 'sam',
  port: 22,
  savePassword: false,
  lastConnectedAt: null,
});
const atlas = { serverId: 'S1a', name: 'Atlas' };
const change = (title: string) => ({ title, from: 'On', to: 'Off' });
const preview = (computers: { name: string; changes: unknown[]; known?: boolean }[], more = {}): Reply => ({
  error: null,
  result: {
    main: { serverId: 'S1a', name: 'Atlas', known: true },
    categories: [
      {
        settingKey: 'syncSounds',
        label: 'Sounds and notifications',
        merged: false,
        mainKnown: true,
        computers: computers.map((computer) => ({ serverId: computer.name, known: true, ...computer })),
      },
    ],
    ...more,
  },
});
const says = (reply: Reply) => async () => reply;

let picked = 0;
/** The marks the last pick sent. */
let marks: string[] = [];
const pick = (seen: string[]) => {
  picked += 1;
  marks = seen;
};
const ask = () => askMainComputer(atlas, pick);
const question = () => useMainComputerAsk.getState().question;

beforeEach(() => {
  replies = {};
  asked = [];
  picked = 0;
  marks = [];
  answerMainComputer(false);
  useMachinesStore.setState({ hydrated: true, machines: [machine('laptop'), machine('studio')] });
});

test('what changes is shown before the pick, and only a yes picks', async () => {
  replies.laptop = says(
    preview([
      { name: 'Laptop', changes: [change('Play a sound'), change('Volume')] },
      { name: 'Studio', changes: [change('Volume')] },
      { name: 'Office', changes: [] },
    ]),
  );
  await ask();
  expect(asked).toEqual([['laptop', 'previewSettingsSync', { mainServerId: 'S1a' }]]);
  expect(picked).toBe(0);
  expect(question()?.count).toBe(3);
  expect(question()?.body).toStartWith('3 settings on Laptop, Studio change.');
  expect(question()?.note).toBe('');
  expect(question()?.computers.map((computer: { name: string }) => computer.name)).toEqual(['Laptop', 'Studio']);
  answerMainComputer(false);
  expect([picked, question()]).toEqual([0, null]);

  await ask();
  answerMainComputer(true);
  expect([picked, question()]).toEqual([1, null]);
  // A second tap while the sheet leaves picks nothing.
  answerMainComputer(true);
  expect(picked).toBe(1);
});

test('nothing is asked when nothing would change', async () => {
  replies.laptop = says(preview([{ name: 'Laptop', changes: [] }]));
  await ask();
  expect([picked, question()]).toEqual([1, null]);
});

test('settings that are put together, or not known, are never picked silently', async () => {
  replies.laptop = says(preview([{ name: 'Laptop', changes: [], known: false }]));
  await ask();
  expect(picked).toBe(0);
  expect(question()?.note).toStartWith('Not known yet for Laptop');

  const spaces = { settingKey: 'syncSpaces', label: 'Sidebar organization', merged: true, mainKnown: true, computers: [] };
  replies.laptop = says(preview([], { categories: [spaces] }));
  await ask();
  expect(picked).toBe(0);
  // Spaces have a backup of their own, so the copy isn't promised for them.
  expect(question()?.body).toBe(
    "Sidebar organization: what your computers have is put together. Where two differ, Atlas's is used.",
  );
});

test('without an answer the question says that what changes is not known', async () => {
  await ask();
  expect([asked.length, picked]).toEqual([0, 0]);
  expect(question()?.note).toStartWith("This phone can't reach your computers right now");

  replies.studio = says({ error: { code: 'notFound', message: 'No gxserver endpoint for POST /api/previewSettingsSync' } });
  await ask();
  expect(picked).toBe(0);
  expect(question()?.note).toStartWith('Atlas has an older Ghostex');
  expect(question()?.body).not.toContain('keeps a copy');
});

test('a pick says which list was seen, and a list that changed meanwhile is asked again', async () => {
  const marked = (mark: string, changes: unknown[]): Reply => {
    const reply = preview([{ name: 'Laptop', changes }], { mark: 'atlas' }) as { result: { categories: { mark?: string }[] } };
    reply.result.categories[0]!.mark = mark;
    return reply as unknown as Reply;
  };
  replies.laptop = says(marked('one', [change('Volume')]));
  await ask();
  answerMainComputer(true);
  expect([picked, marks]).toEqual([1, ['atlas', 'one']]);

  const now = marked('two', [change('Volume'), change('Play a sound')]) as { result: Record<string, unknown> };
  showMainComputerAsk(atlas, now.result, pick);
  expect([picked, question()?.count]).toEqual([1, 2]);
  answerMainComputer(true);
  expect([picked, marks]).toEqual([2, ['atlas', 'two']]);

  // Nothing to ask: the marks of the empty list go along, so a change right after it is still noticed.
  replies.laptop = says(marked('none', []));
  await ask();
  expect([picked, marks]).toEqual([3, ['atlas', 'none']]);
});

test('the computer that knows about all others is believed', async () => {
  replies.laptop = says(preview([{ name: 'Office', changes: [], known: false }]));
  replies.studio = says(preview([{ name: 'Office', changes: [change('Volume')] }]));
  await ask();
  expect([question()?.count, question()?.note]).toEqual([1, '']);
});

test('a late answer never opens a question on another page, or for an older pick', async () => {
  let answer: (reply: Reply) => void = () => undefined;
  replies.laptop = () => new Promise((resolve) => (answer = resolve));
  const waiting = ask();
  expect(useMainComputerAsk.getState().reading).toBe('S1a');
  forgetMainComputerAsk();
  answer(preview([{ name: 'Laptop', changes: [change('Volume')] }]));
  await waiting;
  expect([picked, question(), useMainComputerAsk.getState().reading]).toEqual([0, null, null]);

  const older = ask();
  const olderAnswer = answer;
  replies.laptop = says(preview([{ name: 'Laptop', changes: [change('Volume')] }]));
  await ask();
  olderAnswer(preview([{ name: 'Laptop', changes: [] }]));
  await older;
  expect([picked, question()?.count]).toEqual([0, 1]);
});
