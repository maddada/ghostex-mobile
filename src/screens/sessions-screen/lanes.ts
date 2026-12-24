/**
 * What the phone changes about Ghostex Flow's lanes from its list by lanes (contract/flowLanes.ts): which lane a chat
 * is in, and a lane's name. The computer whose lanes the list shows does it (`ghostex lanes`) and answers with its own
 * sentence and what undoes it, which the notice offers.
 *
 * CDXC:Islands 2026-12-24 DECISION:
 * User, of long press rows that put a chat back with its project, under another one or on a line of its own: "i dont like what you're doing when it comes to the long press". The approved replacement (Q77 A): in Flow the long press has one row, Move to lane, which opens the lanes with Its own lane and New lane under them; Undo shows after a move. Classic's long press has none (Q76), as a moved chat stays in its project's folder there.
 */

import {
  lanesAddCommand,
  lanesDeleteCommand,
  lanesLooseCommand,
  lanesNewCommand,
  lanesOwnCommand,
  lanesRenameCommand,
  lanesUndoCommand,
} from '../../commands/ghostexCli';
import { clearToast, showToast } from '../../components/common/appToast';
import { runGhostexCli } from '../../components/sessions/cli';
import { HOME_SPACE_ID } from '../../contract/flowLanes';
import type { ProjectHeaderItem } from '../../contract/grouping';
import type { MergedComputers } from '../../contract/mergedComputers';
import type { FlowLaneOfProject, GhostexMobileSummary, GhostexSession } from '../../contract/mobileSummary';
import { LaneCopy } from '../../copy';
import { useInventoryStore } from '../../inventory/store';
import type { MachineRecord } from '../../machines/store';
import type { MachineConnectionTarget } from '../../machines/credentials';
import { ACTIVE_SPACE_ID } from '../../spaces/activeProjects';
import { OTHER_SIDEBAR_SPACE_ID } from '../../spaces/otherSpace';

export type LaneChange =
  | { do: 'add'; lane: string; chat: string }
  | { do: 'own' | 'loose'; chat: string }
  /** `chat` goes into the new lane; `space` is where the lane is. */
  | { do: 'new'; name: string; chat?: string; space?: string }
  | { do: 'rename'; lane: string; name: string }
  | { do: 'delete'; lane: string };

function commandOf(change: LaneChange): string {
  switch (change.do) {
    case 'add':
      return lanesAddCommand(change.lane, change.chat);
    case 'own':
      return lanesOwnCommand(change.chat);
    case 'loose':
      return lanesLooseCommand(change.chat);
    case 'new':
      return lanesNewCommand(change.name, change);
    case 'rename':
      return lanesRenameCommand(change.lane, change.name);
    case 'delete':
      return lanesDeleteCommand(change.lane);
  }
}

/** Makes the change on `computer`. Throws with its reason. */
export async function changeLanes(
  computer: MachineConnectionTarget,
  change: LaneChange,
): Promise<{ says: string; undo: (() => Promise<void>) | null }> {
  const { json } = await runGhostexCli(computer, commandOf(change));
  const text = (key: string): string => (typeof json?.[key] === 'string' ? (json[key] as string) : '');
  const made = text('change');
  return {
    says: text('text') || 'Done',
    undo: made.length === 0 ? null : async () => void (await runGhostexCli(computer, lanesUndoCommand(made))),
  };
}

/** `changeLanes` with its answer shown, and Undo beside it. */
export async function runLaneChange(computer: MachineRecord, change: LaneChange): Promise<void> {
  const failed = (error: unknown): void =>
    void showToast(error instanceof Error ? error.message : String(error), { title: LaneCopy.failed, error: true });
  const reread = (): Promise<void> => useInventoryStore.getState().refreshMachine(computer);
  try {
    const { says, undo } = await changeLanes(computer, change);
    const takeBack = (): void => {
      clearToast(shown);
      void undo?.().then(reread, failed);
    };
    const action = undo === null ? undefined : { label: LaneCopy.undo, onPress: takeBack };
    const shown = showToast(says, { action, durationMs: 8000 });
    await reread();
  } catch (error) {
    failed(error);
  }
}

/** The row `session` has in the list by lanes. */
function rowOf(list: MergedComputers, session: GhostexSession): GhostexSession | undefined {
  return list.summary.sessions.find((row) => row.globalRef.length > 0 && row.globalRef === session.globalRef);
}

/** The lane `session` is in, or null: without one, or in a list that is not by lanes. */
export function laneOfSession(list: MergedComputers | null, session: GhostexSession): FlowLaneOfProject | null {
  if (list?.byLanes !== true) return null;
  const at = rowOf(list, session)?.projectId;
  return list.summary.projects.find((project) => project.projectId === at)?.flowLane ?? null;
}

/** Whether `session` can be moved between lanes: Ghostex AI, Autopilot and GBots have lists of their own. */
export function canMoveToLane(list: MergedComputers | null, session: GhostexSession): boolean {
  if (list?.byLanes !== true || session.isChief || session.kind === 'browser' || session.surface === 'browser') {
    return false;
  }
  const at = rowOf(list, session)?.projectId;
  const project = list.summary.projects.find(({ projectId }) => projectId === at);
  return project?.flowLane !== undefined || project?.flowLoose === true;
}

export type LaneChoices = {
  lanes: FlowLaneOfProject[];
  /** It is not alone on a line already. */
  own: boolean;
  /** A chat without a project that is in a lane can leave it. */
  loose: boolean;
};

/** Where `session` can go: the lanes in the list's order, without the one it is in, other chats' own and those `elsewhere`. */
export function laneChoices(list: MergedComputers, session: GhostexSession, summary: GhostexMobileSummary | null): LaneChoices {
  const here = laneOfSession(list, session);
  const project = summary?.projects.find(({ projectId }) => projectId === session.projectId);
  return {
    lanes: list.summary.projects.flatMap(({ flowLane }) =>
      flowLane === undefined ||
      flowLane.lane.id === here?.lane.id ||
      flowLane.lane.elsewhere === true ||
      isOneChat(flowLane)
        ? [] : [flowLane],
    ),
    own: here?.lane.own !== true,
    loose: here !== null && project?.isNoProject === true,
  };
}

/** A lane that is one plain chat, which the list draws as that chat's row. */
export function isOneChat({ lane, lead }: FlowLaneOfProject): boolean {
  return lane.own === true && lead !== null && !lead.isCoordinator;
}

/** The Space a new lane goes to from the shown tile: a real one, else none (Other). */
export function spaceOfNewLane(spaceId: string): string | undefined {
  return [HOME_SPACE_ID, OTHER_SIDEBAR_SPACE_ID, ACTIVE_SPACE_ID, ''].includes(spaceId) ? undefined : spaceId;
}

/**
 * Puts a chat just started from a lane's header into that lane. A lane without a project starts it in its coordinator's
 * project, or in none, which would list it in another one. `lanesOn` is the computer the list goes by, `summary` that of
 * the one the chat is on.
 */
export async function putInLaneOf(
  header: ProjectHeaderItem,
  lanesOn: MachineConnectionTarget | null,
  summary: GhostexMobileSummary | null,
  sessionId: string,
): Promise<void> {
  const lane = header.lane?.info;
  if (lane === undefined || lane.projects.length > 0 || lanesOn === null) return;
  // Every ref of a computer starts with its server's id.
  const server = summary?.sessions.find((session) => session.globalRef.length > 0)?.globalRef.split(':')[0];
  if (server === undefined) return;
  await changeLanes(lanesOn, { do: 'add', lane: lane.id, chat: `${server}:${header.projectId}:${sessionId}` });
}
