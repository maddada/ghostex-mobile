/**
 * The computers a Ghostex AI chat's where pill switches between (`cards/WherePill.tsx`), and opening the one picked.
 *
 * CDXC:Chief 2026-12-28 DECISION:
 * User (Q3465), of one Ghostex AI row for all computers: "should show me the ghostex ai of other machines so i swithc in pill above chat box basically that's best way". The pill's sheet starts with the connected computers that have a Ghostex AI; a tap opens that one's, or starts it. Desktop: apps/desktop/src/app/native_chat/where_pill.rs.
 */

import { chiefOpenCommand, chiefStatusCommand } from '../../commands/ghostexCli';
import { showToast } from '../../components/common/appToast';
import { runGhostexCli } from '../../components/sessions/cli';
import { chiefSessionIn, homeProjectIdIn, parseChiefDefaultAgent } from '../../contract/chief';
import { useInventoryStore } from '../../inventory/store';
import { mainHubMachineChoice } from './composer/draftProjectChoices';
import { machineTargetFor } from '../../screens/terminal-screen/session-lookups';
import { openSessionTab } from './sessionShell';

export type GhostexAiComputer = { machineId: string; label: string };

/** The connected computers with a Ghostex AI; none while there is only one. */
export function ghostexAiComputers(): GhostexAiComputer[] {
  const inventories = useInventoryStore.getState().inventoriesByMachineId;
  const computers = (mainHubMachineChoice()?.machines ?? [])
    .filter((machine) => machine.connected && homeProjectIdIn(inventories[machine.machineId]?.summary) !== null)
    .map(({ machineId, label }) => ({ machineId, label }));
  return computers.length > 1 ? computers : [];
}

/** Opens that computer's Ghostex AI chat of now, or starts it on the computer's default agent. */
export async function openGhostexAiOn({ machineId, label }: GhostexAiComputer): Promise<void> {
  const target = machineTargetFor(machineId);
  if (target === null) {
    showToast(`${label} is not connected.`, { error: true });
    return;
  }
  try {
    const now = chiefSessionIn(useInventoryStore.getState().inventoriesByMachineId[machineId]?.summary);
    if (now !== null) {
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
