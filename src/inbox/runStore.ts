/**
 * Catch up through the Inbox of every project, kept beside the lists it runs over (`store.ts`): `screens/inbox/` draws
 * it, `run.ts` has its rules. An answer waits out its Undo on its computer, as in the list.
 */

import { create } from 'zustand';

import type * as DeepLinksModule from '../app/deepLinks';
import { pageUndoTime, showUndo, undoPage } from '../chat/native/cards/pageAnswers';
import { randomUuid } from '../chat/rust/host-records';
import { clearToast, showToast } from '../components/common/appToast';
import type { UndoTime } from '../components/common/CountdownBar';
import { InboxCopy } from '../copy';
import { ownerAnswer } from './approvals';
import { inboxItemKey, itemsOf, type InboxItem } from './list';
import type { InboxWritten } from './onRecord';
import { changePageAnswer } from './pageActions';
import { onPageSent, setPageRun } from './pageSent';
import { InboxRun, sameStep, type InboxMark, type InboxRunEntry, type InboxRunKind, type InboxStepId } from './run';
import {
  currentInbox,
  inboxRestores,
  onInboxListChange,
  restoreInboxItem,
  sendInboxAnswer,
  takeBackInboxAnswer,
  undoMsOf,
} from './store';

/** `run` is replaced on every change, never changed in place. */
export const useInboxRunStore = create<{ run: InboxRun | null }>()(() => ({ run: null }));

export const inboxRun = (): InboxRun | null => useInboxRunStore.getState().run;

type Sent = { machineId: string; projectId: string; item: InboxItem; answerId: string; written: InboxWritten };
/** What an Undo takes back on its computers, under the name the run has for it; `until` is when it goes out. */
type Held = { name: string; answers: Sent[]; until: number; wait: number };
let held: Held[] = [];
let stopFollowing: (() => void) | null = null;
/** While answers leave the list one by one: an item still in it would read as one that did not go through. */
let sending = false;

function hold(run: InboxRun | null): void {
  useInboxRunStore.setState({ run });
  if (run === null) {
    stopFollowing?.();
    stopFollowing = null;
    held = [];
  } else {
    stopFollowing ??= onInboxListChange(follow);
  }
}

function follow(): void {
  if (!sending) change((run) => run.sync(currentInbox()));
}

function change(change: (run: InboxRun) => void): void {
  const run = inboxRun()?.copy();
  if (run === undefined) return;
  change(run);
  useInboxRunStore.setState({ run });
}

/**
 * Catch up: the start, or the item itself when there is only one. What is finished has one of its own, over all of it
 * or `within` one project, and opens its first item right away. False with nothing to go through.
 */
export function startInboxRun(kind: InboxRunKind = 'main', within: string | null = null): boolean {
  const list = currentInbox();
  const run = InboxRun.over(list, kind, within);
  if (run.entries.length === 0) {
    showToast(InboxCopy.caughtUp);
    return false;
  }
  hold(null);
  hold(run);
  return true;
}

/** What a row's menu writes to the agent with, once its item is on screen. */
export type InboxWrite = 'reply' | 'comment' | 'askForChanges';
/** The box the words of `written` go back in. */
const boxOf = ({ comment }: InboxWritten): InboxWrite => (comment === true ? 'comment' : 'reply');
let write: { on: InboxStepId; with: InboxWrite; words?: string } | null = null;

/** The box the item that just came on screen was opened for, and the words of a reply that was just taken back. */
export function takeInboxWrite(on: InboxStepId | null): { with: InboxWrite; words?: string } | null {
  const wanted = write !== null && sameStep(write.on, on) ? write : null;
  write = null;
  return wanted;
}

/**
 * A row tapped in the Inbox: its item, with the box to write in for `writing`, and Catch up goes on from it. False for
 * one Catch up does not go through (an answer that was not sent) or that just left the list.
 */
export function openInInboxRun(id: InboxStepId, writing: InboxWrite | null = null): boolean {
  const fromList = inboxRun() === null;
  if (fromList) {
    const list = currentInbox();
    const finished = list.shown.some(({ machineId, finished }) =>
      finished.some((item) => inboxItemKey(machineId, item) === id.item),
    );
    const run = InboxRun.over(list, finished ? 'finished' : 'main');
    if (!run.opens(id)) return false;
    hold(run);
  }
  change((run) => {
    run.fromList ||= fromList;
    run.open(id);
  });
  write = writing === null ? null : { on: id, with: writing };
  return true;
}

export function stopInboxRun(): void {
  hold(null);
  // A page sent last can still be taken back, in the app's own notice now.
  showUndo();
}

/** The notice that offers the last Undo away from Catch up. */
let offered: number | null = null;

/**
 * Catch up is no longer on screen: what was sent last can be taken back in a notice, for the time that is left.
 *
 * CDXC:Inbox 2026-12-29 DECISION:
 * User: Undo "is very important to me". A reply stands in its chat at once (`onRecord.ts`), so the reader often goes
 * there while it can still be taken back. Undo of a reply opens its item again, with the words in the box.
 * SEE-ALSO: apps/desktop/src/app/gx_store/inbox/undo_after.rs (the same on the computer).
 */
export function offerInboxUndo(masked: (text: string) => string): void {
  const undo = inboxRun()?.undoable ?? null;
  const last = held.find(({ name }) => name === undo?.sent);
  const durationMs = (last?.until ?? 0) - Date.now();
  if (undo === null || last === undefined || durationMs <= 0) return;
  hideInboxUndo();
  const toast = showToast(masked(undo.words), {
    durationMs,
    action: {
      label: InboxCopy.undo,
      countsDown: true,
      onPress: () => {
        clearToast(toast);
        undoAwayFromRun(last);
      },
    },
  });
  offered = toast;
}

/** Catch up is on screen again and says it itself. */
export function hideInboxUndo(): void {
  if (offered !== null) clearToast(offered);
  offered = null;
}

function undoAwayFromRun(last: Held): void {
  const [only] = last.answers;
  const reply = last.answers.length === 1 ? only?.written.reply : undefined;
  if (inboxRun()?.undoable?.sent === last.name) undoInInboxRun();
  else
    for (const { machineId, item, answerId, written } of last.answers)
      void takeBackInboxAnswer(machineId, item, answerId, written);
  if (only === undefined || reply === undefined) return;
  const on = { item: inboxItemKey(only.machineId, only.item) };
  if (!openInInboxRun(on, boxOf(only.written))) return;
  write = { on, with: boxOf(only.written), words: reply };
  const { navigateWhenReady, navigationRef } = require('../app/deepLinks') as typeof DeepLinksModule;
  // Back to the one under the chat: a second one on top leaves the words to that one.
  navigateWhenReady(() => navigationRef.navigate('InboxCatchUp', undefined, { pop: true }));
}

/** Catch up is over or was left: the last answer's Undo goes on in a notice. */
export function endInboxRunAtList(masked: (text: string) => string): void {
  offerInboxUndo(masked);
  stopInboxRun();
}

export function changeInboxRun(run: (run: InboxRun) => void): void {
  change(run);
}

/** Skip: the item stays in the Inbox and the run goes on. */
export function putOffInboxItem(on: InboxStepId): void {
  if (!sameStep(inboxRun()?.current ?? null, on)) return;
  change((run) => run.take('later', InboxCopy.skipped, null));
}

export function skipInboxProject(project: string): void {
  change((run) => run.skip(project));
}

/**
 * Marks what is on screen and sends what `commandOf` gives for each of its items. `on` is what the reader saw: a tap
 * that lands after something else came up does nothing. Whether anything was taken.
 */
export function answerInInboxRun(
  on: InboxStepId,
  mark: InboxMark,
  label: string,
  commandOf: (item: InboxItem) => unknown,
  /** An answer that goes on in its chat, which opens now: there is no Undo to wait out. */
  inChat = false,
): boolean {
  const run = inboxRun();
  if (run === null || !sameStep(run.current, on)) return false;
  return answerEach(run, run.taken(), commandOf, label, inChat, (next, name) => next.take(mark, label, name));
}

/** Clear all of the Catch up through what is finished: all of it is seen, behind one Undo. */
export function clearInboxRun(): void {
  const run = inboxRun();
  if (run === null) return;
  const label = InboxCopy.read;
  answerEach(run, run.clearable(), (item) => item.read, label, false, (next, name) => next.clear(label, name));
}

function answerEach(
  run: InboxRun,
  entries: readonly InboxRunEntry[],
  commandOf: (item: InboxItem) => unknown,
  label: string,
  inChat: boolean,
  take: (next: InboxRun, name: string) => void,
): boolean {
  const taken = entries.flatMap((entry) => {
    const project = run.project(entry.project);
    const command = commandOf(entry.item);
    return project === undefined || typeof command !== 'object' || command === null
      ? []
      : [{ project, item: entry.item, command, answerId: randomUuid() }];
  });
  if (taken.length === 0) return false;
  const atOnce = inChat || taken.some(({ command }) => ownerAnswer(command) !== null);
  const name = randomUuid();
  const wait = atOnce ? 0 : Math.min(...taken.map(({ project, command }) => undoMsOf(project.machineId, command)));
  const writtenOf = (command: object): InboxWritten => {
    const { text, picks, comment } = command as { text?: unknown; picks?: string[]; comment?: unknown };
    return {
      reply: typeof text === 'string' ? text : undefined,
      picks,
      ...(comment === true ? { comment } : {}),
    };
  };
  const answers = taken.map(({ project: { machineId, projectId }, item, command, answerId }) => ({
    machineId,
    projectId,
    item,
    answerId,
    written: writtenOf(command),
  }));
  if (wait > 0) held.push({ name, answers, until: Date.now() + wait, wait });
  change((next) => {
    take(next, name);
    if (wait === 0) next.undoOver(name, () => false);
  });
  if (wait > 0) {
    // It goes out now; what Restore brings back keeps its Undo after that.
    setTimeout(
      () =>
        change((next) => next.undoOver(name, (mark) => answers.every(({ machineId }) => comesBack(machineId, mark)))),
      wait,
    );
  }
  sending = true;
  for (const { project, item, command, answerId } of taken) {
    const words = { label, ...writtenOf(command) };
    void sendInboxAnswer(project, item, command, words, answerId, wait).then((went) => {
      if (!went) change((next) => next.undoFailed(name));
    });
  }
  sending = false;
  follow();
  return true;
}

/** The run after its computers brought items back. */
function broughtBack(): void {
  change((run) => {
    run.undoLanded();
    run.sync(currentInbox());
  });
}

/** The time the Undo of the last thing done has; null when it does not run out, as what Restore brings back. */
export function inboxRunUndoTime(run: InboxRun): UndoTime | null {
  const last = run.undoable;
  if (last === null) return null;
  const page = sentPageOf(last.sent);
  if (page !== null) return pageUndoTime(page.machineId, page.pageId);
  const own = held.find(({ name }) => name === last.sent);
  if (own === undefined || own.answers.every(({ machineId }) => comesBack(machineId, last.mark))) return null;
  return { untilMs: own.until, waitMs: own.wait };
}

/** Takes the last thing back, and brings the reader back to it. */
export function undoInInboxRun(): void {
  let name: string | null = null;
  change((run) => (name = run.undo()));
  const page = sentPageOf(name);
  if (page !== null) {
    undoPage(page.machineId, page.pageId, false);
    return;
  }
  const last = held.find((one) => one.name === name);
  if (last === undefined) return;
  held = held.filter((one) => one !== last);
  const waits = last.until > Date.now();
  const on = inboxRun()?.current ?? null;
  const written = last.answers.length === 1 ? last.answers[0]?.written : undefined;
  if (waits && on !== null && written?.reply !== undefined) write = { on, with: boxOf(written), words: written.reply };
  void Promise.all(
    last.answers.map(({ machineId, projectId, item, answerId, written }) =>
      waits
        ? takeBackInboxAnswer(machineId, item, answerId, written)
        : restoreInboxItem({ machineId, projectId }, item, null),
    ),
  ).then(broughtBack);
}

/** Whether the computer can make open again what was only seen, snoozed or dismissed. */
function comesBack(machineId: string, mark: InboxMark | null): boolean {
  const can = inboxRestores(machineId);
  if (mark === 'read') return can.seen;
  return (mark === 'snoozed' || mark === 'notNeeded') && can.closed;
}

/** Why a done item cannot be open again, or null where Restore makes it so. An approval has reached its agent, and so has an answer without a page to change it on. */
export function whyNotRestored(run: InboxRun, entry: InboxRunEntry): string | null {
  const machineId = run.project(entry.project)?.machineId ?? '';
  if (comesBack(machineId, entry.mark)) return null;
  // An answered page: its answer is taken back, to change it and send it again.
  if (entry.mark === 'answered' && entry.item.pageMenu !== null && inboxRestores(machineId).answers) return null;
  switch (entry.mark) {
    case 'approved':
      return InboxCopy.staysApproved;
    case 'answered':
      return InboxCopy.staysAnswered;
    default:
      return InboxCopy.staysClosed;
  }
}

/** Restore on a done item: it is open and counted again, on every device. */
export function restoreInInboxRun(key: string): void {
  const run = inboxRun();
  const entry = run?.entry(key);
  const project = entry === undefined ? undefined : run?.project(entry.project);
  if (run === null || entry === undefined || project === undefined) return;
  const { mark, item } = entry;
  if (mark === null || whyNotRestored(run, entry) !== null) return;
  let answerId: string | null = null;
  held = held.flatMap((one) => {
    const own = one.answers.find((sent) => inboxItemKey(sent.machineId, sent.item) === key);
    if (own === undefined) return [one];
    if (one.until > Date.now()) answerId = own.answerId;
    const answers = one.answers.filter((sent) => sent !== own);
    return answers.length === 0 ? [] : [{ ...one, answers }];
  });
  change((next) => next.restore(key));
  const back =
    mark === 'answered' && item.pageMenu !== null
      ? changePageAnswer(project.machineId, item.pageMenu.id, false, (put) => {
          if (put) change((next) => next.restoreFailed(key, mark));
        })
      : restoreInboxItem(project, item, answerId);
  void back.then((went) => {
    if (went) broughtBack();
    else change((next) => next.restoreFailed(key, mark));
  });
}

/** The run's name for a page it sent, while Undo can take it back. */
const PAGE = 'page';
const nameOfPage = (machineId: string, pageId: string): string => [PAGE, machineId, pageId].join('\n');
function sentPageOf(name: string | null): { machineId: string; pageId: string } | null {
  const [kind, machineId, pageId] = (name ?? '').split('\n');
  return kind === PAGE && machineId !== undefined && pageId !== undefined ? { machineId, pageId } : null;
}

/** The pages that were sent from Catch up since the app started, for an Undo that comes after it was closed. */
const sentHere = new Set<string>();

onPageSent(({ machineId, pageId, state }) => {
  if (inboxRun() === null) return;
  const name = nameOfPage(machineId, pageId);
  if (state === 'waits') {
    change((run) => run.pageSent(pageId, name));
    if (inboxRun()?.lastDone?.sent === name) sentHere.add(name);
  } else if (state === 'onItsWay') {
    change((run) => {
      run.undoOver(name, () => false);
      run.pageSent(pageId);
    });
  } else if (state === 'notSent') {
    change((run) => {
      run.undoFailed(name);
      run.pageNotSent(pageId);
    });
  } else if (state === 'unchanged') change((run) => run.pageUnchanged(pageId));
});

setPageRun({
  has: (machineId, pageId) => inboxRun()?.canUndo(nameOfPage(machineId, pageId)) ?? false,
  reopen: (machineId, pageId) => {
    if (!sentHere.delete(nameOfPage(machineId, pageId))) return false;
    const item = currentInbox()
      .shown.filter((project) => project.machineId === machineId)
      .flatMap(itemsOf)
      .find((one) => one.page?.id === pageId);
    if (item === undefined || !openInInboxRun({ item: inboxItemKey(machineId, item) })) return false;
    const { navigateWhenReady, navigationRef } = require('../app/deepLinks') as typeof DeepLinksModule;
    navigateWhenReady(() => navigationRef.navigate('InboxCatchUp'));
    return true;
  },
});
