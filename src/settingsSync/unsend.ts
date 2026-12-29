/**
 * Unsend (`chatUnsend`, `chatUnsendSeconds`): how long a message waits before the agent gets it, shared with every
 * paired computer (packages/gx-core/src/settings_sync/settings_keys.rs). Until someone chooses it is what the computers
 * started with: off for a new user, on at 5 seconds for everyone who used Ghostex before, with an older computer too.
 * The user's words are in packages/settings-catalog/src/unsend.rs and packages/gx-chat-core/src/composer/unsend.rs,
 * whose `wait_from_settings` this mirrors. The computer asks once whether to keep it; the phone never does.
 */

import { editSyncedEntry } from './settingsSync';
import { useSyncedEntriesStore, type SyncedEntriesState } from './syncedEntries';

export const UNSEND_KEY = 'always/setting/chatUnsend';
export const UNSEND_SECONDS_KEY = 'always/setting/chatUnsendSeconds';
/** "on" or "off", from the computers: what Unsend is while nobody chose (server/src/settings_sync/unsend_start.rs). */
const UNSEND_STARTED_KEY = 'always/unsendStarted';
export const UNSEND_SECONDS_MIN = 1;
export const UNSEND_SECONDS_MAX = 60;
const UNSEND_SECONDS_DEFAULT = 5;

export function clampUnsendSeconds(seconds: number): number {
  return Math.min(UNSEND_SECONDS_MAX, Math.max(UNSEND_SECONDS_MIN, Math.round(seconds)));
}

export function unsendOn(state: SyncedEntriesState): boolean {
  const chosen = state.values[UNSEND_KEY];
  return typeof chosen === 'boolean' ? chosen : state.values[UNSEND_STARTED_KEY] !== 'off';
}

export function unsendSeconds(state: SyncedEntriesState): number {
  const seconds = state.values[UNSEND_SECONDS_KEY];
  return typeof seconds === 'number' && Number.isFinite(seconds)
    ? clampUnsendSeconds(seconds)
    : UNSEND_SECONDS_DEFAULT;
}

/** What a send from the chat box carries (`unsendMs`); 0 while Unsend is off. */
export function unsendMs(): number {
  const state = useSyncedEntriesStore.getState();
  return unsendOn(state) ? unsendSeconds(state) * 1000 : 0;
}

/**
 * How long an answer from the Inbox, Catch up or a Live page can be taken back: as long as Unsend, 5 seconds while that
 * is off. Mirrors `answer_wait_from_settings` in packages/gx-chat-core/src/composer/unsend.rs, which has the user's words.
 */
export function answerUndoMs(): number {
  return unsendMs() || UNSEND_SECONDS_DEFAULT * 1000;
}

export function setUnsendOn(on: boolean): void {
  void editSyncedEntry(UNSEND_KEY, on);
}

export function setUnsendSeconds(seconds: number): void {
  void editSyncedEntry(UNSEND_SECONDS_KEY, clampUnsendSeconds(seconds));
}
