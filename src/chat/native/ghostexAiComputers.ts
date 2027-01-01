/**
 * The computers a Ghostex AI chat's where pill switches between (`cards/WherePill.tsx`), and opening the one picked.
 *
 * CDXC:Chief 2026-12-28 DECISION:
 * User (Q3465), of one Ghostex AI row for all computers: "should show me the ghostex ai of other machines so i swithc in pill above chat box basically that's best way". The pill's sheet starts with the computers that have a Ghostex AI, an offline one greyed; a tap opens that one's, or starts it. Desktop: apps/desktop/src/app/native_chat/where_pill.rs.
 */

import { useMemo } from 'react';

import { chiefOpenCommand, chiefStatusCommand } from '../../commands/ghostexCli';
import { showToast } from '../../components/common/appToast';
import { runGhostexCli } from '../../components/sessions/cli';
import { chiefSessionIn, homeProjectIdIn, parseChiefDefaultAgent } from '../../contract/chief';
import {
  ghostexAiActivity,
  ghostexAiStatus,
  mostUrgent,
  type GhostexAiActivity,
  type GhostexAiStatus,
} from '../../contract/ghostexAiElsewhere';
import { GhostexAiCopy } from '../../copy/ghostexAi';
import { useInventoryStore } from '../../inventory/store';
import { mainHubMachineChoice } from './composer/draftProjectChoices';
import { machineTargetFor } from '../../screens/terminal-screen/session-lookups';
import { acknowledgeSessionAttention } from '../../terminal/attention';
import { openSessionTab } from './sessionShell';

export type GhostexAiComputer = { machineId: string; label: string; offline: boolean };

/**
 * The computers with a Ghostex AI, offline ones included; none while there is only one. One that has not answered since
 * the app started (`fromCache`) counts as offline, so it says nothing about itself that may be old.
 */
export function ghostexAiComputers(): GhostexAiComputer[] {
  const inventories = useInventoryStore.getState().inventoriesByMachineId;
  const computers = (mainHubMachineChoice()?.machines ?? [])
    .filter((machine) => homeProjectIdIn(inventories[machine.machineId]?.summary) !== null)
    .map(({ machineId, label, connected }) => ({
      machineId,
      label,
      offline: !connected || inventories[machineId]?.fromCache === true,
    }));
  return computers.length > 1 ? computers : [];
}

/** `ghostexAiComputers` while `shown`, kept up to date as computers answer or go away. */
export function useGhostexAiComputers(shown: boolean): GhostexAiComputer[] {
  const inventories = useInventoryStore((state) => (shown ? state.inventoriesByMachineId : null));
  return useMemo(() => (inventories === null ? [] : ghostexAiComputers()), [inventories]);
}

/** What that computer's Ghostex AI does, kept up to date. */
export function useGhostexAiActivity(machineId: string): GhostexAiActivity | null {
  return useInventoryStore((state) => ghostexAiActivity(state.inventoriesByMachineId[machineId]));
}

/** The computer other than `machineId` whose Ghostex AI has `status`, by name. */
export function elsewhereComputerName(machineId: string, status: GhostexAiStatus): string {
  const inventories = useInventoryStore.getState().inventoriesByMachineId;
  const computer = ghostexAiComputers().find(
    (other) => other.machineId !== machineId && ghostexAiStatus(inventories[other.machineId]) === status,
  );
  return computer?.label ?? GhostexAiCopy.anotherComputer;
}

/** The most urgent of what the Ghostex AIs on the computers other than `machineId` want; `null` without `machineId`. */
export function useElsewhereStatus(machineId: string | null): GhostexAiStatus | null {
  return useInventoryStore((state) =>
    machineId === null
      ? null
      : mostUrgent(
          ghostexAiComputers().map((computer) =>
            computer.machineId === machineId ? null : ghostexAiStatus(state.inventoriesByMachineId[computer.machineId]),
          ),
        ),
  );
}

/** Opens that computer's Ghostex AI chat of now, or starts it on the computer's default agent. */
export async function openGhostexAiOn({ machineId, label }: Pick<GhostexAiComputer, 'machineId' | 'label'>): Promise<void> {
  const target = machineTargetFor(machineId);
  if (target === null) {
    showToast(`${label} is not connected.`, { error: true });
    return;
  }
  try {
    const now = chiefSessionIn(useInventoryStore.getState().inventoriesByMachineId[machineId]?.summary);
    if (now !== null) {
      // Opening it clears its finished dot, as opening it from the list does.
      acknowledgeSessionAttention(machineId, now.sessionId);
      await openSessionTab(target, now.sessionId, now.projectId);
      return;
    }
    const agent = parseChiefDefaultAgent((await runGhostexCli(target, chiefStatusCommand())).json);
    if (agent === null) throw new Error('Open it once from the session list first.');
    const opened = (await runGhostexCli(target, chiefOpenCommand(agent))).json as {
      chief?: { sessionId?: unknown; projectId?: unknown };
    } | null;
    const { sessionId, projectId } = opened?.chief ?? {};
    if (typeof sessionId !== 'string' || typeof projectId !== 'string') throw new Error('It did not start.');
    await openSessionTab(target, sessionId, projectId);
  } catch (error) {
    showToast(error instanceof Error ? error.message : String(error), {
      title: `Couldn't open Ghostex AI on ${label}`,
      error: true,
    });
  }
}
