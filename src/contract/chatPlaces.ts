/**
 * Where the user put chats in the sidebar (`chatPlaces` in a computer's summary): with another project, or on a line
 * of their own. Only the list moves: a chat keeps working in its own project, and its row opens and acts there.
 *
 * gxserver works out which lane each project, group and chat is (gx-core flow_lanes/classic.rs
 * `classic_places_json`), so this only matches ids. A computer that sends no `chatPlaces` is drawn as before.
 *
 * CDXC:Sidebar 2026-12-24 SEE-ALSO: the user's decision in packages/gx-core/src/sidebar_view/placed_chats.rs ("the
 * idea is things should be fluid and i can drag sessions to other lanes"), whose drawing rules this mirrors: what a
 * chat started goes with it unless it was put somewhere by hand; an own line is there while its chat is listed, and
 * what was put in it is back in its own project when it is not; a place whose project or group the list does not hold
 * is ignored.
 */

import { coordinatorRowKey } from './coordinatorTree';
import { gbotProjectIds, isAutopilotProject } from './gbotsFilter';
import type { MergedComputers } from './mergedComputers';
import {
  visibleSessions,
  type ChatPlaces,
  type GhostexMobileSummary,
  type GhostexProject,
  type GhostexSession,
  type GhostexSidebarSpaces,
  type OwnLine,
  type OwnLinePlace,
} from './mobileSummary';
import { OTHER_SIDEBAR_SPACE_ID } from '../spaces/otherSpace';

/** A chat's place among the chats without a project (gx-core `FLOW_UNGROUPED`). */
const WITHOUT_PROJECT = 'ungrouped';

/** The project (or own line) the list draws a session in. */
export function listedProjectId(session: Pick<GhostexSession, 'projectId' | 'listedIn'>): string {
  return session.listedIn ?? session.projectId;
}

export function ownLineProjectId(lane: string): string {
  return `own:${lane}`;
}

/** The Space an own line was moved to, by id, else by name; undefined while it is in its project's. */
export function spaceOfOwnLine(line: OwnLine, spaces: GhostexSidebarSpaces): string | undefined {
  const wanted = line.place.space;
  if (wanted === undefined) return undefined;
  if (wanted.id.length === 0) return OTHER_SIDEBAR_SPACE_ID;
  if (spaces.spaces[wanted.id] !== undefined) return wanted.id;
  const name = wanted.name.trim().toLowerCase();
  if (name.length === 0) return undefined;
  return Object.values(spaces.spaces).find((space) => space.name.trim().toLowerCase() === name)?.spaceId;
}

/** Which project each chat of a list is drawn in. */
export type ListedPlaces = {
  /** The project (or own line) `session` is drawn in. */
  listedIn: (session: GhostexSession) => string;
  /** Where it is when nobody puts it anywhere: with what started it, or else its project. */
  homeOf: (session: GhostexSession) => string;
  /** Somebody put it where it is. */
  isPut: (session: GhostexSession) => boolean;
  /** The project whose header lists the sessions of `projectId`: a worktree's parent, a merged copy's first folder. */
  entryOf: (projectId: string) => string;
  /** The own lines whose chat is listed. */
  lines: { place: OwnLinePlace; lead: GhostexSession }[];
};

export function listedPlaces(
  summary: GhostexMobileSummary,
  places: ChatPlaces,
  merged?: Pick<MergedComputers, 'origins' | 'copies'>,
): ListedPlaces {
  const projectById = new Map(summary.projects.map((project) => [project.projectId, project]));
  const hidden = gbotProjectIds(summary);
  const homeId = summary.projects.find((project) => project.isHome === true)?.projectId;
  const looseId = summary.projects.find((project) => project.isNoProject === true)?.projectId;
  const helpHomes = new Set(places.helpHomes);
  const order = [
    ...new Set([
      ...(summary.workspaceGroups?.projectOrder ?? []),
      ...summary.projects.map((project) => project.projectId),
    ]),
  ].filter((id) => projectById.has(id) && !hidden.has(id));
  const isWorktree = (id: string): boolean => (projectById.get(id)?.worktreeParentProjectId ?? '').length > 0;
  /** The projects of each lane in the list's order, a worktree after its parent. */
  const projectsOfLane = new Map<string, string[]>();
  for (const id of [...order.filter((entry) => !isWorktree(entry)), ...order.filter(isWorktree)]) {
    const lane = places.projects[id];
    if (lane !== undefined) projectsOfLane.set(lane, [...(projectsOfLane.get(lane) ?? []), id]);
  }
  const folds = summary.worktreeSessionsInProject !== false;
  const merges = summary.mergeRepositoryCopies !== false && summary.separateByMachine !== true;
  const parentOf = (id: string): string => {
    const parent = projectById.get(projectById.get(id)?.worktreeParentProjectId ?? '');
    return parent === undefined || parent.worktreeParentProjectId.length > 0 ? id : parent.projectId;
  };
  const entryOf = (projectId: string): string => {
    if (helpHomes.has(projectId) && homeId !== undefined) return homeId;
    const id = folds ? parentOf(projectId) : projectId;
    if (!merges || isWorktree(id)) return id;
    return projectsOfLane.get(places.projects[id] ?? '')?.[0] ?? id;
  };

  const listed = visibleSessions(summary.sessions);
  const byKey = new Map(listed.map((session) => [coordinatorRowKey(session), session]));
  const byRef = new Map(listed.filter((session) => session.globalRef.length > 0).map((session) => [session.globalRef, session]));
  const takesPart = (session: GhostexSession): boolean =>
    !session.isChief && session.gbotsChat === undefined && !hidden.has(session.projectId);
  const lines = places.own.flatMap((place) => {
    const lead = byRef.get(place.chat);
    return lead !== undefined && takesPart(lead) && places.chats[place.chat] === place.lane ? [{ place, lead }] : [];
  });
  const lineIds = new Map(lines.map(({ place }) => [place.lane, ownLineProjectId(place.lane)]));
  const ownLanes = new Set(places.own.map((place) => place.lane));

  /** The first of `ids`, one of the chat's own computer before one of another. */
  const nearest = (ids: readonly string[], session: GhostexSession): string | undefined => {
    const machineId = merged?.origins.get(session)?.machineId;
    return ids.find((id) => merged?.copies.get(id)?.[0]?.machineId === machineId) ?? ids[0];
  };
  const putIn = (session: GhostexSession): string | undefined => {
    const lane = session.globalRef.length > 0 ? places.chats[session.globalRef] : undefined;
    if (lane === undefined || !takesPart(session)) return undefined;
    if (lane === WITHOUT_PROJECT) return looseId;
    if (ownLanes.has(lane)) return lineIds.get(lane);
    const projects = projectsOfLane.get(lane);
    if (projects !== undefined) {
      const project = nearest(projects, session);
      return project === undefined ? undefined : entryOf(project);
    }
    const group = summary.projectCollections.find((entry) => places.groups[entry.collectionId] === lane);
    if (group === undefined) return undefined;
    const isIn = (id: string): boolean => group.projectIds.includes(parentOf(id));
    if (isIn(session.projectId) || isIn(entryOf(session.projectId))) return undefined;
    return nearest(order.filter(isIn), session);
  };

  const put = new Map<GhostexSession, string | undefined>();
  const putOf = (session: GhostexSession): string | undefined => {
    if (!put.has(session)) put.set(session, putIn(session));
    return put.get(session);
  };
  const known = new Map<GhostexSession, string>();
  const homeOf = (session: GhostexSession, above: readonly GhostexSession[] = []): string => {
    const own = entryOf(session.projectId);
    if ((session.isChief || projectIsAutopilot(projectById.get(session.projectId))) && homeId !== undefined) return homeId;
    const parent = byKey.get(
      coordinatorRowKey({ projectId: session.coordinatorProjectId, sessionId: session.coordinatorSessionId }),
    );
    if (parent === undefined || !parent.isCoordinator || above.includes(parent)) return own;
    const there = listedIn(parent, [...above, session]);
    return hidden.has(there) ? own : there;
  };
  const listedIn = (session: GhostexSession, above: readonly GhostexSession[] = []): string => {
    const before = known.get(session);
    if (before !== undefined) return before;
    const at = putOf(session) ?? homeOf(session, above);
    if (above.length === 0) known.set(session, at);
    return at;
  };
  return {
    listedIn: (session) => listedIn(session),
    homeOf: (session) => homeOf(session),
    isPut: (session) => putOf(session) !== undefined,
    entryOf,
    lines,
  };
}

function projectIsAutopilot(project: GhostexProject | undefined): boolean {
  return project !== undefined && isAutopilotProject(project);
}

/**
 * The summary with every chat where the user put it, for the Project list's rules (its Spaces, filters and
 * grouping.ts): a moved chat names the project it is listed in (`listedIn`), and each chat's own line is a project of
 * its own (`ownLine`). `merged` is the one list of every computer the summary belongs to; its rows' origins follow.
 */
export function withChatPlaces(
  summary: GhostexMobileSummary,
  merged?: Pick<MergedComputers, 'origins' | 'copies'>,
): GhostexMobileSummary {
  const places = summary.chatPlaces;
  // The Unified list groups by repository and has no places.
  if (places === undefined || summary.sidebarView === 'unified') return summary;
  const listed = listedPlaces(summary, places, merged);
  const hiddenProjects = gbotProjectIds(summary);
  const hasHome = summary.projects.some((project) => project.isHome === true);
  const leadOfLine = new Map(listed.lines.map(({ place, lead }) => [ownLineProjectId(place.lane), lead]));
  const hiddenLines = new Set(
    listed.lines.filter(({ place }) => place.hidden === true).map(({ place }) => ownLineProjectId(place.lane)),
  );
  const byKey = new Map(summary.sessions.map((session) => [coordinatorRowKey(session), session]));
  /** Put in a line by itself, so it stands under that line's chat like what the chat started. */
  const standsUnder = (session: GhostexSession): GhostexSession | undefined => {
    const lead = leadOfLine.get(listed.listedIn(session));
    if (lead === undefined || lead === session) return undefined;
    const parent = byKey.get(
      coordinatorRowKey({ projectId: session.coordinatorProjectId, sessionId: session.coordinatorSessionId }),
    );
    const underParent =
      parent !== undefined && parent.isCoordinator && listed.listedIn(parent) === listed.listedIn(session);
    return underParent ? undefined : lead;
  };
  const projectById = new Map(summary.projects.map((project) => [project.projectId, project]));
  const titleOf = (project: GhostexProject | undefined): string => (project?.name ?? '').trim();
  const listedFrom = (session: GhostexSession, at: string): GhostexSession['listedFrom'] => {
    const own = projectById.get(session.projectId);
    const entry = projectById.get(listed.entryOf(session.projectId));
    const line = leadOfLine.get(at);
    // An own line's rows need not name the project its chat came from.
    const here = line === undefined ? at : listed.entryOf(line.projectId);
    const isNamed = entry !== undefined && entry.projectId !== here && !entry.isHome && !entry.isNoProject;
    const worktree = own !== undefined && own !== entry ? (own.worktree?.branch ?? '') : '';
    return {
      title: titleOf(own) || session.projectName,
      path: own?.path ?? session.projectPath,
      ...(isNamed && titleOf(entry).length > 0 ? { label: titleOf(entry) } : {}),
      ...(worktree.length > 0 ? { worktree } : {}),
    };
  };
  const isMovable = (session: GhostexSession): boolean =>
    !session.isChief && session.gbotsChat === undefined && !hiddenProjects.has(session.projectId);
  const leads = new Set(summary.sessions.filter(isMovable).flatMap((session) => standsUnder(session) ?? []));

  const sessions = summary.sessions.flatMap((session): GhostexSession[] => {
    if (!isMovable(session)) return [session];
    const at = listed.listedIn(session);
    if (hiddenLines.has(at)) {
      merged?.origins.delete(session);
      return [];
    }
    const lead = standsUnder(session);
    const isAtOwn =
      at === session.projectId ||
      (at === listed.entryOf(session.projectId) && !places.helpHomes.includes(session.projectId));
    const next: GhostexSession = {
      ...session,
      ...(isAtOwn ? {} : { listedIn: at, listedFrom: listedFrom(session, at) }),
      ...(listed.isPut(session) && session.coordinatorSessionId.length > 0 ? { listedApart: true } : {}),
      ...(lead === undefined ? {} : { listedUnder: coordinatorRowKey(lead) }),
      ...(leads.has(session) ? { leadsLine: true } : {}),
    };
    if (
      next.listedIn === undefined &&
      next.listedApart === undefined &&
      next.listedUnder === undefined &&
      next.leadsLine === undefined
    ) {
      return [session];
    }
    const origin = merged?.origins.get(session);
    if (origin !== undefined) {
      merged?.origins.delete(session);
      merged?.origins.set(next, origin);
    }
    return [next];
  });
  const lines = listed.lines
    .filter(({ place }) => place.hidden !== true)
    .map(
      ({ place, lead }): GhostexProject => ({
        projectId: ownLineProjectId(place.lane),
        name: place.name ?? lead.displayTitle,
        path: '',
        icon: { imageDataUrl: '', discoveredIconDataUrl: '', discoveredIconRef: '', glyph: '', glyphColor: '', isWorktree: false },
        themeColor: '',
        worktreeParentProjectId: '',
        ownLine: { homeProjectId: listed.entryOf(lead.projectId), place },
      }),
    );
  const projects = summary.projects.filter((project) => !hasHome || !places.helpHomes.includes(project.projectId));
  return { ...summary, sessions, projects: [...projects, ...lines] };
}

/**
 * The chats' own lines among the other entries of the list: each under the lane it was dropped below, or else under
 * its own project (or that one's group), or else last (gx-core own_lanes.rs `place_own_lanes`). `entries` name their
 * lane; `laneOf` is the lane a project's entry is, its group's while it is in one.
 */
export function placeOwnLines<T>(
  entries: readonly { lane: string | undefined; entry: T }[],
  lines: readonly { line: OwnLine; entry: T }[],
  laneOf: (projectId: string) => string | undefined,
  laneNow: (lane: string) => string,
): T[] {
  const indexOf = (lane: string | undefined): number =>
    lane === undefined ? -1 : entries.findIndex((known) => known.lane === lane);
  const spotOf = ({ place, homeProjectId }: OwnLine): number => {
    if (place.under === '') return 0;
    const under = place.under === undefined ? -1 : indexOf(laneNow(place.under));
    if (under !== -1) return under + 1;
    const home = indexOf(laneOf(homeProjectId));
    return home === -1 ? entries.length : home + 1;
  };
  const spots = lines.map((entry) => ({ entry: entry.entry, spot: spotOf(entry.line) }));
  const at = (spot: number): T[] => spots.filter((entry) => entry.spot === spot).map((entry) => entry.entry);
  return [...at(0), ...entries.flatMap(({ entry }, index) => [entry, ...at(index + 1)])];
}
