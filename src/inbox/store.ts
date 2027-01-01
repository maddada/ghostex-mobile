/**
 * Reads the Inbox of every project from each computer and sends what a tap does to it (`list.ts` joins them). A
 * computer says when its Inbox changed on the live channel the notifications already keep open
 * (`notifications/feedStream.ts`), and it is read again then and whenever that channel opens, so nothing here polls.
 *
 * An answer waits out its Undo on the computer, not here, so leaving the app never loses it; until the computer says
 * that it was sent, the phone keeps it too and its open chat shows it (`onRecord.ts`). What takes many items away at once
 * is the exception (`takeMany.ts`).
 */

import { useMemo } from 'react';
import { create } from 'zustand';

import { obj, str } from '../chat/native/cards/json';
import { answerUndoMs } from '../settingsSync/unsend';
import { answeredApproval } from '../chat/rust/host';
import { chatMachineLink } from '../chat/rust/machine-link';
import { randomUuid } from '../chat/rust/host-records';
import { clearToast, showToast } from '../components/common/appToast';
import { NOTICE_WITH_BUTTON_MS } from '../components/common/NoticeToast';
import { InboxCopy } from '../copy';
import { useInventoryStore } from '../inventory/store';
import { sameProjectKeys } from '../contract/mergedComputers';
import { computersOnce } from '../machines/computersInUse';
import { enabledMachines, machineDisplayLabel, useMachinesStore } from '../machines/store';
import { approvalWaitFor } from '../notifications/approvals';
import { useAttentionFeedStore } from '../notifications/feedStore';
import { giveOwnerAnswer, ownerAnswer } from './approvals';
import { onInboxChanged } from './inboxChanges';
import { SETTLES_MS, staysGone, takenAt, type Gone, type Read } from './gone';
import {
  inboxItemKey,
  itemsOf,
  joinedInbox,
  pageKey,
  parseInbox,
  snoozedKey,
  type Answered,
  type InboxItem,
  type InboxList,
  type InboxProject,
  type InboxSnoozed,
} from './list';
import {
  asSent,
  endAnswer,
  keptAnswer,
  markUndone,
  putOnRecord,
  readRecord,
  triedFor,
  type InboxWritten,
  type KeptAnswer,
} from './onRecord';
import { withRating } from './rating';

const READ_TIMEOUT_MS = 15_000;
/** How long an answer whose computer cannot be reached is tried again before its item is back. */
const TRY_FOR_MS = 60_000;
const UNDO_TOLD_FOR_MS = 100_000;
/** What gxserver says to an answer it already has (server/src/server/inbox_http.rs). */
export const ALREADY_ANSWERED = 'This is already answered.';
/** How long a computer surely knows what it sent: its ledger keeps that for a day. */
const KNOWN_FOR_MS = 23 * 60 * 60_000;
/** How long an older Ghostex, which can't be asked, surely takes an answer only once: it forgets one after ten minutes. */
const OLDER_KNOWS_FOR_MS = 9 * 60_000;
/** A computer's words for a request that only a newer Ghostex knows. */
const UNKNOWN_REQUEST = "The Inbox doesn't know this request.";
/** The longest wait a computer takes that does not say its own (`waitsMs`). */
const OLD_LONGEST_WAIT_MS = 30_000;

/**
 * How long `command` can be taken back: its computer holds it as long as the notice with Undo shows. An answer waits as
 * long as Unsend is set to, 5 seconds while that is off, and what tells no agent (Seen, Snooze, Dismiss) at least as long
 * as any notice with a button.
 *
 * CDXC:Inbox 2026-12-28 DECISION:
 * User: "The num, how I have it, should apply for both. If I have 5 seconds' undo, I should see a toast for 5 seconds so I can undo what I just did". One setting for the chat box, the Inbox, Catch up and Live pages, on the phone and the computer.
 */
export function undoMsOf(machineId: string, command: unknown): number {
  const wait = tellsNoAgent(command) ? quietUndoMs() : answerUndoMs();
  return Math.min(wait, longestWait.get(machineId) ?? OLD_LONGEST_WAIT_MS);
}

/** For what tells no agent anything. */
export const quietUndoMs = (): number => Math.max(answerUndoMs(), NOTICE_WITH_BUTTON_MS);

/** Mirrors `is_quiet` in packages/gx-chat-core/src/extras/inbox_undo.rs. */
function tellsNoAgent(command: unknown): boolean {
  const { type, op, approve, answer } = obj(command) ?? {};
  if (type === 'markAllInboxRead') return approve !== true;
  if (type === 'coordinatorBoardAnswer') return op === 'cancel';
  if (type === 'inboxStatuses') return op === 'answer' && answer === 'dismiss';
  return type === 'cancelQuestion' || type === 'snoozeQuestion' || type === 'snoozeWorkAsk';
}

type InboxState = {
  /** Per computer, its last answer. A computer that cannot be reached keeps it; one without an Inbox has none. */
  projects: Record<string, readonly InboxProject[]>;
  /** The computers that answered that they have no Inbox. */
  without: Readonly<Record<string, true>>;
  /** What was just answered here, which leaves the list on the tap (`gone.ts`), and what did not go through. */
  gone: Answered['gone'];
  notSent: Answered['notSent'];
};

export const useInboxStore = create<InboxState>()(() => ({ projects: {}, without: {}, gone: {}, notSent: {} }));

/** Answers come back out of order: only one asked for after the last one kept is kept. */
let calls = 0;
const kept = new Map<string, number>();
/** The number of the last call made to each computer (`update`). */
const started = new Map<string, number>();

function nextCall(machineId: string): Read {
  calls += 1;
  started.set(machineId, calls);
  return { call: calls, at: Date.now() };
}

/** Per computer, what can be made open again there after its Undo: what was seen, what was snoozed or dismissed, and an answered page. */
type Restores = { seen: boolean; closed: boolean; answers: boolean };
const restorable = new Map<string, Restores>();
const longestWait = new Map<string, number>();
export const inboxRestores = (machineId: string): Restores =>
  restorable.get(machineId) ?? { seen: false, closed: false, answers: false };

/** A computer's answer as its projects. */
function listOf(machineId: string, answer: unknown): InboxProject[] {
  const says = (typeof answer === 'object' && answer !== null ? answer : {}) as Record<string, unknown>;
  restorable.set(machineId, {
    seen: says.restores === true,
    closed: says.restoresClosed === true,
    answers: says.takesBack === true,
  });
  if (typeof says.waitsMs === 'number') longestWait.set(machineId, says.waitsMs);
  return parseInbox(machineId, answer);
}

function keep(machineId: string, read: Read, projects: readonly InboxProject[] | null): void {
  if ((kept.get(machineId) ?? 0) > read.call) return;
  kept.set(machineId, read.call);
  useInboxStore.setState((state) => {
    const { [machineId]: _, ...others } = state.projects;
    const { [machineId]: __, ...without } = state.without;
    const rows = rowsByKey(projects ?? []);
    const gone = Object.fromEntries(
      Object.entries(state.gone).filter(([key, of]) => of.machineId !== machineId || staysGone(of, rows.get(key), read)),
    );
    // What the computer no longer lists has nothing left to send again.
    const notSent = Object.fromEntries(
      Object.entries(state.notSent).filter(([key]) => !key.startsWith(`${machineId}:`) || rows.has(key)),
    );
    return projects === null
      ? { projects: others, without: { ...without, [machineId]: true }, gone, notSent }
      : { projects: { ...others, [machineId]: projects }, without, gone, notSent };
  });
}

/** A computer's rows as `gone` names them; a page answers for all of its items. */
function rowsByKey(projects: readonly InboxProject[]): Map<string, InboxItem | InboxSnoozed> {
  const rows = new Map<string, InboxItem | InboxSnoozed>();
  for (const project of projects) {
    for (const item of itemsOf(project)) {
      rows.set(inboxItemKey(project.machineId, item), item);
      if (item.page !== null) rows.set(pageKey(item.page.id), item);
    }
    for (const item of project.snoozed) rows.set(snoozedKey(project.machineId, item), item);
  }
  return rows;
}

type Outcome = { ok: true; result: unknown } | { ok: false; code: string; message: string };

async function ask(machineId: string, method: 'readInbox' | 'updateInbox', params: unknown): Promise<Outcome> {
  const machine = enabledMachines(useMachinesStore.getState()).find((entry) => entry.id === machineId);
  const unreachable: Outcome = { ok: false, code: 'unreachable', message: InboxCopy.unreachable };
  if (machine === undefined) return unreachable;
  const link = chatMachineLink(machine);
  const route = await link.route();
  if (route === 'legacy') return { ok: false, code: 'notFound', message: '' };
  if (route !== 'socket') return unreachable;
  const answer = await link.rpc(method, params, READ_TIMEOUT_MS);
  if (answer.error === null || answer.error === undefined) return { ok: true, result: answer.result };
  if (answer.error.code === 'unreachable') return unreachable;
  return { ok: false, code: answer.error.code ?? '', message: answer.error.message };
}

/** Reads one computer's Inbox again; `fresh` has it look at its chats first, for something that just happened there. */
export async function refreshInbox(machineId: string, fresh = false): Promise<void> {
  const read = nextCall(machineId);
  try {
    const answer = await ask(machineId, 'readInbox', { fresh });
    if (answer.ok) keep(machineId, read, listOf(machineId, answer.result));
    // Any other refusal is a Ghostex without an Inbox, or one that gives this phone none.
    else if (answer.code !== 'unreachable') keep(machineId, read, null);
  } catch {
    // Out of reach: its last list stays, and is read again when its live channel opens.
  }
}

export async function refreshEveryInbox(): Promise<void> {
  await Promise.all(enabledMachines(useMachinesStore.getState()).map((machine) => refreshInbox(machine.id)));
}

onInboxChanged((machineId) => void refreshInbox(machineId));

/** Sends one change and keeps the list it gives. */
async function change(machineId: string, params: unknown): Promise<Outcome> {
  const read = nextCall(machineId);
  try {
    const answer = await ask(machineId, 'updateInbox', params);
    if (answer.ok) {
      keep(machineId, read, listOf(machineId, answer.result));
      // A list asked for while the change was on its way counts as the newer one and can still be from before it.
      if ((started.get(machineId) ?? 0) > read.call) void refreshInbox(machineId);
    }
    return answer;
  } catch {
    return { ok: false, code: 'unreachable', message: InboxCopy.unreachable };
  }
}

/**
 * The change, tried again until `until` when its computer could not be reached and as long as it is `wanted`.
 */
export async function keepChanging(
  machineId: string,
  params: object,
  wanted: () => boolean,
  { until = Date.now() + TRY_FOR_MS }: { until?: number } = {},
): Promise<Outcome> {
  for (let tries = 1; ; tries += 1) {
    const answer = await change(machineId, params);
    if (answer.ok || !wanted()) return answer;
    if (answer.code !== 'unreachable') {
      // An earlier try got there and only its reply was lost.
      if (tries === 1 || answer.message !== ALREADY_ANSWERED) return answer;
      return { ok: true, result: null };
    }
    if (Date.now() >= until) return answer;
    await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * 2 ** Math.min(tries - 1, 3), 8000)));
    if (!wanted()) return answer;
  }
}

/** A change to the list itself: what went wrong is only said. */
async function update(machineId: string, params: unknown, failed: string): Promise<boolean> {
  const answer = await change(machineId, params);
  if (answer.ok) return true;
  void refreshInbox(machineId);
  showToast(answer.message || InboxCopy.unreachable, { error: true, title: failed });
  return false;
}

/** Marks every ping of a project read: they stay in the list and no longer count. */
export const markPingsRead = (project: InboxProject): Promise<boolean> =>
  update(project.machineId, { op: 'markPingsRead', projectId: project.projectId }, InboxCopy.pingsNotRead);

/** Mutes or unmutes a project on every computer of the list that has it: each computer keeps its own mute. */
export function muteInboxProject(project: InboxProject, muted: boolean): void {
  const copies = currentInbox().projects.filter(
    (one) => one.key === project.key || (project.same !== undefined && one.same === project.same),
  );
  for (const { machineId, projectId } of copies.length > 0 ? copies : [project]) muteProject(machineId, projectId, muted);
}

/** Mutes a project from the session list, in the same place as the Inbox's own row. */
export function muteProject(machineId: string, projectId: string, muted: boolean): void {
  void update(machineId, { op: 'mute', projectId, muted }, InboxCopy.choiceNotSaved);
}

/** A line ticked or unticked in the Projects menu, on every computer that has the project. */
export function leaveOutInboxProjects(line: readonly InboxProject[], leftOut: boolean): void {
  for (const { machineId, projectId, leftOut: was } of line) {
    if (was === leftOut) continue;
    void update(machineId, { op: 'projects', leftOut: { [projectId]: leftOut } }, InboxCopy.choiceNotSaved);
  }
}

/** The user's own rating of a suggestion. Its row says it and moves at the tap, and goes back when it was not saved. */
export async function rateSuggestion(
  { machineId, projectId }: Pick<InboxProject, 'machineId' | 'projectId'>,
  item: InboxItem,
  rating: string,
): Promise<void> {
  const show = (now: string): void =>
    useInboxStore.setState(({ projects }) => ({
      projects: {
        ...projects,
        [machineId]: (projects[machineId] ?? []).map((project) =>
          project.projectId !== projectId
            ? project
            : {
                ...project,
                suggestions: project.suggestions.map((one) =>
                  one.id === item.id && one.sessionId === item.sessionId ? withRating(one, now) : one,
                ),
              },
        ),
      },
    }));
  show(rating);
  const params = { op: 'rate', projectId, sessionId: item.sessionId, item: item.id, priority: rating };
  if (!(await update(machineId, params, InboxCopy.ratingNotSaved))) show(item.rating);
}

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const { [key]: _, ...others } = record;
  return others;
}

export function leaves(key: string, gone: Gone): void {
  useInboxStore.setState((state) => ({
    gone: { ...state.gone, [key]: gone },
    notSent: without(state.notSent, key),
  }));
}

export function comesBack(key: string): void {
  if (useInboxStore.getState().gone[key] === undefined) return;
  useInboxStore.setState((state) => ({ gone: without(state.gone, key) }));
}

/** Its computer took it; `heldFor` is how long it waits there for an Undo. */
export function wasTaken(key: string, heldFor = 0): void {
  const gone = useInboxStore.getState().gone[key];
  if (gone === undefined) return;
  const taken = takenAt(gone, calls, Date.now(), heldFor);
  useInboxStore.setState((state) => ({ gone: { ...state.gone, [key]: taken } }));
  setTimeout(() => settle(key, taken), SETTLES_MS + heldFor + 100);
}

/** The time a list may be old is over: one that still has the item is read again and decides. */
function settle(key: string, gone: Gone): void {
  const { gone: now, projects } = useInboxStore.getState();
  if (now[key] !== gone) return;
  if (gone.final === true) {
    // A list that still has it does not bring it back, and its chat may have a card again.
    useInboxStore.setState((state) => ({ gone: { ...state.gone, [key]: { ...gone, sessionId: '' } } }));
  }
  if (rowsByKey(projects[gone.machineId] ?? []).has(key)) void refreshInbox(gone.machineId, true);
  else comesBack(key);
}

/**
 * A Live page's answers, or its reader's request for a change (`chat/native/cards/pageAnswers.ts`): on their way, taken,
 * or not sent. `final` for answers, which a page takes once. `line` says on the item what was not sent, unless the reader took it back.
 */
export function notePage(
  machineId: string,
  pageId: string,
  sent: 'onItsWay' | 'taken' | 'notSent',
  final: boolean,
  line: string | null = null,
): void {
  const key = pageKey(pageId);
  const { gone, projects } = useInboxStore.getState();
  if (sent === 'onItsWay') {
    // A later try of what is gone already.
    if (gone[key]?.taken === null) return;
    const sessionId = rowsByKey(projects[machineId] ?? []).get(key)?.sessionId ?? '';
    leaves(key, { machineId, sessionId, asked: null, taken: null, final, inChat: false });
    return;
  }
  if (sent === 'taken') {
    wasTaken(key);
  } else {
    comesBack(key);
    const about = (projects[machineId] ?? []).flatMap(itemsOf).filter((item) => item.page?.id === pageId);
    for (const item of about) comesBack(inboxItemKey(machineId, item));
    if (line !== null) {
      const failed = Object.fromEntries(about.map((item) => [inboxItemKey(machineId, item), { line }]));
      useInboxStore.setState((state) => ({ notSent: { ...state.notSent, ...failed } }));
    }
  }
  // The list learns of it from its chat, which gxserver looks at again only when it is asked to.
  void refreshInbox(machineId, true);
}

/** Says `line` on an item that stays in the list, or with null no longer. */
export function noteOnInboxItem(machineId: string, item: InboxItem, line: string | null): void {
  const key = inboxItemKey(machineId, item);
  useInboxStore.setState((state) => ({
    notSent: line === null ? without(state.notSent, key) : { ...state.notSent, [key]: { line } },
  }));
}

/** An item left its open chat right after the reader did something there, or is back in it (`chatAnswers.ts`). */
export function noteInChat(machineId: string, sessionId: string, id: string, open: boolean): void {
  const key = inboxItemKey(machineId, { sessionId, id });
  const { gone, projects } = useInboxStore.getState();
  if (open) {
    if (gone[key]?.inChat === true) comesBack(key);
    return;
  }
  const row = rowsByKey(projects[machineId] ?? []).get(key);
  if (row === undefined || gone[key] !== undefined) return;
  // A page's own sending says what becomes of it (`notePage`).
  if ('page' in row && row.page !== null && gone[pageKey(row.page.id)] !== undefined) return;
  const asked = { offer: row.offer, refused: 'refused' in row ? row.refused : '' };
  leaves(key, { machineId, sessionId, asked, taken: null, inChat: true });
  wasTaken(key);
}

/** Calls back whenever the joined list (`currentInbox`) may read differently. */
export function onInboxListChange(changed: () => void): () => void {
  const stops = [
    useInboxStore.subscribe(changed),
    useMachinesStore.subscribe((now, before) => {
      if (now.machines !== before.machines) changed();
    }),
    useInventoryStore.subscribe((now, before) => {
      if (now.inventoriesByMachineId !== before.inventoriesByMachineId) changed();
    }),
    useAttentionFeedStore.subscribe((now, before) => {
      if (now.feeds !== before.feeds) changed();
    }),
  ];
  return () => stops.forEach((stop) => stop());
}

/** The answers taken back while they waited out their Undo: their items are back already. */
const takenBack = new Set<string>();

const keyOf = (machineId: string, item: InboxItem | InboxSnoozed): string =>
  'unsnooze' in item ? snoozedKey(machineId, item) : inboxItemKey(machineId, item);

/** An answer only the owner's own devices may give goes to the request itself, once and without an Undo. */
async function sendOwnerAnswer(
  machineId: string,
  item: InboxItem | InboxSnoozed,
  answer: NonNullable<ReturnType<typeof ownerAnswer>>,
): Promise<Outcome> {
  const machine = enabledMachines(useMachinesStore.getState()).find((entry) => entry.id === machineId);
  const request = 'approval' in item ? item.approval : null;
  if (machine === undefined || request === null) return { ok: false, code: 'unreachable', message: InboxCopy.unreachable };
  try {
    await giveOwnerAnswer(machine, request, answer);
    return { ok: true, result: null };
  } catch (failure) {
    return { ok: false, code: '', message: failure instanceof Error ? failure.message : String(failure) };
  }
}

/** What an answer that did not go through is called on its item, and what goes back in its box. */
export type InboxWords = InboxWritten & { label: string };

/**
 * Sends an item's own command; `waitMs` is how long the computer holds it for an Undo (`takeBackInboxAnswer`). The item
 * leaves the list at once, and is back with a line that says so when it did not go through.
 */
export async function sendInboxAnswer(
  { machineId, projectId }: Pick<InboxProject, 'machineId' | 'projectId'>,
  item: InboxItem | InboxSnoozed,
  command: unknown,
  words: InboxWords,
  answerId: string,
  waitMs: number,
): Promise<boolean> {
  const key = keyOf(machineId, item);
  const { sessionId, offer } = item;
  // The line of an earlier try is this phone's own.
  const refused = 'refused' in item && useInboxStore.getState().notSent[key] === undefined ? item.refused : '';
  leaves(key, { machineId, sessionId, asked: { offer, refused }, taken: null, inChat: false });
  const own = ownerAnswer(command);
  if (own === null && !tellsNoAgent(command)) {
    const pressedMs = Date.now();
    const answer = { id: answerId, machineId, projectId, sessionId, item: item.id, offer, command, ...words };
    const given: KeptAnswer = { ...answer, pressedMs, untilMs: pressedMs + waitMs };
    putOnRecord(given);
    return seeThrough(given, key, false);
  }
  const answer =
    own === null
      ? await keepChanging(
          machineId,
          { op: 'answer', projectId, sessionId, item: item.id, offer, command: asSent(command), answerId, waitMs },
          () => !takenBack.has(answerId),
        )
      : await sendOwnerAnswer(machineId, item, own);
  if (takenBack.delete(answerId)) return true;
  if (answer.ok) {
    wasTaken(key, waitMs);
    // Its reply holds no list, as an Inbox change's does.
    if (own !== null) void refreshInbox(machineId, true);
    return true;
  }
  notThrough(machineId, key, words, answer);
  return false;
}

/** An answer that did not go through: its item is back with a line that says so. */
function notThrough(
  machineId: string,
  key: string,
  words: InboxWords,
  answer: { code: string; message: string } | 'unsure',
): void {
  const unsure = answer === 'unsure';
  const refusal = unsure || answer.code === 'unreachable' ? '' : answer.message;
  const why = unsure ? InboxCopy.maybeArrived : refusal || InboxCopy.notReached;
  if (refusal === ALREADY_ANSWERED) {
    // Someone was first: it is no longer open.
    wasTaken(key);
  } else {
    comesBack(key);
    const { reply: unsent, picks, comment } = words;
    useInboxStore.setState((state) => ({
      notSent: {
        ...state.notSent,
        [key]: { line: unsure ? why : InboxCopy.notSent(unsent || words.label, why), unsent, picks, comment },
      },
    }));
  }
  // The row may have changed under the tap: what it is now.
  void refreshInbox(machineId);
  showToast(why, { error: true, title: unsure ? InboxCopy.answerUnsure : InboxCopy.answerNotSent });
}

/** What became of an answer, as far as its computer knows; `older` for a Ghostex that says nothing of it. */
type Became =
  | { answer: 'sent'; message: unknown }
  | { answer: 'refused'; words: string }
  | { answer: 'undone' | 'unknown' | 'cut' | 'waiting' | 'unreachable' | 'older' };

async function whatBecame({ id, machineId, projectId, sessionId }: KeptAnswer): Promise<Became> {
  const params = { op: 'outcome', projectId, sessionId, answerId: id };
  const outcome = await ask(machineId, 'updateInbox', params).catch(
    (): Outcome => ({ ok: false, code: 'unreachable', message: '' }),
  );
  if (!outcome.ok) return { answer: outcome.message === UNKNOWN_REQUEST ? 'older' : 'unreachable' };
  const { answer, message, words } = obj(outcome.result) ?? {};
  if (answer === 'sent') return { answer, message: message ?? null };
  if (answer === 'refused') return { answer, words: typeof words === 'string' ? words : '' };
  return { answer: answer === 'undone' || answer === 'cut' || answer === 'waiting' ? answer : 'unknown' };
}

/**
 * Asks until the computer says what became of an answer, or it is no longer worth waiting for; null when it was taken
 * back here meanwhile.
 */
async function untilKnown(given: KeptAnswer): Promise<Became | null> {
  for (let tries = 0; ; ) {
    const became = await whatBecame(given);
    const now = keptAnswer(given.id);
    if (now === undefined || now.undone === true) return null;
    if (became.answer === 'waiting') continue;
    if (became.answer !== 'unreachable' || Date.now() > given.untilMs + triedFor(given)) return became;
    await new Promise((resolve) => setTimeout(resolve, Math.min(500 * 2 ** Math.min(tries, 4), 8000)));
    tries += 1;
  }
}

/** It is over with an answer that did not go through, or of which nobody can say it (`unsure`). */
function failed(given: KeptAnswer, key: string, why: { code: string; message: string } | 'unsure'): void {
  endAnswer(given.id, 'back');
  comesBack(key);
  notThrough(given.machineId, key, given, why);
}

/**
 * Brings an answer on record to its computer; true once that has it, or it was taken back. From then on it is followed
 * until the computer says what became of it (`follow`). `again` for one that may have got there before. Before every
 * further try the computer is asked first, as "not sent" for one that was sent makes the reader send it twice.
 */
async function seeThrough(given: KeptAnswer, key: string, again: boolean): Promise<boolean> {
  const { id, machineId, projectId, sessionId, item, offer, command, untilMs } = given;
  const wanted = (): boolean => keptAnswer(id)?.undone === undefined && keptAnswer(id) !== undefined;
  const until = untilMs + triedFor(given);
  /** The first try that may have got there: its computer can have the answer since then. */
  let triedMs = again ? untilMs : null;
  for (let tries = 0; ; tries += 1) {
    let cut = false;
    if (triedMs !== null) {
      const became = await untilKnown(given);
      if (became === null) return true;
      if (became.answer !== 'unknown' && became.answer !== 'cut' && became.answer !== 'older') {
        return came(given, key, became);
      }
      cut = became.answer === 'cut';
      const forgets = Math.min(until, Math.max(triedMs, untilMs) + OLDER_KNOWS_FOR_MS);
      // An older Ghostex would take one it has forgotten a second time.
      if (Date.now() > (became.answer === 'older' ? forgets : until)) {
        const known = became.answer === 'unknown' && Date.now() - given.pressedMs < KNOWN_FOR_MS;
        failed(given, key, known ? { code: 'unreachable', message: '' } : 'unsure');
        return false;
      }
    }
    const began = Date.now();
    const waitMs = Math.max(untilMs - began, 0);
    const params = { op: 'answer', projectId, sessionId, item, offer, command: asSent(command), answerId: id, waitMs };
    const answer = await change(machineId, params);
    if (!wanted()) return true;
    const had = !answer.ok && answer.message === ALREADY_ANSWERED && triedMs !== null;
    if (answer.ok || had) {
      wasTaken(key, Math.max(untilMs - Date.now(), 0));
      // Otherwise it was taken by an earlier try, or somebody else was first.
      void follow(given, key, answer.ok, cut);
      return true;
    }
    if (answer.code !== 'unreachable') {
      failed(given, key, cut ? 'unsure' : answer);
      return false;
    }
    triedMs ??= began;
    await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * 2 ** Math.min(tries, 3), 8000)));
    if (!wanted()) return true;
  }
}

/** Asks the computer what became of an answer it has, once its Undo is over. */
async function follow(given: KeptAnswer, key: string, taken: boolean, cut: boolean): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, Math.max(given.untilMs - Date.now(), 0)));
  if (keptAnswer(given.id) === undefined || keptAnswer(given.id)?.undone === true) return;
  const became = await untilKnown(given);
  if (became === null) return;
  const lost = became.answer === 'unknown' || became.answer === 'cut';
  // Started again meanwhile, so what waited there is lost: it is given again.
  if (lost && taken) void seeThrough(given, key, true);
  else if (became.answer === 'unknown' && !cut) {
    failed(given, key, { code: '', message: InboxCopy.answeredAlready });
  } else came(given, key, became);
}

/** Ends an answer as its computer said; true when it went out or was taken back. */
function came(given: KeptAnswer, key: string, became: Became): boolean {
  switch (became.answer) {
    case 'sent':
      wasTaken(key);
      endAnswer(given.id, { message: became.message });
      return true;
    // It has the answer, and says no more than that.
    case 'older':
      endAnswer(given.id, { message: null });
      return true;
    case 'undone':
      endAnswer(given.id, 'back');
      comesBack(key);
      return true;
    case 'refused':
      failed(given, key, { code: '', message: became.words });
      return false;
    default:
      failed(given, key, 'unsure');
      return false;
  }
}

/** Sees through what an earlier run of the app left. */
export async function resumeInboxAnswers(): Promise<void> {
  for (const left of await readRecord()) {
    const { id, machineId, projectId, sessionId, item, offer } = left;
    if (left.undone === true) {
      const until = Date.now() + UNDO_TOLD_FOR_MS;
      void keepChanging(machineId, { op: 'undo', projectId, sessionId, answerId: id }, () => true, { until }).then(
        (answer) => {
          endAnswer(id, 'known');
          // The reader thinks it was taken back.
          if (!answer.ok) undoFailed(answer);
        },
      );
      continue;
    }
    const key = inboxItemKey(machineId, { sessionId, id: item });
    leaves(key, { machineId, sessionId, asked: { offer, refused: '' }, taken: null, inChat: false });
    void seeThrough(left, key, true);
  }
}

export async function takeBackInboxAnswer(
  machineId: string,
  item: InboxItem | InboxSnoozed,
  answerId: string,
  { reply, picks, comment }: InboxWritten = {},
): Promise<void> {
  const key = keyOf(machineId, item);
  if (keptAnswer(answerId) === undefined) takenBack.add(answerId);
  else markUndone(answerId);
  comesBack(key);
  // Told past the longest wait there: until then the answer would still go out.
  const { sessionId } = item;
  const projectId = keptAnswer(answerId)?.projectId;
  const answer = await keepChanging(machineId, { op: 'undo', projectId, sessionId, answerId }, () => true, {
    until: Date.now() + UNDO_TOLD_FOR_MS,
  });
  endAnswer(answerId, 'known');
  if (answer.ok) {
    // Now that the list has its item again: words for one it lacks are let go. Unless it was answered again meanwhile.
    if ((reply !== undefined || picks !== undefined) && useInboxStore.getState().gone[key] === undefined)
      useInboxStore.setState((state) => ({
        notSent: { ...state.notSent, [key]: { line: '', unsent: reply, picks, comment } },
      }));
    return;
  }
  void refreshInbox(machineId);
  undoFailed(answer);
}

function undoFailed(answer: { code: string; message: string }): void {
  const title = answer.code === 'unreachable' ? InboxCopy.undoUnsure : InboxCopy.tooLate;
  showToast(answer.message || InboxCopy.unreachable, { error: true, title });
}

/** Makes one item open again that was seen, snoozed or dismissed: `answerId` while its answer still waits to be sent. */
export async function restoreInboxItem(
  { machineId, projectId }: Pick<InboxProject, 'machineId' | 'projectId'>,
  item: InboxItem,
  answerId: string | null,
): Promise<boolean> {
  const key = keyOf(machineId, item);
  if (answerId !== null && keptAnswer(answerId) === undefined) takenBack.add(answerId);
  else if (answerId !== null) markUndone(answerId);
  comesBack(key);
  if (item.page !== null) comesBack(pageKey(item.page.id));
  if (answerId !== null) {
    const undo = { op: 'undo', projectId, sessionId: item.sessionId, answerId };
    const undone = await keepChanging(machineId, undo, () => true);
    endAnswer(answerId, 'known');
    if (undone.ok) return true;
  }
  const { sessionId } = item;
  const answer = await keepChanging(machineId, { op: 'restore', projectId, sessionId, item: item.id }, () => true);
  if (answer.ok) return true;
  void refreshInbox(machineId);
  showToast(answer.message || InboxCopy.unreachable, { error: true, title: InboxCopy.notRestored });
  return false;
}

/** Runs an item's own command, called `label`; with `undoWords` the answer can be taken back for a moment. */
export async function answerInboxItem(
  project: InboxProject,
  item: InboxItem | InboxSnoozed,
  command: unknown,
  label: string,
  undoWords: string | null,
): Promise<void> {
  const { machineId } = project;
  const wait = undoWords === null || ownerAnswer(command) !== null ? 0 : undoMsOf(machineId, command);
  if (useInboxStore.getState().gone[keyOf(machineId, item)] !== undefined) return;
  const answerId = randomUuid();
  const toast =
    undoWords === null || wait === 0
      ? 0
      : showToast(undoWords, {
          durationMs: wait,
          action: {
            label: InboxCopy.undo,
            countsDown: true,
            onPress: () => {
              clearToast(toast);
              void takeBackInboxAnswer(machineId, item, answerId);
            },
          },
        });
  const sent = await sendInboxAnswer(project, item, command, { label }, answerId, wait);
  if (!sent) clearToast(toast);
}

/**
 * The threads' approvals that are held, by row, with the key of their card; null once the row had another card. Such an
 * approval stands under the coordinator: only the end of the row's id names the thread, and its answers name the card
 * alone. So the thread's own chat has to show the answered approval first, and the hold ends with the row, another card
 * or another approval, as a card's key can come again.
 */
let heldThreads: ReadonlyMap<string, string | null> = new Map();
const threadCard = ({ answers }: InboxItem): string => str(answers?.[0]?.command, 'key');
/** Claude Code's screen breaks a long command into rows. */
const unbroken = (command: string): string => command.replace(/\s+/gu, '');

// Subscribed before anything that draws the list, so it is drawn by these.
useInboxStore.subscribe(({ projects }) => {
  const held = new Map<string, string | null>();
  for (const { machineId, pings } of Object.values(projects).flat()) {
    for (const item of pings) {
      const [projectId = '', sessionId = ''] = item.id.split(':').slice(-2);
      const answered = answeredApproval(machineId, projectId, sessionId);
      if (answered === null || unbroken(answered.command) !== unbroken(item.allows?.code ?? '')) continue;
      const row = inboxItemKey(machineId, item);
      const before = heldThreads.get(row);
      if (answered.shown === 'another' || (before === undefined && answered.shown !== 'answered')) continue;
      held.set(row, before === undefined || before === threadCard(item) ? threadCard(item) : null);
    }
  }
  heldThreads = held;
});

/**
 * Whether the item is the approval its session last had answered from a widget or the Live Activity. Its answers tell,
 * not its id, which the same command asked again has too: the hook's name the call, the screen's the `detectedAt` of
 * their card. The next card can come with that same `detectedAt`, so then only while nothing else is asked.
 */
export function answeredOutside({ machineId, projectId }: InboxProject, item: InboxItem): boolean {
  if (heldThreads.get(inboxItemKey(machineId, item)) === threadCard(item)) return true;
  const answered = answeredApproval(machineId, projectId, item.sessionId);
  if (answered === null) return false;
  const { toolUseId, command, noticeDetectedAt, shown } = answered;
  const sent = (item.answers ?? []).map((answer) => obj(answer.command)?.answer);
  if (sent.some((to) => str(to, 'toolUseId') === toolUseId && str(to, 'promptSummary') === command)) return true;
  if (!sent.some((to) => str(to, 'noticeDetectedAt') === noticeDetectedAt)) return false;
  return shown === 'unknown' ? approvalWaitFor(machineId, item.sessionId) === null : shown !== 'another';
}

/**
 * Such approvals leave the list as what was answered in the app does (`gone.ts`): their computer took the answer, but an
 * agent's approval stands there until the allowed command is done. A new request has another card and shows at once.
 */
function answeredElsewhere(projects: InboxState['projects']): InboxState['gone'] {
  const gone: Record<string, Gone> = {};
  for (const project of Object.values(projects).flat()) {
    const { machineId } = project;
    for (const item of project.pings) {
      if (!answeredOutside(project, item)) continue;
      // A thread's stands under its coordinator, whose own waits still count.
      const own = answeredApproval(machineId, project.projectId, item.sessionId) !== null;
      const sessionId = own ? item.sessionId : '';
      gone[inboxItemKey(machineId, item)] = { machineId, sessionId, asked: null, taken: null, inChat: false };
    }
  }
  return gone;
}

/** Joins the list again: an approval was answered outside the chat, or another one came after it. */
export const redrawInbox = (): void => useInboxStore.setState({});

/** Every computer's Inbox as one list, in the Sessions list's project order. */
function joinedNow(
  { projects, gone, notSent }: InboxState,
  machines: ReturnType<typeof useMachinesStore.getState>['machines'],
  inventories: ReturnType<typeof useInventoryStore.getState>['inventoriesByMachineId'],
  feeds: ReturnType<typeof useAttentionFeedStore.getState>['feeds'],
): InboxList {
  const computers = computersOnce(machines, inventories);
  const same = sameProjectKeys(
    computers.flatMap(({ id }) => {
      const summary = inventories[id]?.summary;
      return summary == null ? [] : [{ machineId: id, projects: summary.projects }];
    }),
  );
  return joinedInbox(
    computers.map((machine) => {
      const summary = inventories[machine.id]?.summary;
      return {
        machineId: machine.id,
        name: machineDisplayLabel(machine),
        online: feeds[machine.id]?.status !== 'unreachable',
        projects: projects[machine.id],
        same,
        order:
          summary === null || summary === undefined
            ? undefined
            : [
                ...(summary.workspaceGroups?.projectOrder ?? []),
                ...summary.projects.map((project) => project.projectId),
              ],
      };
    }),
    { gone: { ...gone, ...answeredElsewhere(projects) }, notSent },
  );
}

/** The list as it is now, outside React. */
export function currentInbox(): InboxList {
  return joinedNow(
    useInboxStore.getState(),
    useMachinesStore.getState().machines,
    useInventoryStore.getState().inventoriesByMachineId,
    useAttentionFeedStore.getState().feeds,
  );
}

export function useInbox(): InboxList {
  const inbox = useInboxStore();
  const machines = useMachinesStore((state) => state.machines);
  const inventories = useInventoryStore((state) => state.inventoriesByMachineId);
  const feeds = useAttentionFeedStore((state) => state.feeds);
  return useMemo(() => joinedNow(inbox, machines, inventories, feeds), [inbox, machines, inventories, feeds]);
}
