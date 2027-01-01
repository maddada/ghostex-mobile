/** The titles on the cards of Live pages, for a page's sheet until the page says its own. */

import { isBroadcastModeOn } from '../settingsSync/broadcastMode';
import { useSyncedEntriesStore } from '../settingsSync/syncedEntries';

const titles = new Map<string, string>();
const keyOf = (machineId: string, pageId: string): string => `${machineId}\u0000${pageId}`;

export function keepPageCardTitle(machineId: string, pageId: string, title: string): void {
  titles.set(keyOf(machineId, pageId), title);
}

export function pageCardTitle(machineId: string, pageId: string): string {
  return titles.get(keyOf(machineId, pageId)) ?? '';
}

// A card's title is another one with Broadcast mode on.
let broadcast = isBroadcastModeOn();
useSyncedEntriesStore.subscribe(() => {
  if (broadcast === isBroadcastModeOn()) return;
  broadcast = !broadcast;
  titles.clear();
});
