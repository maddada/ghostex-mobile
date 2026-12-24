/**
 * Move to project on the phone: a chat moves into another of its computer's projects from its long-press menu
 * (gxserver `moveSessionToProject`, server/src/no_project/move_chat.rs), then opens where it went. Where it only
 * stands in the list is ./chat-place.ts.
 *
 * CDXC:Projects 2026-11-27 DECISION:
 * User (Q5262 B, Q5263 A, Q5284 A): the phone lists, starts and moves chats without a project like the desktop. The
 * chat moves at once with no confirm and stays the same chat under a new ref (2026-12-23: also for an agent that can't
 * resume its conversation in another folder, which starts there and is given the conversation; it used to start a second
 * chat). Its files stay where they are. The phone's project sheet stands in for the desktop's project submenu, listing only that
 * computer's own projects, since the chat moves on its own computer.
 * SEE-ALSO: apps/desktop/src/app/native_sidebar/move_to_project.rs, packages/gx-core/src/sidebar_menu/menus.rs
 * (`project_moves`, the same targets).
 */

import { homeProjectIdIn, noProjectIdIn } from '../../contract/chief';
import { isAutopilotProject } from '../../contract/gbotsFilter';
import type { UnifiedProjectChoice } from '../../contract/unified/choices';
import { sessionChatRpc } from '../../chat/rust/transport';
import { useInventoryStore } from '../../inventory/store';
import type { MachineConnectionTarget } from '../../machines/credentials';
import { projectChoicesNow } from './new-session-place';

/** Stopping the agent and carrying a long chat take a while. */
const MOVE_TIMEOUT_MS = 180_000;

/** The projects a chat of `projectId` on `machineId` can move to: that computer's others, without No project or home. */
export function moveToProjectChoicesNow(machineId: string, projectId: string): UnifiedProjectChoice[] {
  const summary = useInventoryStore.getState().inventoriesByMachineId[machineId]?.summary ?? null;
  if (summary === null) return [];
  const left = new Set<string>(
    [noProjectIdIn(summary), homeProjectIdIn(summary), projectId].filter((id): id is string => id !== null),
  );
  for (const project of summary.projects) {
    if (isAutopilotProject(project) || project.worktreeParentProjectId.length > 0) left.add(project.projectId);
  }
  return projectChoicesNow(machineId).flatMap((choice) => {
    const here = choice.machines.find((machine) => machine.machineId === machineId);
    if (here === undefined || left.has(here.projectId)) return [];
    return [{ ...choice, machines: [here], selected: 0 }];
  });
}

/** Its agent is working, which moving stops: the user is asked first. */
export class ChatIsWorking extends Error {}

/**
 * Moves the chat and answers where it is now (its project and session ids). Throws with gxserver's reason, and
 * {@link ChatIsWorking} for a chat of a project whose agent works, unless `stopWorking`. A chat in No project is not
 * asked about, as on the desktop.
 */
export async function moveChatToProject(
  machine: MachineConnectionTarget,
  from: { projectId: string; sessionId: string },
  targetProjectId: string,
  stopWorking: boolean,
): Promise<{ projectId: string; sessionId: string }> {
  const summary = useInventoryStore.getState().inventoriesByMachineId[machine.id]?.summary ?? null;
  const asks = noProjectIdIn(summary) !== from.projectId;
  const answer = await sessionChatRpc(
    machine,
    'moveSessionToProject',
    { ...from, targetProjectId, ...(asks ? { stopWorking } : {}) },
    MOVE_TIMEOUT_MS,
  );
  if (answer.error?.code === 'agentWorking') throw new ChatIsWorking(answer.error.message);
  if (answer.error !== null) throw new Error(answer.error.message);
  const session = (answer.result as { session?: { projectId?: string; sessionId?: string } } | null)?.session;
  return { projectId: session?.projectId || targetProjectId, sessionId: session?.sessionId || from.sessionId };
}
