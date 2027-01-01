/**
 * Run with `bun test src/chat/native/cards/pageAnswers.test.ts`: a page's answers reach the agent once when the reply to
 * the first try is lost, and the page is over or open again as its computer has it, on 14.3.0, 15.0.2 and newer.
 */

// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types).
type Matchers = { toBe(expected: unknown): void; toEqual(expected: unknown): void };
declare const require: (path: string) => unknown;
const { afterAll, expect, mock, test } = require('bun:test') as {
  afterAll: (body: () => void) => void;
  expect: (value: unknown) => Matchers;
  mock: { module: (path: string, make: () => unknown) => void };
  test: (name: string, body: () => Promise<void> | void, timeoutMs?: number) => void;
};

type Body = { answers: Record<string, string>; open?: string[]; sendId?: string };
type Told = { type: string; error?: string };
const chat: Told[] = [];
const inbox: string[] = [];

const real = (path: string): Record<string, unknown> => ({ ...(require(path) as Record<string, unknown>) });
const mocked: [string, Record<string, unknown>, Record<string, unknown>][] = [
  [
    '../../rust/host',
    real('../../rust/host'),
    { openRustChatHostsForMachine: () => [{ dispatch: (action: Told) => chat.push(action) }] },
  ],
  [
    '../../../webPreview/machineLinks',
    real('../../../webPreview/machineLinks'),
    { openComputerForward: async () => ({ localPort: 5000 }) },
  ],
  [
    '../../../inbox/store',
    real('../../../inbox/store'),
    { notePage: (_machine: string, _page: string, sent: string) => inbox.push(sent) },
  ],
  ['../../../settingsSync/unsend', real('../../../settingsSync/unsend'), { answerUndoMs: () => 0 }],
];
for (const [path, own, stand] of mocked) mock.module(path, () => ({ ...own, ...stand }));
const realFetch = globalThis.fetch;
afterAll(() => {
  for (const [path, own] of mocked) mock.module(path, () => own);
  globalThis.fetch = realFetch;
});
const { queuePageAnswers } = require('./pageAnswers') as { queuePageAnswers: (...args: unknown[]) => void };
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A page on its computer. The reply to the first try is lost after the computer took it. */
function computer(knowsOpen: boolean) {
  const page = { answered: false, cardSentElsewhere: false, agentGot: [] as Body['answers'][], posts: [] as string[] };
  const sends = new Set<string>();
  const take = (body: Body): [number, unknown] => {
    // Another device sent the card that waited: nothing is open any more, and the page is answered as a whole.
    if (knowsOpen && page.cardSentElsewhere) delete body.open;
    if (page.answered) return [409, { ok: false, error: 'These answers were already sent.' }];
    if (knowsOpen && body.open !== undefined && body.sendId !== undefined) {
      if (!sends.has(body.sendId)) page.agentGot.push(body.answers);
      sends.add(body.sendId);
      return [200, { ok: true, leftOpen: true }];
    }
    page.answered = true;
    page.agentGot.push(body.answers);
    return [200, { ok: true }];
  };
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    page.posts.push(init.body);
    const [status, answer] = take(JSON.parse(init.body) as Body);
    if (page.posts.length === 1) throw new Error('The link broke.');
    return new Response(JSON.stringify(answer), { status });
  }) as unknown as typeof fetch;
  return page;
}

async function sendFrom(page: ReturnType<typeof computer>, pageId: string, body: Body): Promise<void> {
  chat.length = 0;
  inbox.length = 0;
  const machine = { id: 'm', name: 'Computer' };
  queuePageAnswers(machine, { scheme: 'http', host: '127.0.0.1', port: 1 }, pageId, JSON.stringify(body), 'Triage', {});
  for (let left = 60; left > 0 && !['taken', 'notSent'].includes(inbox[inbox.length - 1] ?? ''); left--) await wait(50);
  // Both tries carried the same body, byte for byte.
  expect(page.posts).toEqual([JSON.stringify(body), JSON.stringify(body)]);
}

for (const [version, id] of [
  ['15.0.2', '1'],
  ['14.3.0', '2'],
] as const) {
  test(`a page of ${version} is sent once and is over, as before`, async () => {
    const page = computer(false);
    // What the page of that version hands over: neither `open` nor `sendId` (theme.rs there).
    await sendFrom(page, id.repeat(32), { answers: { '#1': 'Yes', '#2': 'No' } });
    expect(page.agentGot).toEqual([{ '#1': 'Yes', '#2': 'No' }]);
    expect(page.answered).toBe(true);
    expect(inbox[inbox.length - 1]).toBe('taken');
    expect(inbox.includes('notSent')).toBe(false);
    expect(chat[chat.length - 1]?.type).toBe('pageSubmitSettled');
    expect(chat.some(({ type }) => type === 'pageSubmitFailed')).toBe(false);
  }, 10_000);
}

test('a page with a card that waits for its Live page is sent once and is open again', async () => {
  const page = computer(true);
  await sendFrom(page, '3'.repeat(32), { answers: { '#1': 'Yes', '#2': 'Yes' }, open: ['#1'], sendId: 'one press' });
  expect(page.agentGot.length).toBe(1);
  expect(page.answered).toBe(false);
  expect(inbox[inbox.length - 1]).toBe('notSent');
  expect(inbox.includes('taken')).toBe(false);
  // Open again without any words: nothing failed.
  const last = chat[chat.length - 1];
  expect([last?.type, last?.error]).toEqual(['pageSubmitFailed', '']);
  expect(chat.some(({ type }) => type === 'pageSubmitSettled')).toBe(false);
}, 10_000);

test('a page whose waiting card was sent on another device meanwhile is over', async () => {
  const page = computer(true);
  page.cardSentElsewhere = true;
  await sendFrom(page, '4'.repeat(32), { answers: { '#1': 'Yes', '#2': 'Yes' }, open: ['#1'], sendId: 'one press' });
  expect(page.agentGot.length).toBe(1);
  expect(page.answered).toBe(true);
  expect(inbox[inbox.length - 1]).toBe('taken');
  expect(chat[chat.length - 1]?.type).toBe('pageSubmitSettled');
}, 10_000);
