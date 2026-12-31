/**
 * Reply drafts: what was typed in a work item's Reply sheet and not sent, by chat and row, so it is
 * there again when the sheet opens after a tap away, a closed row, or a restart of the app. The
 * phone's half of the desktop's `KEPT_REPLIES` (apps/desktop/src/app/native_chat/reply_popover.rs).
 *
 * CDXC:Coordinators 2026-11-11 DECISION:
 * User, of the desktop's Reply boxes: "PLEASE keep in memory what i wrote there so we restore it when
 * i click away by mistake", then "not good enough fam. pls fix." (gxserver keeps them); and of the
 * phone: "make sure we make the work items work the same way as it does on desktop so answering
 * questions the ability to reply. saving draft for a reply. etc." Each draft is kept twice: on the
 * phone (AsyncStorage, so a restart or a computer that is offline or older loses nothing) and on the
 * session's gxserver (`/api/sessionReplyDrafts`, server/src/session_reply_drafts.rs, the desktop's
 * store), so a draft started on one device opens on the other. The phone's own words win over the
 * computer's when both have one. A draft goes when it is sent, or when its row was seen on the dock
 * or the Work panel and is on neither now (answered, dismissed or withdrawn), as on the desktop.
 *
 * A computer from before 11.4.0 answers the call with an error, which is ignored: the phone's copy
 * still works.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

import type { MachineConnectionTarget } from '../../../machines/credentials';
import { isCloudBoxMachineId } from '../../../cloudBoxes/types';
import { chatMachineLink } from '../../rust/machine-link';
import { sessionChatRpc } from '../../rust/transport';
import { noteAutoReloadEdit } from '../../../updates/autoApplyGuard';

/** The chat a draft belongs to. */
export type ReplyDraftScope = { machine: MachineConnectionTarget; projectId: string; sessionId: string };

const STORAGE_KEY = 'ghostex.workReplyDrafts.v1';
/** One save per pause in typing, not per keystroke (desktop `SAVE_AFTER`). */
const SAVE_AFTER_MS = 400;
const CALL_TIMEOUT_MS = 8_000;
/** The server's own limits (session_reply_drafts.rs): its longest text, and a stale draft's age. */
const MAX_TEXT_CHARS = 20_000;
const STALE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_DRAFTS = 400;

/**
 * `unsent` marks a suggestion's own words (`isOwnDraft`) that their computer has not got yet; with an empty `text`, that
 * they are gone, or an app start after a lost connection would bring them back from the computer.
 */
type Kept = { text: string; at: number; unsent?: true };

const useDrafts = create<{ drafts: Record<string, Kept> }>(() => ({ drafts: {} }));

/** `<machine>/<project>/<session>\n<row>`, the desktop's `kept_reply_key`. */
function scopePrefix(scope: ReplyDraftScope): string {
  return `${scope.machine.id}/${scope.projectId}/${scope.sessionId}\n`;
}

function draftKey(scope: ReplyDraftScope, row: string): string {
  return `${scopePrefix(scope)}${row}`;
}

/**
 * The one Reply draft a session keeps (desktop `SESSION_REPLY_ROW`): every Reply sheet in the
 * session, whatever question or selection it opens on, opens with it and writes to it, until a send
 * clears it.
 *
 * CDXC:Coordinators 2026-11-16 DECISION:
 * User: "if i write something in a floating reply bubble and i click away or w/e then we MUST keep
 * that content in that reply bubble". One draft per session, not per question: the last words,
 * pictures and dictation typed into Reply, kept through a tap away, a closed sheet, another
 * session, a restart or a crash; sending clears it. Supersedes the 2026-11-11 one draft per row.
 */
export const SESSION_REPLY_ROW = 'reply';

/**
 * What the draft rows of a suggestion's own words end in: the comment that goes with it into the queue, and why it is
 * dismissed. They stay with their suggestion and never become the session's one Reply draft (main repo,
 * packages/gx-protocol/src/suggestion_types.rs `is_own_draft`).
 */
const OWN_DRAFTS = [':comment', ':why'];

export const isOwnDraft = (row: string): boolean => OWN_DRAFTS.some((end) => row.endsWith(end));

/** The row the comment on the Inbox item `id` is kept under, in its chat and in the Inbox of every project. */
export const commentDraftRow = (id: string): string => `${id}:comment`;

/** The row a Reply belongs to: the session's one draft for any `reply` object that names something. */
export function replyDraftRow(reply: {
  item?: string;
  key?: string;
  tag?: string;
  form?: string | null;
}): string | null {
  return legacyReplyDraftRow(reply) === null ? null : SESSION_REPLY_ROW;
}

/**
 * The row a draft was kept under before one draft per session: a work item ask's
 * `work-ask:W7:Q12`, an item's own `work-item:W7`, else its key or the question's form and tag.
 */
function legacyReplyDraftRow(reply: {
  item?: string;
  key?: string;
  tag?: string;
  form?: string | null;
}): string | null {
  const tag = reply.tag ?? '';
  const item = reply.item ?? '';
  if (item.length > 0) return tag.length > 0 ? `work-ask:${item}:${tag}` : `work-item:${item}`;
  const key = reply.key ?? '';
  if (key.length > 0) return key;
  return tag.length > 0 ? `question:${reply.form ?? ''}:${tag}` : null;
}

// ---- the phone's copy ----------------------------------------------------------------------------

let restored: Promise<void> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

/** Whether a recently edited reply draft has not yet flushed to AsyncStorage. */
export function hasPendingReplyDraftSave(): boolean {
  return persistTimer !== null;
}

/** Reads the phone's copy once per run of the app. */
function restore(): Promise<void> {
  restored ??= AsyncStorage.getItem(STORAGE_KEY)
    .then((saved) => {
      if (saved === null) return;
      const parsed = JSON.parse(saved) as unknown;
      if (typeof parsed !== 'object' || parsed === null) return;
      const cutoff = Date.now() - STALE_MS;
      const loaded: Record<string, Kept> = {};
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        const kept = value as Partial<Kept> | null;
        if (typeof kept?.text === 'string' && typeof kept.at === 'number' && kept.at > cutoff)
          loaded[key] = kept as Kept;
      }
      // Anything typed before the read finished stays.
      useDrafts.setState((state) => ({ drafts: { ...loaded, ...state.drafts } }));
    })
    .catch(() => undefined);
  return restored;
}

function persistSoon(): void {
  if (persistTimer !== null) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    const entries = Object.entries(useDrafts.getState().drafts)
      .sort((left, right) => right[1].at - left[1].at)
      .slice(0, MAX_DRAFTS);
    void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries))).catch(() => undefined);
  }, SAVE_AFTER_MS);
}

// ---- the computer's copy -------------------------------------------------------------------------

/** Chats whose drafts were asked of gxserver this run. */
const listed = new Set<string>();
/**
 * Chats whose gxserver keeps a suggestion's own drafts apart (`ownDrafts`). An older one would hand them to every app
 * as the session's Reply, so it gets none and they stay on the phone.
 */
const keepsOwn = new Set<string>();
type Call = { params: Record<string, unknown>; onSaved?: () => void };
/** Calls waiting per chat, sent one at a time so a late save cannot bring back a sent draft. */
const queues = new Map<string, { calls: Call[]; sending: boolean }>();
/** Rows edited since their last save, per chat. */
const unsaved = new Map<string, Set<string>>();
const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** The drafts typed, dropped or saved here, with when: a list read before that says nothing about them. */
const changed = new Map<string, number>();

/** The computer's answer, null from one that refuses the call, or `away` when it did not get through. */
async function call(
  scope: ReplyDraftScope,
  params: Record<string, unknown>,
): Promise<Record<string, unknown> | null | 'away'> {
  const sent = { ...params, projectId: scope.projectId, sessionId: scope.sessionId };
  try {
    const answer = isCloudBoxMachineId(scope.machine.id)
      ? await sessionChatRpc(scope.machine, 'sessionReplyDrafts', sent, CALL_TIMEOUT_MS)
      : await chatMachineLink(scope.machine).rpc('sessionReplyDrafts', sent, CALL_TIMEOUT_MS);
    if (answer.error !== null) return answer.error.code === 'unreachable' ? 'away' : null;
    return typeof answer.result === 'object' && answer.result !== null
      ? (answer.result as Record<string, unknown>)
      : null;
  } catch {
    return 'away';
  }
}

function enqueue(scope: ReplyDraftScope, params: Record<string, unknown>, onSaved?: () => void): void {
  const prefix = scopePrefix(scope);
  const queue = queues.get(prefix) ?? { calls: [], sending: false };
  queues.set(prefix, queue);
  queue.calls.push({ params, onSaved });
  const pump = (): void => {
    if (queue.sending) return;
    const next = queue.calls.shift();
    if (next === undefined) return;
    queue.sending = true;
    void call(scope, next.params)
      .then((answer) => {
        if (answer !== null && answer !== 'away') next.onSaved?.();
      })
      .finally(() => {
        queue.sending = false;
        pump();
      });
  };
  pump();
}

/**
 * Reads the chat's drafts (the phone's copy, then the computer's) once per run, or again after the computer was away; a
 * draft the phone does not hold joins from the computer. Of a suggestion's own ones the phone keeps only what the
 * computer never got: its copy outlives the app, and the words may have been changed or sent on the computer since.
 */
export function loadReplyDrafts(scope: ReplyDraftScope): void {
  if (scope.projectId.length === 0 || scope.sessionId.length === 0) return;
  const prefix = scopePrefix(scope);
  void restore().then(async () => {
    if (listed.has(prefix)) return;
    listed.add(prefix);
    // The phone's own older drafts first, so an offline computer does not hold them back.
    adoptLegacyDrafts(scope);
    const asked = performance.now();
    const answer = await call(scope, { op: 'list' });
    if (answer === 'away') {
      listed.delete(prefix);
      return;
    }
    const remote = answer?.drafts;
    if (typeof remote !== 'object' || remote === null) return;
    const own = answer?.ownDrafts;
    const ownRows = typeof own === 'object' && own !== null ? (own as Record<string, unknown>) : null;
    const now = Date.now();
    useDrafts.setState((state) => {
      const drafts = { ...state.drafts };
      let joined = false;
      const touched = (key: string): boolean => (changed.get(key) ?? -1) >= asked;
      for (const [key, { unsent }] of Object.entries(drafts)) {
        const own = key.startsWith(prefix) && isOwnDraft(key);
        if (ownRows === null || !own || unsent === true || touched(key)) continue;
        delete drafts[key];
        joined = true;
      }
      for (const [row, text] of Object.entries({ ...remote, ...ownRows } as Record<string, unknown>)) {
        const key = `${prefix}${row}`;
        if (typeof text !== 'string' || text.trim().length === 0 || drafts[key] !== undefined || touched(key)) continue;
        drafts[key] = { text, at: now };
        joined = true;
      }
      return joined ? { drafts } : state;
    });
    persistSoon();
    adoptLegacyDrafts(scope);
    if (ownRows === null) return;
    keepsOwn.add(prefix);
    for (const [key, { unsent }] of Object.entries(useDrafts.getState().drafts)) {
      if (key.startsWith(prefix) && unsent === true) saveSoon(scope, key.slice(prefix.length));
    }
  });
}

/**
 * Drafts kept per row before one draft per session: the newest becomes the session's one when it
 * has none yet, and the old rows go, here and on the computer.
 */
function adoptLegacyDrafts(scope: ReplyDraftScope): void {
  const prefix = scopePrefix(scope);
  const shared = `${prefix}${SESSION_REPLY_ROW}`;
  const drafts = useDrafts.getState().drafts;
  const legacy = Object.entries(drafts)
    .filter(([key]) => key.startsWith(prefix) && key !== shared && !isOwnDraft(key))
    .sort((left, right) => right[1].at - left[1].at);
  if (legacy.length === 0) return;
  const newest = legacy[0];
  if (drafts[shared] === undefined && newest !== undefined && newest[1].text.trim().length > 0)
    keepReplyDraft(scope, SESSION_REPLY_ROW, newest[1].text);
  dropReplyDrafts(
    scope,
    legacy.map(([key]) => key.slice(prefix.length)),
  );
}

/** The draft kept for `row`, or '' (a hook: a row's Reply shows "Draft" while it holds one). */
export function useReplyDraft(scope: ReplyDraftScope | null, row: string | null): string {
  return useDrafts((state) => (scope === null || row === null ? '' : (state.drafts[draftKey(scope, row)]?.text ?? '')));
}

export function replyDraft(scope: ReplyDraftScope | null, row: string | null): string {
  if (scope === null || row === null) return '';
  return useDrafts.getState().drafts[draftKey(scope, row)]?.text ?? '';
}

/** The Reply sheet's words changed: kept now, saved on the computer after a pause. */
export function keepReplyDraft(scope: ReplyDraftScope, row: string, text: string): void {
  noteAutoReloadEdit();
  const key = draftKey(scope, row);
  const words = text.slice(0, MAX_TEXT_CHARS);
  useDrafts.setState((state) => {
    const drafts = { ...state.drafts };
    if (words.trim().length === 0) forget(drafts, key);
    else drafts[key] = { text: words, at: Date.now(), ...(isOwnDraft(row) ? { unsent: true } : {}) };
    return { drafts };
  });
  changed.set(key, performance.now());
  persistSoon();
  if (!isOwnDraft(row) || keepsOwn.has(scopePrefix(scope))) saveSoon(scope, row);
}

/** Takes the draft `key` out of `drafts`; a suggestion's own one stays as gone until its computer knows. */
function forget(drafts: Record<string, Kept>, key: string): void {
  if (isOwnDraft(key) && drafts[key] !== undefined) drafts[key] = { text: '', at: Date.now(), unsent: true };
  else delete drafts[key];
}

/** Saves `row` on the computer, as it stands after a pause. */
function saveSoon(scope: ReplyDraftScope, row: string): void {
  const prefix = scopePrefix(scope);
  const rows = unsaved.get(prefix) ?? new Set<string>();
  unsaved.set(prefix, rows);
  rows.add(row);
  const timer = saveTimers.get(prefix);
  if (timer !== undefined) clearTimeout(timer);
  saveTimers.set(
    prefix,
    setTimeout(() => {
      saveTimers.delete(prefix);
      for (const edited of rows) {
        const text = replyDraft(scope, edited);
        enqueue(scope, { op: 'set', row: edited, text }, () => noteSaved(draftKey(scope, edited), text));
      }
      rows.clear();
    }, SAVE_AFTER_MS),
  );
}

/** The computer has `text` of the draft `key` (none when empty), which may have been typed on since. */
function noteSaved(key: string, text: string): void {
  const kept = useDrafts.getState().drafts[key];
  if (kept?.unsent !== true || kept.text !== text) return;
  changed.set(key, performance.now());
  useDrafts.setState((state) => {
    const drafts = { ...state.drafts, [key]: { text, at: kept.at } };
    if (text.length === 0) delete drafts[key];
    return { drafts };
  });
  persistSoon();
}

/** Drops these rows' drafts, here and on the computer: sent, or their question is gone. */
export function dropReplyDrafts(scope: ReplyDraftScope, rows: readonly string[]): void {
  if (rows.length === 0) return;
  useDrafts.setState((state) => {
    const drafts = { ...state.drafts };
    for (const row of rows) forget(drafts, draftKey(scope, row));
    return { drafts };
  });
  for (const row of rows) changed.set(draftKey(scope, row), performance.now());
  persistSoon();
  for (const row of rows) unsaved.get(scopePrefix(scope))?.delete(row);
  enqueue(scope, { op: 'drop', rows: [...rows] }, () => rows.forEach((row) => noteSaved(draftKey(scope, row), '')));
}

/** Every `reply` object anywhere in `value` (the dock's rows, the Work panel's `actions`). */
function collectReplyRows(value: unknown, rows: Set<string>, depth = 0): void {
  if (depth > 12 || typeof value !== 'object' || value === null) return;
  if (Array.isArray(value)) {
    for (const child of value) collectReplyRows(child, rows, depth + 1);
    return;
  }
  for (const [field, child] of Object.entries(value as Record<string, unknown>)) {
    if (field === 'reply' && typeof child === 'object' && child !== null && !Array.isArray(child)) {
      const row = replyDraftRow(child as Parameters<typeof replyDraftRow>[0]);
      if (row !== null) rows.add(row);
    } else {
      collectReplyRows(child, rows, depth + 1);
    }
  }
}

/** Drafts whose row has been on the dock or the Work panel this run (desktop `KeptReply::seen`). */
const seen = new Set<string>();

/**
 * A new dock and Work panel: a work item draft whose row was seen there and is on neither now goes
 * (answered, dismissed or withdrawn), as on the desktop (`prune_kept_replies`). A snoozed ask stays
 * in the Work panel's Later group, so snoozing keeps its draft.
 */
export function pruneReplyDrafts(scope: ReplyDraftScope, dock: unknown, board: unknown): void {
  // Asks again once a computer that was away has something new.
  loadReplyDrafts(scope);
  const prefix = scopePrefix(scope);
  const keys = Object.keys(useDrafts.getState().drafts).filter((key) => key.startsWith(prefix));
  if (keys.length === 0) return;
  const open = new Set<string>();
  collectReplyRows(dock, open);
  collectReplyRows(board, open);
  const gone: string[] = [];
  for (const key of keys) {
    const row = key.slice(prefix.length);
    if (open.has(row)) seen.add(key);
    else if (seen.has(key) && row.startsWith('work-')) {
      seen.delete(key);
      gone.push(row);
    }
  }
  dropReplyDrafts(scope, gone);
}

// ---- which chat a Reply sheet belongs to ---------------------------------------------------------

/**
 * Each chat's scope by its `dispatch` (stable per chat): the dock registers it, and the Work panel's
 * sheet, drawn from the same chat, reads it to open a Reply that keeps its draft.
 */
const scopes = new WeakMap<object, ReplyDraftScope>();

export function registerReplyDraftScope(dispatch: object, scope: ReplyDraftScope): void {
  scopes.set(dispatch, scope);
}

export function replyDraftScopeOf(dispatch: object): ReplyDraftScope | null {
  return scopes.get(dispatch) ?? null;
}
