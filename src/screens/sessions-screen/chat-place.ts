/**
 * Where else a chat can stand in the list, from its long-press menu: back with its project, under another one, or on a
 * line of its own.
 * Only its place changes, on the computer whose list the phone shows, and a notice offers to undo it.
 *
 * CDXC:Sidebar 2026-12-24 SEE-ALSO: packages/gx-core/src/sidebar_drag/session_place.rs (`session_place_menu`, the same
 * Back to and Its own line, and the user's decision) and apps/desktop/src/app/gx_store/chat_places.rs (their words and
 * icons). The phone has no drag, so Show under project stands in for a drop on a project (`check_session_place`).
 */

import {
  lanesAddCommand,
  lanesFollowProjectCommand,
  lanesLooseCommand,
  lanesOwnCommand,
  lanesUndoCommand,
} from '../../commands/ghostexCli';
import { runGhostexCli } from '../../components/sessions/cli';
import { listedPlaces, type ListedPlaces } from '../../contract/chatPlaces';
import type { MergedComputers } from '../../contract/mergedComputers';
import type { ChatPlaces, GhostexMobileSummary, GhostexProject, GhostexSession } from '../../contract/mobileSummary';
import type { UnifiedProjectChoice } from '../../contract/unified/choices';
import type { MachineConnectionTarget } from '../../machines/credentials';
import { machineDisplayLabel, useMachinesStore } from '../../machines/store';
import { sessionTitle } from './session-actions';

export type ChatPlaceMenu = {
  /** The project (or No project) it goes back to; absent while it stands there. */
  backTo?: string;
  canHaveOwnLine: boolean;
  /** There is another project to show it under ({@link placeProjectChoices}). */
  canGoUnderProject: boolean;
};

/** Where a chat is put: `follow` is back with its project, `loose` among the chats without one. */
export type ChatPlaceTarget = { to: 'ownLine' | 'follow' | 'loose' } | { to: 'project'; lane: string; title: string };

type Standing = {
  row: GhostexSession;
  places: ChatPlaces;
  listed: ListedPlaces;
  projectOf: (id: string) => GhostexProject | undefined;
  /** Ghostex AI and what else has a list of its own takes no chats. */
  takesChats: (id: string) => boolean;
};

/** `session` in the list `summary` draws (`withChatPlaces` has run on it); null when it always stands where it is. */
function standing(
  summary: GhostexMobileSummary | null,
  merged: MergedComputers | null,
  session: GhostexSession,
): Standing | null {
  const places = summary?.chatPlaces;
  if (summary == null || places === undefined || summary.sidebarView === 'unified') return null;
  if (session.globalRef.length === 0 || session.isChief) return null;
  const row = summary.sessions.find((entry) => entry.globalRef === session.globalRef);
  if (row === undefined) return null;
  const listed = listedPlaces(summary, places, merged ?? undefined);
  const projectOf = (id: string) => summary.projects.find((project) => project.projectId === id);
  const takesChats = (id: string): boolean =>
    projectOf(id)?.isNoProject === true || projectOf(id)?.ownLine !== undefined || places.projects[id] !== undefined;
  return takesChats(listed.listedIn(row)) ? { row, places, listed, projectOf, takesChats } : null;
}

export function chatPlaceMenu(
  summary: GhostexMobileSummary | null,
  merged: MergedComputers | null,
  session: GhostexSession,
): ChatPlaceMenu | null {
  const at = standing(summary, merged, session);
  if (at === null) return null;
  const { row, places, listed, projectOf, takesChats } = at;
  const home = listed.homeOf(row);
  const backTo = places.chats[row.globalRef] !== undefined && takesChats(home) ? projectOf(home)?.name?.trim() : undefined;
  return {
    ...(backTo === undefined || backTo.length === 0 ? {} : { backTo }),
    canHaveOwnLine: !places.own.some((place) => place.chat === row.globalRef),
    canGoUnderProject: placeProjectChoices(summary, merged, session).length > 0,
  };
}

/**
 * The projects of the list `session` can be shown under, in the list's order, and No project last. The one it stands
 * under is left out; its own puts it back, as Back to does.
 */
export function placeProjectChoices(
  summary: GhostexMobileSummary | null,
  merged: MergedComputers | null,
  session: GhostexSession,
): { choice: UnifiedProjectChoice; target: ChatPlaceTarget }[] {
  const at = standing(summary, merged, session);
  if (summary === null || at === null) return [];
  const { row, places, listed } = at;
  const here = listed.listedIn(row);
  const home = listed.homeOf(row);
  // As grouping.ts draws them: the groups with their projects, then the rest.
  const order = [
    ...summary.projectCollections.flatMap((collection) => collection.projectIds),
    ...(summary.workspaceGroups?.projectOrder ?? []),
  ];
  const rank = (project: GhostexProject): number => {
    if (project.isNoProject === true) return Number.MAX_SAFE_INTEGER;
    const index = order.indexOf(project.projectId);
    return index < 0 ? order.length : index;
  };
  const targetOf = (project: GhostexProject): ChatPlaceTarget | null => {
    const id = project.projectId;
    if (id === here || project.ownLine !== undefined || listed.entryOf(id) !== id) return null;
    if (id === home) return { to: 'follow' };
    if (project.isNoProject === true) return { to: 'loose' };
    const lane = places.projects[id];
    return lane === undefined ? null : { to: 'project', lane, title: project.name ?? '' };
  };
  const isNameTaken = (project: GhostexProject): boolean =>
    summary.projects.some((other) => other !== project && other.name === project.name && targetOf(other) !== null);
  /** What tells it from another project with its name: its computer in the list of several, else its folder. */
  const whereabouts = (project: GhostexProject): string | null => {
    const machineId = merged?.copies.get(project.projectId)?.[0]?.machineId;
    const machine = useMachinesStore.getState().machines.find((entry) => entry.id === machineId);
    return machine === undefined || merged === null || merged.computerCount < 2
      ? (project.path ?? null)
      : machineDisplayLabel(machine);
  };
  return [...summary.projects]
    .sort((left, right) => rank(left) - rank(right))
    .flatMap((project) => {
      const target = targetOf(project);
      if (target === null) return [];
      const choice: UnifiedProjectChoice = {
        repoKey: project.projectId,
        label: project.name ?? '',
        machines: [],
        selected: 0,
        hasSessions: true,
        recent: false,
        detail: isNameTaken(project) ? whereabouts(project) : null,
      };
      return [{ choice, target }];
    });
}

export type ChatPlaceChange = { says: string; undo: (() => Promise<void>) | null };

/** Puts the chat where `target` says, on the computer `list` whose places the list shows. */
export async function placeChat(
  list: MachineConnectionTarget,
  session: GhostexSession,
  target: ChatPlaceTarget,
): Promise<ChatPlaceChange> {
  const { json } = await runGhostexCli(list, placeCommand(session.globalRef, target));
  const text = (key: string): string => (typeof json?.[key] === 'string' ? (json[key] as string) : '');
  const change = text('change');
  return {
    says: placedWords(session, target, text('text')),
    undo: change.length === 0 ? null : async () => void (await runGhostexCli(list, lanesUndoCommand(change))),
  };
}

/** The computer's own words are Ghostex Flow's, which has lanes: a project can be in one with another name. */
function placedWords(session: GhostexSession, target: ChatPlaceTarget, text: string): string {
  if (target.to === 'ownLine') return 'On its own line';
  return target.to === 'project' ? `Moved to "${target.title}": "${sessionTitle(session)}"` : text;
}

function placeCommand(chatRef: string, target: ChatPlaceTarget): string {
  switch (target.to) {
    case 'ownLine':
      return lanesOwnCommand(chatRef);
    case 'follow':
      return lanesFollowProjectCommand(chatRef);
    case 'loose':
      return lanesLooseCommand(chatRef);
    case 'project':
      return lanesAddCommand(target.lane, chatRef);
  }
}
