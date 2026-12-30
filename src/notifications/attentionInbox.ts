/**
 * The attention list's inbox from the app's stores, in one place for every surface that shows it: the bell's list
 * (`AttentionList`, through `useAttentionInbox`) and the Android persistent notification
 * (`app/persistentNotification.ts`), so the two never sort or clear a session differently.
 *
 * CDXC:Notifications 2026-11-08 DECISION: User, on merging the iPhone bell (ghostex-mobile#29): "make android match
 * please, i dont want android and ios experience to diverge in terms of behavior". The bell is shared React Native
 * code; the Android notification, its one Android-only attention surface, reads the same inbox.
 */

import { useMemo } from 'react';

import { NotificationsCopy } from '../copy';
import { computersOnce, useComputersOnce } from '../machines/computersInUse';
import {
  enabledMachines,
  machineDisplayLabel,
  machineName,
  useMachinesStore,
  type MachineRecord,
} from '../machines/store';
import { useInventoryStore, type MachineInventory } from '../inventory/store';
import { useSettingsStore } from '../settings/store';
import type { ClosedSession } from '../sessions/sessionSearch';

import { buildAttentionList, machineFeed, type AttentionInbox, type MachineFeed } from './attentionRows';
import { useAttentionFeedStore, type MachineFeedState } from './feedStore';
import type { PermissionState } from './firstAsk';
import { PUSH_SERVICE } from './notificationCentre';

/** An update card above the bell's list: its computer's id, and what the old Ghostex there keeps from working. */
export type Notice = { key: string; text: string };

/**
 * The computers whose update card says that they can't notify this iPhone while Ghostex is closed, in their order:
 * the shown ones, each once, that answered as too old for it (`olderPushComputers`). None while notifications are off or iOS
 * does not let Ghostex notify, since an update would bring none then, and none on Android. The one rule for the bell's list and Settings › Notifications.
 */
export function computersToUpdateForPush(inputs: {
  machines: readonly MachineRecord[];
  older: readonly string[];
  notificationsOn: boolean;
  permission: PermissionState | null;
}): MachineRecord[] {
  if (PUSH_SERVICE !== 'apple' || !inputs.notificationsOn || inputs.permission !== 'granted') return [];
  return enabledMachines({ machines: [...inputs.machines] }).filter((machine) => inputs.older.includes(machine.id));
}

/** `computersToUpdateForPush` as the stores say it now. */
export function useComputersToUpdateForPush(): MachineRecord[] {
  const machines = useComputersOnce();
  const older = useAttentionFeedStore((state) => state.olderPushComputers);
  const permission = useAttentionFeedStore((state) => state.permission);
  const notificationsOn = useSettingsStore((state) => state.settings.notifications.enabled);
  return useMemo(
    () => computersToUpdateForPush({ machines, older, notificationsOn, permission }),
    [machines, older, notificationsOn, permission],
  );
}

/**
 * The update cards above the bell's list, at most one for each shown computer: one too old for the list itself says
 * that, whatever the notification switch and iOS say; else one of `toUpdate` (`computersToUpdateForPush`).
 */
export function updateNotices(
  machines: readonly MachineRecord[],
  legacyIds: readonly string[],
  toUpdate: readonly MachineRecord[],
): Notice[] {
  return enabledMachines({ machines: [...machines] }).flatMap((machine) => {
    if (legacyIds.includes(machine.id)) {
      return [{ key: machine.id, text: NotificationsCopy.tooOldDetail(machineName(machine)) }];
    }
    if (!toUpdate.some((computer) => computer.id === machine.id)) return [];
    return [{ key: machine.id, text: NotificationsCopy.olderPushDetail(machineName(machine)) }];
  });
}

export type AttentionInboxInputs = {
  feeds: Readonly<Record<string, MachineFeedState>>;
  closed: Readonly<Record<string, readonly ClosedSession[]>>;
  machines: readonly MachineRecord[];
  inventories: Readonly<Record<string, Pick<MachineInventory, 'summary' | 'lastError'> & { fromCache?: boolean }>>;
  settingsLoaded: boolean;
  removedKeys: readonly string[];
};

export type AttentionInboxState = {
  inbox: AttentionInbox;
  /** The enabled computers whose feed is still loading, too old, or cannot be reached now. */
  loadingIds: string[];
  legacyIds: string[];
  unreachableIds: string[];
};

/**
 * Every enabled computer's inbox, each computer once. Until the removed sessions are loaded no Done or Failed row shows, whether its
 * computer answers or not, so a removed one never flashes up there (`buildAttentionList`).
 */
export function attentionInboxOf(inputs: AttentionInboxInputs): AttentionInboxState {
  const enabled = computersOnce(inputs.machines, inputs.inventories);
  const shown: MachineFeed[] = [];
  const loadingIds: string[] = [];
  const legacyIds: string[] = [];
  const unreachableIds: string[] = [];
  for (const machine of enabled) {
    const feed = inputs.feeds[machine.id];
    if (feed === undefined || feed.status === 'loading') loadingIds.push(machine.id);
    else if (feed.status === 'legacy') legacyIds.push(machine.id);
    else if (feed.status === 'unreachable') unreachableIds.push(machine.id);
    shown.push(
      machineFeed(
        { id: machine.id, label: machineDisplayLabel(machine) },
        feed,
        inputs.inventories[machine.id],
        inputs.closed[machine.id] ?? [],
      ),
    );
  }
  const inbox = buildAttentionList(shown, inputs.settingsLoaded ? new Set(inputs.removedKeys) : null);
  return { inbox, loadingIds, legacyIds, unreachableIds };
}

/** The inbox as the stores hold it now (for code outside React). */
export function currentAttentionInbox(): AttentionInbox {
  const feedState = useAttentionFeedStore.getState();
  const settings = useSettingsStore.getState();
  return attentionInboxOf({
    feeds: feedState.feeds,
    closed: feedState.closed,
    machines: useMachinesStore.getState().machines,
    inventories: useInventoryStore.getState().inventoriesByMachineId,
    settingsLoaded: settings.hydrated,
    removedKeys: settings.settings.attentionRemovedSessions,
  }).inbox;
}
