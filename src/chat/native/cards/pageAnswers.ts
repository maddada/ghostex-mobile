/**
 * A Live page's answers (Send answers, Send to agent, Archive) and its "Ask for changes"
 * that the page sheet took from the page so the sheet closes on the tap: kept in the phone's storage
 * until gxserver took them, posted to the page's `/visual/<id>/answers` or `/request-changes` right
 * away, tried again while the computer is unreachable or busy, and again whenever the link to that
 * computer comes back or the app starts.
 *
 * CDXC:LivePages 2026-12-24 DECISION:
 * User: "When I ask for a change on a live page and then click Send, I wanted to optimistically update
 * and just close the live page instantly." The page hands the request over (`__ghostexHostChange`) and
 * the sheet closes on the tap. What the user wrote is never lost: gxserver keeps the words of a request
 * it refused in the page's own box, and an alert shows them with Copy when the page can't.
 *
 * CDXC:PendingActions 2026-12-07 DECISION:
 * User: "PLEASE AGAIN MAKE SURE WHEN I CLICK ON THE SEND BUTTON END OF A LIVE PAGE IT CLOSES THE LIVE
 * PAGE INSTANTLY!!". The page hands its answers over (`__ghostexHostSubmit`, pageSheetScript.ts) and the
 * sheet closes at once, instead of waiting for gxserver's reply, which a busy computer gave after more
 * than 15 seconds. Answers gxserver refuses for good say so in a toast. JavaScript only, so it ships
 * over the air.
 *
 * CDXC:PendingActions 2026-12-24 DECISION:
 * User, on answers that wait because their computer can't be reached: "Say so and offer Cancel. It keeps trying for
 * up to 24 hours, like your messages do." What still waits after a few seconds is a card in the chat it was sent from
 * and in the Inbox (`PageAnswersWaiting.tsx`). After 24 hours the phone sends nothing by itself any more: the card
 * stays with Send again and Cancel. Cancel gives the page back with what was typed. Supersedes the 2026-12-07 rule
 * that the phone shows no pending row, and the 30 days it went on trying at every app start.
 *
 * CDXC:PendingActions 2026-12-28 DECISION:
 * User: "If I have 5 seconds' undo, I should see a toast for 5 seconds so I can undo what I just did on a live page or on something like this. Undo is very important to me." Everything a page hands over waits here as long as Unsend is set to before its first try, under a toast with Undo, which opens the page again with everything on it. The sheet still closes on the tap. The page's computer keeps a copy and sends it a few seconds later when this app went away; it takes a page's answers and a request's id once, so nothing arrives twice.
 * SEE-ALSO: apps/desktop/src/app/pending_actions.rs (the desktop's queue),
 * server/src/visual_pages/theme.rs (`handOff` in the page API's submit), server/src/visual_pages/held.rs (the copy).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import { create } from 'zustand';

import { GhostexNative } from '../../../../modules/ghostex-native/src';
import { clearToast, showToast } from '../../../components/common/appToast';
import type { UndoTime } from '../../../components/common/CountdownBar';
import { showAlert } from '../../../components/common/dialog/alert';
import { InboxCopy, PageAnswersCopy } from '../../../copy';
import { pageInRun, pageSent, type PageSend } from '../../../inbox/pageSent';
import { notePage } from '../../../inbox/store';
import type { MachineConnectionTarget } from '../../../machines/credentials';
import { machineNameById } from '../../../machines/store';
import { answerUndoMs } from '../../../settingsSync/unsend';
import { openComputerForward, type ComputerAddress } from '../../../webPreview/machineLinks';
import { localPreviewUrl } from '../../../webPreview/urls';
import {
  onRustChatHostStarted,
  openRustChatHost,
  openRustChatHostsForMachine,
  type RustChatHost,
} from '../../rust/host';
import { randomUuid } from '../../rust/host-records';
import { keepUnsavedDraft, sendUnsavedDraft } from './pageDrafts';
import { reopenPage } from './pageReopen';

/** What the page had typed but not saved on its computer when it was sent, and the time of its last edit. */
export type PageTyped = { draft: Record<string, unknown>; editedAt: number | null };
/** The chat the page was open in. */
export type PageSentFrom = { projectId: string; sessionId: string };

type PendingAnswers = {
  machine: MachineConnectionTarget;
  page: ComputerAddress;
  pageId: string;
  /** What the page posts to `/answers` (`{"answers": …}`), or to `/request-changes`. */
  body: string;
  /** A request for a change rather than answers: the page's id for it and the user's words. */
  change?: { id: string; note: string };
  /** The page's title, for the toast when gxserver refuses them. */
  title: string;
  queuedAt: number;
  /** Given back to the page on Cancel. Like `from`, missing in what an app from before 2026-12-24 kept. */
  typed?: PageTyped;
  from?: PageSentFrom;
  /** Until when Undo takes it back, and the name of its computer's copy. Nothing is posted before. */
  waits?: { untilMs: number; holdId: string };
};

const STORAGE_PREFIX = 'ghostex.pageAnswers.pending.';
/** Apart from the answers, which an app from before change requests would post them as. */
const CHANGE_STORAGE_PREFIX = 'ghostex.pageChanges.pending.';
/** Android's storage takes about 2 MB in one entry; a request with larger pictures keeps its words. */
const MAX_STORED_CHARS = 1_500_000;
/** What nobody sent again or cancelled in this long is let go. */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** How long the phone keeps trying on its own, as long as a message to a computer that is offline is held. */
const TRY_FOR_MS = 24 * 60 * 60 * 1000;
/** What a computer takes within this long never shows the card. */
const SHOW_AFTER_MS = 10_000;
/** A link that died quietly leaves a request open for good; a large one gets longer. */
const POST_TIMEOUT_MS = 30_000;
const POST_CHARS_PER_MS = 50;
/** How much longer than the wait its computer keeps the copy, for a slow link. */
const COPY_GRACE_MS = 4_000;
/** What tells no agent anything (Archive) can be undone at least this long, also while Unsend is off. */
const QUIET_UNDO_MS = 5_000;
/** Undo is said again this often until the computer answers. */
const UNDO_TOLD_AGAIN_MS = 1_000;

const pending = new Map<string, PendingAnswers>();
/** Pages whose answers are being posted now, so a reconnect does not post them twice at once. */
const posting = new Set<string>();

const entryKey = ({ machine, pageId, change }: PendingAnswers): string =>
  `${machine.id}\u0000${pageId}${change ? `\u0000${change.id}` : ''}`;
const storageKey = ({ machine, pageId, change }: PendingAnswers): string =>
  `${change ? CHANGE_STORAGE_PREFIX : STORAGE_PREFIX}${encodeURIComponent(machine.id)}.${pageId}${change ? `.${change.id}` : ''}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const expired = ({ queuedAt }: PendingAnswers): boolean => Date.now() - queuedAt >= TRY_FOR_MS;

/** One card: what was sent from a page and still waits on the phone. */
export type WaitingPage = {
  id: string;
  machineId: string;
  title: string;
  kind: 'answers' | 'change' | 'archive';
  /** The phone stopped trying: Send again or Cancel. */
  stopped: boolean;
  from?: PageSentFrom;
};

export const useWaitingPages = create<{ pages: readonly WaitingPage[] }>(() => ({ pages: [] }));

let showTimer: ReturnType<typeof setTimeout> | undefined;

/** Puts what still waits on the cards, oldest first, and comes back when the next one is due. */
function showWaiting(): void {
  clearTimeout(showTimer);
  const now = Date.now();
  let next = Infinity;
  const pages: WaitingPage[] = [];
  for (const entry of [...pending.values()].sort((a, b) => a.queuedAt - b.queuedAt)) {
    const due = Math.max(entry.queuedAt, entry.waits?.untilMs ?? 0) + SHOW_AFTER_MS - now;
    if (due > 0) {
      next = Math.min(next, due);
      continue;
    }
    pages.push({
      id: entryKey(entry),
      machineId: entry.machine.id,
      title: entry.title,
      kind: entry.change ? 'change' : isSeenOnlyBody(entry.body) ? 'archive' : 'answers',
      stopped: expired(entry),
      ...(entry.from === undefined ? {} : { from: entry.from }),
    });
  }
  useWaitingPages.setState({ pages });
  // A clock set back would put the next look far away.
  if (next !== Infinity) showTimer = setTimeout(showWaiting, Math.min(next, SHOW_AFTER_MS));
}

/** Whether a Live page's posted body only marks it seen (`{"answers": {"seen": true}}`), matching `page_action_kind`. */
function isSeenOnlyBody(body: string): boolean {
  try {
    const parsed: unknown = JSON.parse(body);
    if (!isRecord(parsed) || !isRecord(parsed.answers)) return false;
    const answers = parsed.answers;
    if (answers.seen !== true) return false;
    for (const [key, value] of Object.entries(answers)) {
      if (key === 'seen') continue;
      if (value === null) continue;
      if (typeof value === 'string' && value.trim().length === 0) continue;
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function notifyPageSubmit(
  machineId: string,
  action:
    | { type: 'pageSubmitPending'; pageId: string; seenOnly: boolean; atMs: number }
    | { type: 'pageSubmitSettled'; pageId: string; seenOnly: boolean }
    | { type: 'pageSubmitFailed'; pageId: string; error: string }
    | { type: 'pageChangePending'; pageId: string; title: string; note: string; atMs: number }
    | { type: 'pageChangeSettled'; pageId: string }
    | { type: 'pageChangeFailed'; pageId: string; error: string },
): void {
  for (const host of openRustChatHostsForMachine(machineId)) {
    host.dispatch(action);
  }
}

/** The page's item leaves the Inbox, and Catch up goes on, on the tap; or both have it back. */
function noteInbox(
  machineId: string,
  pageId: string,
  state: Exclude<PageSend['state'], 'unchanged'>,
  change: boolean,
  line: string | null = null,
): void {
  pageSent({ machineId, pageId, state });
  notePage(machineId, pageId, state === 'waits' ? 'onItsWay' : state, !change, line);
}

/** Whether Undo can still take `entry` back. */
const undoable = ({ waits }: PendingAnswers): boolean => waits !== undefined && waits.untilMs > Date.now();

function notifyPending(entry: PendingAnswers): void {
  const { machine, pageId, change, waits } = entry;
  noteInbox(machine.id, pageId, undoable(entry) ? 'waits' : 'onItsWay', change !== undefined);
  // Only the chat whose Catch up it was sent from shows its Undo.
  const own = undoable(entry) ? catchUpOf(entry) : null;
  const action = pendingAction(entry);
  for (const host of openRustChatHostsForMachine(machine.id)) {
    host.dispatch(host === own ? { ...action, undoMs: (waits?.untilMs ?? 0) - Date.now() } : action);
  }
}

/** The chat `entry` was sent from, while Catch up is open in it: its own notice has the Undo, or its toast after that. */
function catchUpOf({ machine, from }: PendingAnswers): RustChatHost | null {
  if (from === undefined) return null;
  const host = openRustChatHost(machine.id, from.projectId, from.sessionId);
  const dock: unknown = host?.getState().document?.workDock;
  const run = isRecord(dock) ? dock.catchUp : null;
  return isRecord(run) && typeof run.phase === 'string' ? host : null;
}

/** What the open chats hear while `entry` is on its way. */
function pendingAction({ pageId, body, change, title, queuedAt }: PendingAnswers) {
  return change
    ? ({ type: 'pageChangePending', pageId, title, note: change.note, atMs: queuedAt } as const)
    : ({ type: 'pageSubmitPending', pageId, seenOnly: isSeenOnlyBody(body), atMs: queuedAt } as const);
}

/** Another request for the same page is still on its way: the page goes on showing that one. */
const anotherChangeWaits = ({ machine, pageId, change }: PendingAnswers): boolean =>
  change !== undefined &&
  [...pending.values()].some(
    (other) =>
      other.change !== undefined &&
      other.change.id !== change.id &&
      other.pageId === pageId &&
      other.machine.id === machine.id,
  );

/** `leftOpen`: gxserver says the page is open again, with the cards that wait for their Live page (visual_pages/cards.rs). */
function notifySettled(entry: PendingAnswers, leftOpen: boolean): void {
  if (anotherChangeWaits(entry)) return;
  if (!entry.change && leftOpen) {
    // Sent, and back in the Inbox with what is left on it.
    noteInbox(entry.machine.id, entry.pageId, 'notSent', false);
    notifyPageSubmit(entry.machine.id, { type: 'pageSubmitFailed', pageId: entry.pageId, error: '' });
    return;
  }
  const { machine, pageId, body, change } = entry;
  noteInbox(machine.id, pageId, 'taken', change !== undefined);
  if (change) notifyPageSubmit(machine.id, { type: 'pageChangeSettled', pageId });
  else notifyPageSubmit(machine.id, { type: 'pageSubmitSettled', pageId, seenOnly: isSeenOnlyBody(body) });
}

/** `line` says it on the page's item in the Inbox; null when the reader took it back or a card already says it. */
function notifyFailed(entry: PendingAnswers, line: string | null = null): void {
  if (anotherChangeWaits(entry)) return;
  const { machine, pageId, change } = entry;
  noteInbox(machine.id, pageId, 'notSent', change !== undefined, line);
  notifyPageSubmit(machine.id, { type: change ? 'pageChangeFailed' : 'pageSubmitFailed', pageId, error: '' });
}

/** Says that gxserver won't take `entry` as it is; `kept` when its words wait in the page's own box. */
function sayRefused({ title, change }: PendingAnswers, why: string, kept: boolean): void {
  const named = title ? `${title}. ${why}` : why;
  if (!change) {
    showToast(named, { error: true, title: 'Answers not sent' });
  } else if (kept) {
    showToast(`${named} What you wrote is kept on the page: open it and send it again.`, {
      error: true,
      title: 'Change request not sent',
    });
  } else {
    showAlert('Change request not sent', `${named}\n\nYou wrote:\n${change.note}`, [
      { text: 'Copy what I wrote', onPress: () => void Clipboard.setStringAsync(change.note) },
      { text: 'Close', style: 'cancel' },
    ]);
  }
}

onRustChatHostStarted((machineId, host) => {
  for (const entry of pending.values()) {
    if (entry.machine.id === machineId && !expired(entry)) host.dispatch(pendingAction(entry));
  }
});

function answersFromValue(value: unknown): PendingAnswers | null {
  if (!isRecord(value) || !isRecord(value.machine) || !isRecord(value.page)) return null;
  const { machine, page } = value;
  if (typeof machine.id !== 'string' || typeof machine.host !== 'string' || typeof machine.username !== 'string')
    return null;
  if (typeof machine.port !== 'number' || typeof page.remotePort !== 'number') return null;
  if ((page.scheme !== 'http' && page.scheme !== 'https') || typeof page.host !== 'string') return null;
  if (typeof page.path !== 'string' || typeof value.pageId !== 'string' || typeof value.body !== 'string') return null;
  if (typeof value.queuedAt !== 'number') return null;
  const { change, typed, from, waits } = value;
  if (change !== undefined && (!isRecord(change) || typeof change.id !== 'string' || typeof change.note !== 'string'))
    return null;
  return {
    machine: machine as MachineConnectionTarget,
    page: page as ComputerAddress,
    pageId: value.pageId,
    body: value.body,
    title: typeof value.title === 'string' ? value.title : '',
    queuedAt: value.queuedAt,
    ...(change === undefined ? {} : { change: { id: change.id as string, note: change.note as string } }),
    ...(isRecord(typed) && isRecord(typed.draft)
      ? { typed: { draft: typed.draft, editedAt: typeof typed.editedAt === 'number' ? typed.editedAt : null } }
      : {}),
    ...(isRecord(from) && typeof from.projectId === 'string' && typeof from.sessionId === 'string'
      ? { from: { projectId: from.projectId, sessionId: from.sessionId } }
      : {}),
    ...(isRecord(waits) && typeof waits.untilMs === 'number' && typeof waits.holdId === 'string'
      ? { waits: { untilMs: waits.untilMs, holdId: waits.holdId } }
      : {}),
  };
}

/** Each page's storage writes run one after another, so a removal never lands before its write. */
const storageQueue = new Map<string, Promise<void>>();

function queueStorage(key: string, write: () => Promise<void>): void {
  const next = (storageQueue.get(key) ?? Promise.resolve()).then(write).catch(() => undefined);
  storageQueue.set(key, next);
  void next.then(() => {
    if (storageQueue.get(key) === next) storageQueue.delete(key);
  });
}

function remove(entry: PendingAnswers): void {
  const id = entryKey(entry);
  if (pending.get(id) === entry) pending.delete(id);
  const key = storageKey(entry);
  queueStorage(key, () => AsyncStorage.removeItem(key));
  showWaiting();
}

function store(entry: PendingAnswers): void {
  const key = storageKey(entry);
  let raw = JSON.stringify(entry);
  if (raw.length > MAX_STORED_CHARS) {
    const { typed: _, ...sent } = entry;
    raw = JSON.stringify(sent);
    if (entry.change && raw.length > MAX_STORED_CHARS) {
      raw = JSON.stringify({ ...sent, body: withoutPictures(entry.body) });
    }
  }
  queueStorage(key, () => AsyncStorage.setItem(key, raw));
}

/** The pages waiting between two tries, and what starts the next one now. */
const wakers = new Map<string, () => void>();

function waitOrWake(id: string, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const go = (): void => {
      clearTimeout(timer);
      wakers.delete(id);
      resolve();
    };
    const timer = setTimeout(go, ms);
    wakers.set(id, go);
  });
}

/** Tries now: at once when the page is between two tries. */
function deliverNow(id: string): void {
  const wake = wakers.get(id);
  if (wake !== undefined) wake();
  else void deliver(id);
}

/** 1, 2, 4, 8, 16, 32 seconds between tries, then a minute. */
const retryDelay = (tries: number): number => Math.min(1000 * 2 ** Math.max(0, tries - 1), 60_000);

async function post(url: string, body: string): Promise<Response> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), POST_TIMEOUT_MS + body.length / POST_CHARS_PER_MS);
  try {
    return await fetch(url, { method: 'POST', body, signal: abort.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Posts one page's kept answers until gxserver took them (or already had them) or refused them for
 * good, the user cancelled them, or their 24 hours are over.
 */
async function deliver(id: string): Promise<void> {
  if (posting.has(id)) return;
  posting.add(id);
  try {
    for (let tries = 1; ; tries++) {
      const entry = pending.get(id);
      if (entry === undefined) return;
      if (expired(entry)) {
        notifyFailed(entry);
        showWaiting();
        return;
      }
      if (undoable(entry)) {
        // A link that comes back wakes it, which is no reason to send before the time is over.
        await waitOrWake(id, (entry.waits?.untilMs ?? 0) - Date.now());
        tries = 0;
        continue;
      }
      if (tries === 1) notifyPending(entry);
      let status: number | null = null;
      let error = '';
      let kept = false;
      let unchanged = false;
      let leftOpen = false;
      try {
        const { localPort } = await openComputerForward(entry.machine, entry.page);
        const route = entry.change ? 'request-changes' : 'answers';
        const url = localPreviewUrl(entry.page.scheme, localPort, `/visual/${entry.pageId}/${route}`);
        const response = await post(url, entry.body);
        status = response.status;
        const answer: unknown = await response.json().catch(() => null);
        if (isRecord(answer) && typeof answer.error === 'string') error = answer.error;
        kept = isRecord(answer) && answer.kept === true;
        unchanged = isRecord(answer) && answer.unchanged === true;
        leftOpen = response.ok && isRecord(answer) && answer.leftOpen === true;
      } catch {
        status = null;
      }
      // Taken or, for answers, taken before (409): settle optimistically so the row stays cleared. A
      // change request is refused with a 409: the page was answered or replaced, or its chat is closed.
      const taken = status !== null && ((status >= 200 && status < 300) || (status === 409 && !entry.change));
      if (pending.get(id) !== entry) {
        // Cancelled while this try was on its way, and the computer had taken it by then.
        if (taken && !pending.has(id)) {
          if (entry.change) forgetCancelledChange(entry.machine.id, entry.pageId);
          notifySettled(entry, leftOpen);
          showToast(PageAnswersCopy.alreadySent(machineNameById(entry.machine.id)), {
            title: PageAnswersCopy.alreadySentTitle,
            kind: 'info',
          });
        }
        // Newer answers for the same page came meanwhile: send those, from the first try.
        tries = 0;
        continue;
      }
      if (taken) {
        remove(entry);
        notifySettled(entry, leftOpen);
        if (unchanged) {
          // Its answer was taken back and sent again as it was: the agent was told nothing.
          pageSent({ machineId: entry.machine.id, pageId: entry.pageId, state: 'unchanged' });
          showToast(PageAnswersCopy.unchanged(entry.title.trim() || PageAnswersCopy.untitled), {
            title: PageAnswersCopy.unchangedTitle,
            kind: 'info',
          });
        }
        return;
      }
      if (status !== null && status < 500 && status !== 408 && status !== 429) {
        remove(entry);
        giveBack(entry, kept);
        const again = entry.change ? 'Ghostex did not take it.' : 'Open the page again to send them.';
        const why = status === 404 ? 'The page is no longer on its computer.' : error || again;
        notifyFailed(entry, entry.change ? InboxCopy.changeNotSent(why) : InboxCopy.pageNotSent(why));
        sayRefused(entry, why, kept);
        return;
      }
      await waitOrWake(id, retryDelay(tries));
    }
  } finally {
    posting.delete(id);
  }
}

/** The answers kept before this app run, read once and sent. */
const loaded: Promise<void> = (async () => {
  let keys: string[] = [];
  try {
    keys = (await AsyncStorage.getAllKeys()).filter(
      (key) => key.startsWith(STORAGE_PREFIX) || key.startsWith(CHANGE_STORAGE_PREFIX),
    );
  } catch {
    return;
  }
  for (const key of keys) {
    let entry: PendingAnswers | null = null;
    try {
      const raw = await AsyncStorage.getItem(key);
      entry = raw === null ? null : answersFromValue(JSON.parse(raw));
    } catch {
      entry = null;
    }
    if (entry === null || Date.now() - entry.queuedAt > MAX_AGE_MS) {
      queueStorage(key, () => AsyncStorage.removeItem(key));
      continue;
    }
    const id = entryKey(entry);
    if (!pending.has(id)) {
      pending.set(id, entry);
      showWaiting();
      void deliver(id);
    }
  }
})();

/**
 * Takes a page's answers from the sheet: kept at once (replacing earlier ones for the same page) and
 * posted afterwards. Returns before anything reaches the computer.
 */
export function queuePageAnswers(
  machine: MachineConnectionTarget,
  page: ComputerAddress,
  pageId: string,
  body: string,
  title: string,
  kept: { typed?: PageTyped; from?: PageSentFrom },
): void {
  queueWithUndo({ machine, page, pageId, body, title, queuedAt: Date.now(), ...kept });
}

/**
 * Lets the Inbox and the open chats show the page as being changed from the tap on, while the request still waits
 * for its files (`PageChangeBox.tsx`), or (`asked` false) take that back.
 */
export function notePageChange(machine: MachineConnectionTarget, pageId: string, title: string, asked: boolean): void {
  noteInbox(machine.id, pageId, asked ? 'onItsWay' : 'notSent', true);
  notifyPageSubmit(
    machine.id,
    asked
      ? { type: 'pageChangePending', pageId, title, note: '', atMs: Date.now() }
      : { type: 'pageChangeFailed', pageId, error: '' },
  );
}

/** Takes a page's request for a change from the sheet, the same way. */
export function queuePageChange(
  machine: MachineConnectionTarget,
  page: ComputerAddress,
  pageId: string,
  body: string,
  title: string,
  change: { id: string; note: string },
  kept: { typed?: PageTyped; from?: PageSentFrom },
): void {
  forgetCancelledChange(machine.id, pageId);
  queueWithUndo({ machine, page, pageId, body, title, queuedAt: Date.now(), change, ...kept });
}

/** The card's Send again: another 24 hours, from now. */
export function sendPageAnswersAgain(id: string): void {
  const entry = pending.get(id);
  if (entry !== undefined) queue({ ...entry, waits: undefined, queuedAt: Date.now() });
}

/** The card's Cancel: nothing is sent, and the page is back as it was before Send. */
export function cancelPageAnswers(id: string): void {
  const entry = pending.get(id);
  if (entry === undefined) return;
  remove(entry);
  wakers.get(id)?.();
  giveBack(entry, false);
  notifyFailed(entry);
  showToast(PageAnswersCopy.cancelled, { title: PageAnswersCopy.cancelledTitle, kind: 'info' });
}

function undoWaitOf(entry: PendingAnswers): number {
  const setting = answerUndoMs();
  const quiet = entry.change === undefined && isSeenOnlyBody(entry.body);
  return quiet ? Math.max(setting, QUIET_UNDO_MS) : setting;
}

function queueWithUndo(entry: PendingAnswers): void {
  const wait = undoWaitOf(entry);
  if (wait === 0) {
    queue(entry);
    return;
  }
  const waits = { untilMs: Date.now() + wait, holdId: randomUuid() };
  const waiting = { ...entry, waits };
  queue(waiting);
  if (pending.get(entryKey(waiting)) !== waiting) return;
  // A computer that can't keep a copy (an older Ghostex) leaves it to this app, which keeps it in its storage.
  void tellHold(waiting, {
    op: 'hold',
    holdId: waits.holdId,
    forMs: wait + COPY_GRACE_MS,
    route: entry.change ? 'request-changes' : 'answers',
    body: entry.body,
  });
  showUndo();
}

/** What the page's computer answers about its copy of `entry`; null when it did not. */
async function tellHold({ machine, page, pageId }: PendingAnswers, asked: Record<string, unknown>): Promise<unknown> {
  try {
    const { localPort } = await openComputerForward(machine, page);
    const response = await post(
      localPreviewUrl(page.scheme, localPort, `/visual/${pageId}/hold`),
      JSON.stringify(asked),
    );
    return (await response.json().catch(() => null)) ?? {};
  } catch {
    return null;
  }
}

/** The toast with Undo, and the entry it is for. */
let undoToast: { id: string; toast: number } | null = null;

/** Raises the toast with Undo for what was sent last and still waits, unless an open Catch up shows it itself. */
export function showUndo(): void {
  if (undoToast !== null) clearToast(undoToast.toast);
  undoToast = null;
  const last = [...pending.values()]
    .filter((entry) => undoable(entry) && !pageInRun(entry.machine.id, entry.pageId) && catchUpOf(entry) === null)
    .sort((a, b) => (a.waits?.untilMs ?? 0) - (b.waits?.untilMs ?? 0))
    .at(-1);
  if (last === undefined) return;
  const id = entryKey(last);
  const quiet = last.change === undefined && isSeenOnlyBody(last.body);
  const toast = showToast(last.title.trim() || PageAnswersCopy.untitled, {
    title: last.change ? PageAnswersCopy.askedForChanges : quiet ? PageAnswersCopy.archived : PageAnswersCopy.sent,
    durationMs: (last.waits?.untilMs ?? 0) - Date.now(),
    action: { label: InboxCopy.undo, countsDown: true, onPress: () => undoPageAnswers(id, true) },
  });
  undoToast = { id, toast };
}

const sayTooLate = (): void => {
  showToast(PageAnswersCopy.tooLate, { title: InboxCopy.tooLate, kind: 'warning' });
};

const waitingPage = (machineId: string, pageId: string): PendingAnswers | undefined =>
  [...pending.values()].find(
    (one) => one.machine.id === machineId && one.pageId.toLowerCase() === pageId.toLowerCase() && undoable(one),
  );

/** The time the Undo of what `pageId` sent has. */
export function pageUndoTime(machineId: string, pageId: string): UndoTime | null {
  const entry = waitingPage(machineId, pageId);
  return entry?.waits === undefined ? null : { untilMs: entry.waits.untilMs, waitMs: undoWaitOf(entry) };
}

/** Undo on what `pageId` sent, from Catch up's own notice; `reopen` once that Catch up is closed. */
export function undoPage(machineId: string, pageId: string, reopen: boolean): void {
  const entry = waitingPage(machineId, pageId);
  if (entry === undefined) sayTooLate();
  else undoPageAnswers(entryKey(entry), reopen);
}

/** Nothing goes out, and the page is as it was before Send: open again when `reopen`. */
function undoPageAnswers(id: string, reopen: boolean): void {
  const entry = pending.get(id);
  if (entry === undefined || !undoable(entry)) {
    sayTooLate();
    return;
  }
  remove(entry);
  wakers.get(id)?.();
  giveBack(entry, false);
  if (entry.change) undoneChanges.add(cancelledChangeKey(entry.machine.id, entry.pageId));
  notifyFailed(entry);
  void dropCopy(entry);
  if (reopen) reopenPage({ machineId: entry.machine.id, page: entry.page, pageId: entry.pageId, from: entry.from });
  showUndo();
}

/** Tells the computer to drop its copy until it answers or the copy's time is over. */
async function dropCopy(entry: PendingAnswers): Promise<void> {
  const { waits } = entry;
  if (waits === undefined) return;
  while (Date.now() < waits.untilMs + COPY_GRACE_MS) {
    const answer = await tellHold(entry, { op: 'cancel', holdId: waits.holdId });
    if (isRecord(answer)) {
      if (answer.sent !== true) return;
      if (entry.change) forgetCancelledChange(entry.machine.id, entry.pageId);
      notifySettled(entry, answer.leftOpen === true);
      sayTooLate();
      return;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, UNDO_TOLD_AGAIN_MS));
  }
}

/** The page opens again with what was typed on it and asked for; `kept` when gxserver has the request's words. */
function giveBack({ machine, page, pageId, typed, change }: PendingAnswers, kept: boolean): void {
  if (typed !== undefined) {
    keepUnsavedDraft(machine, page, pageId, typed.draft, typed.editedAt);
    void sendUnsavedDraft(machine.id, pageId);
  }
  if (change !== undefined && !kept) keepCancelledChange(machine.id, pageId, change.note);
}

/** The words of a cancelled change request, for the page's box when it opens again (`PageChangeBox.tsx`). */
const CANCELLED_CHANGE_PREFIX = 'ghostex.pageChanges.cancelled.';
const cancelledChangeKey = (machineId: string, pageId: string): string =>
  `${CANCELLED_CHANGE_PREFIX}${encodeURIComponent(machineId)}.${pageId}`;

function keepCancelledChange(machineId: string, pageId: string, note: string): void {
  const key = cancelledChangeKey(machineId, pageId);
  queueStorage(key, () => AsyncStorage.setItem(key, note));
}

/** The ones of these that Undo took back: their box says nothing went wrong. */
const undoneChanges = new Set<string>();

export const changeWasUndone = (machineId: string, pageId: string): boolean =>
  undoneChanges.has(cancelledChangeKey(machineId, pageId));

export function forgetCancelledChange(machineId: string, pageId: string): void {
  const key = cancelledChangeKey(machineId, pageId);
  undoneChanges.delete(key);
  queueStorage(key, () => AsyncStorage.removeItem(key));
}

export async function cancelledChange(machineId: string, pageId: string): Promise<string | null> {
  const key = cancelledChangeKey(machineId, pageId);
  await storageQueue.get(key);
  return AsyncStorage.getItem(key).catch(() => null);
}

function queue(entry: PendingAnswers): void {
  const id = entryKey(entry);
  // Deduplicate rapid double-taps while the exact same page submission is already posting.
  if (posting.has(id) && pending.get(id)?.body === entry.body) {
    wakers.get(id)?.();
    return;
  }
  pending.set(id, entry);
  notifyPending(entry);
  store(entry);
  showWaiting();
  void loaded.then(() => deliverNow(id));
}

/** A change request's body without the pictures it brings; gxserver refuses it then and keeps the words on the page. */
function withoutPictures(body: string): string {
  const parsed: unknown = JSON.parse(body);
  return JSON.stringify(isRecord(parsed) ? { ...parsed, images: undefined } : parsed);
}

GhostexNative.addListener('onConnectionState', (event) => {
  if (event.state !== 'connected') return;
  void loaded.then(() => {
    for (const entry of [...pending.values()]) {
      if (entry.machine.id === event.machineId) deliverNow(entryKey(entry));
    }
  });
});
