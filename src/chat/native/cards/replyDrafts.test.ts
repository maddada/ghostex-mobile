/**
 * Run with `bun test src/chat/native/cards/replyDrafts.test.ts`: a suggestion's comment and the reason it is dismissed
 * stay its own drafts, and only a computer that keeps them apart gets them.
 */

type Matchers = { toBe(expected: unknown): void; toEqual(expected: unknown): void };
declare const test: (name: string, body: () => void | Promise<void>) => void;
declare const expect: (value: unknown) => Matchers;
declare const jest: { mock(specifier: string, factory: () => unknown): void };

import type { ReplyDraftScope } from './replyDrafts';

type Call = { op: string; row?: string; text?: string; rows?: string[]; sessionId: string };
const calls: Call[] = [];
const lists: Record<string, unknown> = {};
/** The chats whose computer cannot be reached. */
const away = new Set<string>();
/** Runs while the computer reads its list. */
const during: Record<string, () => void> = {};
const answer = async (params: Call) => {
  calls.push(params);
  if (away.has(params.sessionId)) return { error: { code: 'unreachable', message: 'Away' } };
  if (params.op === 'list') during[params.sessionId]?.();
  return { error: null, result: params.op === 'list' ? lists[params.sessionId] : {} };
};
jest.mock('../../rust/machine-link', () => ({
  chatMachineLink: () => ({ rpc: (_: string, params: Call) => answer(params) }),
}));
jest.mock('../../rust/transport', () => ({
  sessionChatRpc: (_: unknown, __: string, params: Call) => answer(params),
}));

/** What an earlier run of the app left on the phone. */
const at = Date.now();
const left = {
  'm/P1/newer\nstatus-note:N1:comment': { text: 'Old words', at },
  'm/P1/none\nstatus-note:N1:comment': { text: 'Queued on the computer since', at },
  'm/P1/told\nstatus-note:N1:comment': { text: '', at, unsent: true },
  'm/P1/away\nstatus-note:N1:comment': { text: 'Typed without a connection', at, unsent: true },
};
let onPhone = JSON.stringify(left);
jest.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async () => onPhone,
    setItem: async (_: string, text: string) => {
      onPhone = text;
    },
  },
}));

const { commentDraftRow, dropReplyDrafts, keepReplyDraft, loadReplyDrafts, replyDraft, SESSION_REPLY_ROW } = await import(
  './replyDrafts'
);

const scope = (sessionId: string) => ({ machine: { id: 'm' }, projectId: 'P1', sessionId }) as unknown as ReplyDraftScope;
/** Longer than the pause before a save. */
const saved = () => new Promise<void>((done) => setTimeout(done, 500));
const sent = (sessionId: string, op: string) => calls.filter((call) => call.sessionId === sessionId && call.op === op);

const comment = commentDraftRow('status-note:N1');
const why = 'status-note:N1:why';

test('a computer that keeps them apart: its comment is read, stays out of Reply and is saved', async () => {
  const chat = scope('new');
  lists.new = { drafts: {}, ownDrafts: { [comment]: 'Only gusts' } };
  keepReplyDraft(chat, why, 'Not now');
  loadReplyDrafts(chat);
  await saved();
  expect(replyDraft(chat, comment)).toBe('Only gusts');
  expect(replyDraft(chat, why)).toBe('Not now');
  expect(replyDraft(chat, SESSION_REPLY_ROW)).toBe('');
  expect(sent('new', 'drop')).toEqual([]);
  // Typed before the computer answered.
  expect(sent('new', 'set').map(({ row, text }) => [row, text])).toEqual([[why, 'Not now']]);

  keepReplyDraft(chat, comment, 'Only gusts over 40');
  await saved();
  expect(sent('new', 'set').at(-1)?.text).toBe('Only gusts over 40');
  dropReplyDrafts(chat, [comment]);
  expect(replyDraft(chat, comment)).toBe('');
  expect(replyDraft(chat, why)).toBe('Not now');
});

test('an older computer gets none, and they stay on the phone', async () => {
  const chat = scope('old');
  lists.old = { drafts: { 'work-ask:W1:Q1': 'An old reply' } };
  keepReplyDraft(chat, comment, 'Only gusts');
  loadReplyDrafts(chat);
  await saved();
  keepReplyDraft(chat, comment, 'Only gusts over 40');
  await saved();
  expect(replyDraft(chat, comment)).toBe('Only gusts over 40');
  expect(replyDraft(chat, SESSION_REPLY_ROW)).toBe('An old reply');
  expect(sent('old', 'set').map(({ row }) => row)).toEqual([SESSION_REPLY_ROW]);
  expect(sent('old', 'drop').flatMap(({ rows }) => rows)).toEqual(['work-ask:W1:Q1']);
});

test('the computer has newer words: they win over what an earlier run left on the phone', async () => {
  lists.newer = { drafts: {}, ownDrafts: { [comment]: 'Newer words' } };
  during.newer = () => expect(replyDraft(scope('newer'), comment)).toBe('Old words');
  loadReplyDrafts(scope('newer'));
  await saved();
  expect(replyDraft(scope('newer'), comment)).toBe('Newer words');
  expect(sent('newer', 'set')).toEqual([]);
});

test('the computer has none any more: the phone shows none and brings none back', async () => {
  lists.none = { drafts: {}, ownDrafts: {} };
  loadReplyDrafts(scope('none'));
  await saved();
  expect(replyDraft(scope('none'), comment)).toBe('');
  expect(sent('none', 'set')).toEqual([]);
});

test('a computer that was away is asked again, and gets what it never got once', async () => {
  const chat = scope('away');
  lists.away = { drafts: {}, ownDrafts: { [comment]: 'Older words' } };
  away.add('away');
  loadReplyDrafts(chat);
  await saved();
  expect(replyDraft(chat, comment)).toBe('Typed without a connection');
  expect(sent('away', 'set')).toEqual([]);
  away.delete('away');
  loadReplyDrafts(chat);
  await saved();
  expect(replyDraft(chat, comment)).toBe('Typed without a connection');
  expect(sent('away', 'set').map(({ text }) => text)).toEqual(['Typed without a connection']);
  await saved();
  const later = JSON.parse(onPhone);
  expect(later['m/P1/away\nstatus-note:N1:comment']).toEqual({ text: 'Typed without a connection', at });
});

test('what is typed or queued while the list is read stays so', async () => {
  const chat = scope('during');
  lists.during = { drafts: {}, ownDrafts: { [comment]: 'Just queued', [why]: 'Before' } };
  during.during = () => {
    dropReplyDrafts(chat, [comment]);
    keepReplyDraft(chat, why, 'Typed now');
  };
  loadReplyDrafts(chat);
  await saved();
  expect(replyDraft(chat, comment)).toBe('');
  expect(replyDraft(chat, why)).toBe('Typed now');
});

test('a comment queued while the computer was away stays gone, and the computer hears of it later', async () => {
  const chat = scope('gone');
  lists.gone = { drafts: {}, ownDrafts: { [comment]: 'Queued by now' } };
  loadReplyDrafts(chat);
  await saved();
  expect(replyDraft(chat, comment)).toBe('Queued by now');
  away.add('gone');
  dropReplyDrafts(chat, [comment]);
  await saved();
  expect(replyDraft(chat, comment)).toBe('');
  // What the next start of the app reads: gone, and not told yet.
  const { text, unsent } = JSON.parse(onPhone)['m/P1/gone\nstatus-note:N1:comment'];
  expect([text, unsent]).toEqual(['', true]);
  away.delete('gone');
  dropReplyDrafts(chat, [comment]);
  await saved();
  expect(JSON.parse(onPhone)['m/P1/gone\nstatus-note:N1:comment']).toBe(undefined);
});

test('gone since an earlier run: the computer is told, and its old words do not come back', async () => {
  lists.told = { drafts: {}, ownDrafts: { [comment]: 'Queued before the restart' } };
  loadReplyDrafts(scope('told'));
  await saved();
  await saved();
  expect(replyDraft(scope('told'), comment)).toBe('');
  expect(sent('told', 'set').map(({ text }) => text)).toEqual(['']);
  expect(JSON.parse(onPhone)['m/P1/told\nstatus-note:N1:comment']).toBe(undefined);
});
