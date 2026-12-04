/**
 * The synced "Send with" setting (`chatEnterSends`, `always/setting/chatEnterSends` in
 * `packages/gx-core/src/settings_sync/settings_keys.rs`): true (default) means hardware keyboard
 * Return sends and Shift+Return adds a line; false means Cmd+Return (Ctrl+Return on Android) sends
 * and Return adds a line. The on-screen keyboard is unchanged.
 */

import { editSyncedEntry } from './settingsSync';
import { useSyncedEntriesStore } from './syncedEntries';

export const CHAT_ENTER_SENDS_SYNC_KEY = 'always/setting/chatEnterSends';

/** Whether hardware keyboard Return sends in the chat box (default true until explicitly set false). */
export function useChatEnterSends(): boolean {
  return useSyncedEntriesStore((state) => state.values[CHAT_ENTER_SENDS_SYNC_KEY] !== false);
}

/** Updates `chatEnterSends` locally and syncs it to paired computers on the next exchange. */
export function setChatEnterSends(enterSends: boolean): void {
  void editSyncedEntry(CHAT_ENTER_SENDS_SYNC_KEY, enterSends);
}
