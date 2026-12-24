/**
 * Where else a chat can stand in the list, from its long-press menu: back with its project, or on a line of its own.
 * Only its place changes, on the computer whose list the phone shows, and a notice offers to undo it.
 *
 * CDXC:Sidebar 2026-12-24 SEE-ALSO: packages/gx-core/src/sidebar_drag/session_place.rs (`session_place_menu`, the same
 * two choices, and the user's decision) and apps/desktop/src/app/gx_store/chat_places.rs (their words and icons). The
 * phone has no drag, so putting a chat with another project stays on the computer.
 */

import { lanesFollowProjectCommand, lanesOwnCommand, lanesUndoCommand } from '../../commands/ghostexCli';
import { runGhostexCli } from '../../components/sessions/cli';
import { listedPlaces } from '../../contract/chatPlaces';
import type { MergedComputers } from '../../contract/mergedComputers';
import type { GhostexMobileSummary, GhostexSession } from '../../contract/mobileSummary';
import type { MachineConnectionTarget } from '../../machines/credentials';

export type ChatPlaceMenu = {
  /** The project (or No project) it goes back to; absent while it stands there. */
  backTo?: string;
  canHaveOwnLine: boolean;
};

/** The choices for `session` in the list `summary` draws (`withChatPlaces` has run on it). */
export function chatPlaceMenu(
  summary: GhostexMobileSummary | null,
  merged: MergedComputers | null,
  session: GhostexSession,
): ChatPlaceMenu | null {
  const places = summary?.chatPlaces;
  if (summary == null || places === undefined || summary.sidebarView === 'unified') return null;
  if (session.globalRef.length === 0 || session.isChief) return null;
  const row = summary.sessions.find((entry) => entry.globalRef === session.globalRef);
  if (row === undefined) return null;
  const listed = listedPlaces(summary, places, merged ?? undefined);
  const projectOf = (id: string) => summary.projects.find((project) => project.projectId === id);
  // Ghostex AI and what else has a list of its own takes no chats.
  const takesChats = (id: string): boolean =>
    projectOf(id)?.isNoProject === true || projectOf(id)?.ownLine !== undefined || places.projects[id] !== undefined;
  if (!takesChats(listed.listedIn(row))) return null;
  const home = listed.homeOf(row);
  const backTo = places.chats[row.globalRef] !== undefined && takesChats(home) ? projectOf(home)?.name?.trim() : undefined;
  return {
    ...(backTo === undefined || backTo.length === 0 ? {} : { backTo }),
    canHaveOwnLine: !places.own.some((place) => place.chat === row.globalRef),
  };
}

export type ChatPlaceChange = { says: string; undo: (() => Promise<void>) | null };

/** Puts the chat on its own line, or back with its project, on the computer `list` whose places the list shows. */
export async function placeChat(
  list: MachineConnectionTarget,
  session: GhostexSession,
  ownLine: boolean,
): Promise<ChatPlaceChange> {
  const command = ownLine ? lanesOwnCommand(session.globalRef) : lanesFollowProjectCommand(session.globalRef);
  const { json } = await runGhostexCli(list, command);
  const text = (key: string): string => (typeof json?.[key] === 'string' ? (json[key] as string) : '');
  const change = text('change');
  return {
    // The computer's own words are Ghostex Flow's, which has lanes.
    says: ownLine ? 'On its own line' : text('text'),
    undo: change.length === 0 ? null : async () => void (await runGhostexCli(list, lanesUndoCommand(change))),
  };
}
