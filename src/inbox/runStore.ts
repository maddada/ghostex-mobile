/**
 * Catch up through the Inbox of every project, kept beside the lists it runs over (`store.ts`): `screens/inbox/` draws
 * it, `run.ts` has its rules. An answer waits out its Undo on its computer, as in the list.
 */

import { create } from 'zustand';

import { randomUuid } from '../chat/rust/host-records';
import { showToast } from '../components/common/appToast';
import { InboxCopy } from '../copy';
import type { InboxItem } from './list';
import { onPageSent } from './pageSent';
import { InboxRun, sameStep, type InboxMark, type InboxStepId } from './run';
import { UNDO_MS, currentInbox, onInboxListChange, refreshInbox, sendInboxAnswer, takeBackInboxAnswer } from './store';

/** `run` is replaced on every change, never changed in place. */
export const useInboxRunStore = create<{ run: InboxRun | null }>()(() => ({ run: null }));

export const inboxRun = (): InboxRun | null => useInboxRunStore.getState().run;

type Sent = { machineId: string; item: InboxItem; answerId: string };
/** What the last Undo takes back on its computers, under the name the run has for it. */
let sent: { name: string; answers: Sent[] } | null = null;
let undoTimer: ReturnType<typeof setTimeout> | undefined;
let stopFollowing: (() => void) | null = null;
/** While answers leave the list one by one: an item still in it would read as one that did not go through. */
let sending = false;

function hold(run: InboxRun | null): void {
  useInboxRunStore.setState({ run });
  if (run === null) {
    stopFollowing?.();
    stopFollowing = null;
    clearTimeout(undoTimer);
    sent = null;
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

/** Catch up: the start, or the item itself when there is only one. False with nothing to go through. */
export function startInboxRun(): boolean {
  const list = currentInbox();
  if (list.shown.length === 0) {
    showToast(InboxCopy.caughtUp);
    return false;
  }
  hold(InboxRun.over(list));
  return true;
}

/** What a row's menu writes to the agent with, once its item is on screen. */
export type InboxWrite = 'reply' | 'askForChanges';
let write: { on: InboxStepId; with: InboxWrite } | null = null;

/** The box the item that just came on screen was opened for. */
export function takeInboxWrite(on: InboxStepId | null): InboxWrite | null {
  const wanted = write !== null && sameStep(write.on, on) ? write.with : null;
  write = null;
  return wanted;
}

/** A row tapped in the Inbox: its item, with the box to write in for `writing`, and Catch up goes on from it. */
export function openInInboxRun(id: InboxStepId, writing: InboxWrite | null = null): void {
  write = writing === null ? null : { on: id, with: writing };
  if (inboxRun() === null) hold(InboxRun.over(currentInbox()));
  change((run) => run.open(id));
}

export function stopInboxRun(): void {
  hold(null);
}

export function changeInboxRun(run: (run: InboxRun) => void): void {
  change(run);
}

/** The Undo of the last thing done stays for a moment. */
function holdUndo(): void {
  clearTimeout(undoTimer);
  const held = inboxRun()?.undoable ?? null;
  if (held === null) return;
  undoTimer = setTimeout(() => {
    if (inboxRun()?.undoable === held) change((run) => (run.undoable = null));
  }, UNDO_MS);
}

/** Later: the item stays in the Inbox and the run goes on. */
export function putOffInboxItem(on: InboxStepId): void {
  if (!sameStep(inboxRun()?.current ?? null, on)) return;
  change((run) => run.take('later', InboxCopy.later, null));
  sent = null;
  holdUndo();
}

export function skipInboxProject(project: string): void {
  change((run) => run.skip(project));
  sent = null;
  holdUndo();
}

/**
 * Marks what is on screen and sends what `commandOf` gives for each of its items. `on` is what the reader saw: a tap
 * that lands after something else came up does nothing.
 */
export function answerInInboxRun(
  on: InboxStepId,
  mark: InboxMark,
  label: string,
  commandOf: (item: InboxItem) => unknown,
  /** An answer that goes on in its chat, which opens now: there is no Undo to wait out. */
  atOnce = false,
): void {
  const run = inboxRun();
  if (run === null || !sameStep(run.current, on)) return;
  const taken = run.taken().flatMap((entry) => {
    const project = run.project(entry.project);
    const command = commandOf(entry.item);
    return project === undefined || typeof command !== 'object' || command === null
      ? []
      : [{ project, item: entry.item, command, answerId: randomUuid() }];
  });
  if (taken.length === 0) return;
  const name = randomUuid();
  const answers = taken.map(({ project, item, answerId }) => ({ machineId: project.machineId, item, answerId }));
  sent = atOnce ? null : { name, answers };
  change((next) => {
    next.take(mark, label, name);
    if (atOnce) next.undoable = null;
  });
  holdUndo();
  sending = true;
  for (const { project, item, command, answerId } of taken) {
    void sendInboxAnswer(project, item, command, answerId, atOnce ? 0 : UNDO_MS);
  }
  sending = false;
  follow();
}

/** Takes the last thing back, and brings the reader back to it. */
export function undoInInboxRun(): void {
  clearTimeout(undoTimer);
  const last = sent;
  sent = null;
  let name: string | null = null;
  change((run) => (name = run.undo()));
  if (last === null || last.name !== name) return;
  void Promise.all(
    last.answers.map(({ machineId, item, answerId }) => takeBackInboxAnswer(machineId, item, answerId)),
  ).then(() =>
    change((run) => {
      run.undoLanded();
      run.sync(currentInbox());
    }),
  );
}

onPageSent(({ machineId, pageId, state }) => {
  if (inboxRun() === null) return;
  if (state === 'onItsWay') change((run) => run.pageSent(pageId));
  else if (state === 'notSent') change((run) => run.pageNotSent(pageId));
  // The list learns of it from its chat, which gxserver looks at again only when it is asked to.
  if (state !== 'onItsWay') void refreshInbox(machineId, true);
});
