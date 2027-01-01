/**
 * The Inbox's answers that tell an agent something, from the tap until their computer says what became of them: every
 * open chat of the item shows the message meanwhile, and the phone keeps the answer, so a closed app or a lost connection
 * never loses one. `store.ts` sends them and takes them back.
 *
 * CDXC:Inbox 2026-12-29 DECISION:
 * User, of what the Inbox and taps still took too long for: "can we speed up the slow ones too?", with "A reply from the
 * phone's own Inbox shows in the chat only after the Undo time." The chat has the message on the tap (gx-chat-core
 * `extras/inbox_catch_up/elsewhere.rs`), and Undo keeps its full time and takes it out again. The computer still waits out
 * the Undo and sends the answer, so nothing goes twice: every try of one answer carries the same `answerId`, which it
 * takes once. A written answer is tried until its computer has it, any other only as long as somebody would still expect
 * it (`triedFor`).
 * SEE-ALSO: apps/desktop/src/app/gx_store/inbox/on_record.rs (the desktop's, with the same rules),
 * server/src/server/inbox_http.rs (`answer`, `undo`, `outcome`).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import { inWords } from '../chat/native/cards/answers';
import type { UserAction } from '../chat/rust/actions';
import { onRustChatHostStarted, openRustChatHostsForMachine, type RustChatHost } from '../chat/rust/host';

/**
 * What the reader wrote and ticked, which an answer that was taken back or did not go through gives back to its item.
 * `comment` when the words are a suggestion's Comment + queue.
 */
export type InboxWritten = { reply?: string; picks?: string[]; comment?: true };

/**
 * A command as its computer gets it. `asWords` marks a reply for an older Ghostex, which takes ticks or words but not
 * both: until it goes out, the command keeps the two apart for an Undo (desktop gx_store/inbox `as_sent`).
 */
export function asSent(command: unknown): unknown {
  type Reply = { asWords?: boolean; picks?: string[]; text?: string };
  const { asWords, picks = [], text = '', ...own } = (command ?? {}) as Reply;
  return asWords === true ? { ...own, text: inWords(picks, text) } : command;
}

const STORAGE_KEY = 'ghostex.mobile.inboxAnswers.v1';

export type KeptAnswer = InboxWritten & {
  id: string;
  machineId: string;
  projectId: string;
  sessionId: string;
  item: string;
  offer: string;
  command: unknown;
  /** What the item is called with when the answer did not go through (`InboxWords`). */
  label: string;
  pressedMs: number;
  /** When it can no longer be undone. */
  untilMs: number;
  /** Taken back; its computer has not said yet that it heard so. */
  undone?: true;
};

let kept: readonly KeptAnswer[] = [];
/** One write after the other, and none before what an earlier run left was read. */
let writing: Promise<unknown> = Promise.resolve();

function save(next: readonly KeptAnswer[]): void {
  kept = next;
  writing = writing
    .then(() =>
      kept.length === 0 ? AsyncStorage.removeItem(STORAGE_KEY) : AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(kept)),
    )
    .catch(() => undefined);
}

export const keptAnswer = (id: string): KeptAnswer | undefined => kept.find((one) => one.id === id);

/**
 * How long after its Undo an answer is still tried. Words beside a pick go back to their box with it: a pick, such as
 * Merge, is not wanted hours later.
 */
export const triedFor = ({ reply, picks = [] }: InboxWritten): number =>
  reply === undefined || picks.length > 0 ? 60_000 : 12 * 60 * 60_000;

/** The session of a chat's host; none for a page's "Ask for changes" box. */
function sessionOf(host: RustChatHost): string | null {
  const [, , sessionId, box] = JSON.parse(host.retainedKey) as (string | undefined)[];
  return sessionId === undefined || box !== undefined ? null : sessionId;
}

/** The core's own command, which `UserAction` does not list. */
const say = (host: RustChatHost, fields: Record<string, unknown>): void =>
  host.dispatch({ type: 'inboxAnswer', ...fields } as unknown as UserAction);

function tellChats({ machineId, sessionId }: KeptAnswer, fields: Record<string, unknown>): void {
  for (const host of openRustChatHostsForMachine(machineId)) if (sessionOf(host) === sessionId) say(host, fields);
}

const waits = ({ id, item, command, untilMs }: KeptAnswer): Record<string, unknown> => ({
  op: 'waits',
  answerId: id,
  item,
  command: asSent(command),
  leftMs: Math.max(untilMs - Date.now(), 0),
});

onRustChatHostStarted((machineId, host) => {
  const sessionId = sessionOf(host);
  for (const one of kept) {
    if (one.machineId === machineId && one.sessionId === sessionId && one.undone !== true) say(host, waits(one));
  }
});

/** An answer was given: the open chats show it. */
export function putOnRecord(answer: KeptAnswer): void {
  save([...kept.filter((one) => one.id !== answer.id), answer]);
  tellChats(answer, waits(answer));
}

/** It was taken back: it leaves the chats now, and stays on record until its computer has heard of it. */
export function markUndone(id: string): void {
  const answer = keptAnswer(id);
  if (answer === undefined) return;
  save(kept.map((one) => (one.id === id ? { ...one, undone: true } : one)));
  tellChats(answer, { op: 'back', answerId: id });
}

/** Its computer sent it, as `message` when it became one; or it did not go through. */
export function endAnswer(id: string, went: { message: unknown } | 'back' | 'known'): void {
  const answer = keptAnswer(id);
  if (answer === undefined) return;
  save(kept.filter((one) => one.id !== id));
  if (went === 'back') tellChats(answer, { op: 'back', answerId: id });
  else if (went !== 'known') tellChats(answer, { op: 'landed', answerId: id, message: went.message });
}

/** What an earlier run of the app left, once. */
export function readRecord(): Promise<KeptAnswer[]> {
  const read = writing.then(async () => {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    const stored: unknown = raw === null ? [] : JSON.parse(raw);
    const left = (Array.isArray(stored) ? (stored as KeptAnswer[]) : []).filter(
      ({ id }) => typeof id === 'string' && keptAnswer(id) === undefined,
    );
    kept = [...left, ...kept];
    for (const one of left) if (one.undone !== true) tellChats(one, waits(one));
    return left;
  });
  writing = read.catch(() => undefined);
  return read.catch(() => []);
}
