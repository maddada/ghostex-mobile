/**
 * The Sessions list in Ghostex Flow's layout: the one list of every computer (./mergedComputers.ts) with its projects
 * swapped for lanes, so the ordinary Project list (./grouping.ts, spaces/spaceFilter.ts) orders, folds, filters and
 * counts them as it does projects. A lane is a project with `flowLane`, and its coordinator, or the one chat a line of
 * its own is, is that project's header.
 *
 * Which chat is in which lane is worked out on the computer. With several computers the list goes by the first one's
 * lanes, as the desktop goes by those of the computer it runs on: a project only another computer has is a lane of its
 * own, and a chat someone put in a lane there stands in it.
 *
 * CDXC:Islands 2026-12-24 SEE-ALSO: packages/gx-core/src/flow_lanes/phone.rs (what the computer sends, and the user's
 * decision), groups.rs and sidebar_view/lanes.rs there (what the desktop draws of it), sidebar_view/home_space.rs
 * (Home), and `sessionsFlowLayout` in settings/store.ts (the phone's switch).
 */

import { isSidebarSpaceProject } from '../spaces/otherSpace';
import { isHiddenProject } from './gbotsFilter';
import type { MergeComputer, MergedComputers, ProjectCopyOrigin } from './mergedComputers';
import type {
  GhostexFlowLane,
  GhostexMobileSummary,
  GhostexProject,
  GhostexProjectIcon,
  GhostexSession,
  GhostexSidebarSpace,
  GhostexSidebarSpaces,
} from './mobileSummary';

/** The place of a chat without a lane. */
export const NO_LANE = 'ungrouped';
/** Where the chats with Flow itself are; the phone has no Flow row, so it lists none. */
const FLOW_ITSELF = 'flow';

/** The reserved Space of Ghostex AI and the chats without a lane, the desktop's `HOME_SPACE_ID`. */
export const HOME_SPACE_ID = 'home';
export const HOME_SPACE_LABEL = 'Home';
export const HOME_SPACE_ICON = 'home';

const NO_PROJECT_ID = 'flow-no-project';

const NO_ICON: GhostexProjectIcon = {
  imageDataUrl: '',
  discoveredIconDataUrl: '',
  discoveredIconRef: '',
  glyph: '',
  glyphColor: '',
  isWorktree: false,
};

type Lane = {
  lane: GhostexFlowLane;
  /** Its projects in the merged list. */
  entries: Set<string>;
  sessions: GhostexSession[];
};

const refKey = (machineId: string, projectId: string): string => `${machineId}\n${projectId}`;
const rowKey = (projectId: string, sessionId: string): string => `${projectId}\n${sessionId}`;

function projectName(project: GhostexProject | undefined): string {
  return (project?.name ?? '').trim() || (project?.path ?? '').split(/[\\/]/).filter(Boolean).pop() || 'Project';
}

/** The row a thread is under, in the merged list's ids. */
function parentRow(session: GhostexSession): string | null {
  if (session.coordinatorSessionId.length > 0) return rowKey(session.coordinatorProjectId, session.coordinatorSessionId);
  if (session.leadSessionId.length > 0) return rowKey(session.leadProjectId, session.leadSessionId);
  return null;
}

/**
 * `merged` by lanes, or null when its first computer sent none: then the whole list stays Classic's, whatever the
 * others sent.
 */
export function flowList(merged: MergedComputers, computers: readonly MergeComputer[]): MergedComputers | null {
  const first = computers[0]!;
  const flow = first.summary.flow;
  if (flow === undefined) return null;
  const { summary } = merged;
  const projectById = new Map(summary.projects.map((project) => [project.projectId, project]));
  const entryOf = new Map<string, string>();
  for (const [entry, copies] of merged.copies) {
    for (const copy of copies) entryOf.set(refKey(copy.machineId, copy.projectId), entry);
  }

  const lanes = new Map<string, Lane>();
  const laneOfEntry = new Map<string, string>();
  const hidden = new Set<string>();
  const knownSpaces = summary.sidebarSpaces.spaces;
  for (const lane of flow.lanes) {
    const entries = lane.projects.flatMap((project) =>
      project.ids.flatMap((id) => entryOf.get(refKey(first.machineId, id)) ?? []),
    );
    // Another workspace's lane: its projects, or its Space, are not among the shown ones.
    const elsewhere =
      first.summary.workspaces !== null &&
      (lane.projects.length > 0
        ? entries.length === 0
        : lane.space !== undefined && spaceOf(knownSpaces, lane.space) === undefined);
    for (const entry of entries) laneOfEntry.set(entry, lane.id);
    if (lane.hidden === true || elsewhere) hidden.add(lane.id);
    else lanes.set(lane.id, { lane, entries: new Set(entries), sessions: [] });
  }

  // The projects only other computers have: a lane each, unless the first computer's lanes say where the project is.
  const addedLane = (lane: GhostexFlowLane): Lane => {
    const known = lanes.get(lane.id);
    if (known !== undefined) return known;
    const added: Lane = { lane, entries: new Set(), sessions: [] };
    lanes.set(lane.id, added);
    return added;
  };
  const stays = (project: GhostexProject | undefined): boolean =>
    project !== undefined && (project.isHome === true || isHiddenProject(project));
  for (const { machineId, summary: theirs } of computers.slice(1)) {
    const projectsThere = theirs.flow?.lanes.flatMap((lane) => lane.projects) ?? [];
    for (const project of theirs.projects) {
      const entry = entryOf.get(refKey(machineId, project.projectId));
      if (entry === undefined || laneOfEntry.has(entry) || stays(project) || project.isNoProject === true) continue;
      const known = projectsThere.find(({ ids }) => ids.includes(project.projectId));
      // A worktree's folder is its repository's project there; without lanes it is where its parent is.
      const parent = entryOf.get(refKey(machineId, project.worktreeParentProjectId));
      if (known === undefined && (theirs.flow !== undefined || (parent !== undefined && laneOfEntry.has(parent)))) {
        const laneId = parent === undefined ? undefined : laneOfEntry.get(parent);
        if (laneId !== undefined) laneOfEntry.set(entry, laneId);
        continue;
      }
      const placed = known === undefined ? undefined : flow.placedProjects[known.key];
      const id = placed ?? `p:${known?.key ?? entry}`;
      laneOfEntry.set(entry, id);
      if (hidden.has(id)) continue;
      const lane = addedLane({
        id,
        name: known?.label || projectName(projectById.get(entry)),
        projects: [{ key: known?.key ?? '', label: known?.label ?? '', ids: [] }],
        ...(placed === undefined ? { elsewhere: true } : {}),
      });
      lane.entries.add(entry);
    }
  }

  // The lane of each chat: its own computer's word on the first computer; on another one where the first computer has
  // it put, else with the chat it is under, else its project's.
  const sessionByRow = new Map(summary.sessions.map((session) => [rowKey(session.projectId, session.sessionId), session]));
  const laneOf = new Map<GhostexSession, string | null>();
  const findLane = (session: GhostexSession): string | null => {
    const known = laneOf.get(session);
    if (known !== undefined) return known;
    laneOf.set(session, null);
    const origin = merged.origins.get(session);
    const own = origin?.session.flowLane;
    let lane: string | null;
    if (origin === undefined || own === FLOW_ITSELF) lane = null;
    else if (origin.machineId === first.machineId) lane = own ?? null;
    else {
      const parent = sessionByRow.get(parentRow(session) ?? '');
      lane =
        flow.placed[session.globalRef] ??
        (parent === undefined ? null : findLane(parent)) ??
        laneOfEntry.get(session.projectId) ??
        (projectById.get(session.projectId)?.isNoProject === true ? NO_LANE : null);
    }
    laneOf.set(session, lane);
    return lane;
  };

  const kept: GhostexSession[] = [];
  const loose: GhostexSession[] = [];
  for (const session of summary.sessions) {
    if (session.isChief || stays(projectById.get(session.projectId))) {
      kept.push(session);
      continue;
    }
    const at = findLane(session);
    if (at === null || hidden.has(at)) continue;
    if (at === NO_LANE) loose.push(session);
    else {
      // Another computer's chat on a line of its own, which the first computer's list has not got.
      const lane = addedLane({ id: at, name: session.displayTitle, projects: [], own: true, elsewhere: true });
      lane.sessions.push(session);
    }
  }

  const homes = summary.projects.filter(stays);
  const noProject: GhostexProject = {
    ...(summary.projects.find((project) => project.isNoProject === true) ?? emptyProject(NO_PROJECT_ID, 'No project')),
    isNoProject: true,
    flowLoose: true,
  };
  const newProjectOf = new Map<string, string>();
  const noteRows = (sessions: readonly GhostexSession[], projectId?: string): void => {
    for (const session of sessions) {
      newProjectOf.set(rowKey(session.projectId, session.sessionId), projectId ?? session.projectId);
    }
  };
  noteRows(kept);
  noteRows(loose, noProject.projectId);
  const ordered = inOrder([...lanes.values()], new Set(flow.lanes.map((lane) => lane.id)));
  for (const lane of ordered) noteRows(lane.sessions, lane.lane.id);

  const origins: MergedComputers['origins'] = new Map();
  const listed = (session: GhostexSession, change?: Partial<GhostexSession>): GhostexSession => {
    const row = change === undefined ? session : { ...relinked(session, change, newProjectOf), ...change };
    const origin = merged.origins.get(session);
    if (origin !== undefined) origins.set(row, origin);
    return row;
  };
  const sessions: GhostexSession[] = [
    ...kept.map((session) => listed(session)),
    ...loose.map((session) =>
      listed(session, {
        projectId: noProject.projectId,
        ...(isRecentOutsideLanes(merged, session, first.machineId) ? { flowRecent: true as const } : {}),
      }),
    ),
  ];

  const copies: MergedComputers['copies'] = new Map(homes.map((home) => [home.projectId, merged.copies.get(home.projectId) ?? []]));
  const looseCopies = merged.copies.get(noProject.projectId) ?? homes.flatMap((home) => copies.get(home.projectId) ?? []);
  copies.set(noProject.projectId, looseCopies);
  const copyOf = (session: GhostexSession | null | undefined): ProjectCopyOrigin[] => {
    const origin = session == null ? undefined : merged.origins.get(session);
    return origin === undefined ? [] : [{ machineId: origin.machineId, projectId: origin.session.projectId }];
  };
  const projects = ordered.map(({ lane, entries, sessions: inLane }): GhostexProject => {
    const coordinator = inLane.find((session) => session.globalRef === lane.lead) ?? otherLead(computers, lane, inLane);
    const lead = coordinator ?? (lane.own === true ? inLane[0] : undefined);
    const rows = inLane.map((session): [GhostexSession, GhostexSession] => {
      const under = newProjectOf.get(parentRow(session) ?? '') === lane.id;
      const isElsewhere = (entries.size > 0 || lane.own === true) && !entries.has(session.projectId) && !under;
      const from = projectById.get(session.projectId);
      const name = isElsewhere && session !== lead && from?.isNoProject !== true ? projectName(from) : '';
      return [session, listed(session, { projectId: lane.id, ...(name.length > 0 ? { flowProject: name } : {}) })];
    });
    sessions.push(...rows.map(([, row]) => row));
    const own = [...entries].flatMap((entry) => merged.copies.get(entry) ?? []);
    const of = own.length > 0 ? own : [...copyOf(lead), ...copyOf(inLane[0])].slice(0, 1);
    copies.set(lane.id, of.length > 0 ? of : looseCopies);
    return {
      ...emptyProject(lane.id, lane.name),
      flowLane: { lane, lead: rows.find(([session]) => session === lead)?.[1] ?? null },
    };
  });

  return {
    summary: {
      ...summary,
      projects: [...homes, noProject, ...projects],
      sessions,
      workspaceGroups: {
        ...(summary.workspaceGroups ?? {}),
        projectOrder: [...homes, noProject, ...projects].map((project) => project.projectId),
        projects: {},
      },
      projectCollections: [],
      sidebarSpaces: flowSpaces(summary, ordered, [...homes, noProject]),
      // Ghostex AI is at Home, and a lane has every worktree and copy of its projects.
      chiefShowOnAllSpaces: false,
      worktreeSessionsInProject: true,
      mergeRepositoryCopies: false,
    },
    origins,
    copies,
    computerCount: merged.computerCount,
    byLanes: true,
  };
}

function emptyProject(projectId: string, name: string): GhostexProject {
  return { projectId, name, path: '', icon: NO_ICON, themeColor: '', worktreeParentProjectId: '' };
}

/** The coordinator another computer has for the project of a lane the first computer has none for. */
function otherLead(
  computers: readonly MergeComputer[],
  lane: GhostexFlowLane,
  sessions: readonly GhostexSession[],
): GhostexSession | undefined {
  if (lane.lead !== undefined) return undefined;
  const keys = new Set(lane.projects.map((project) => project.key));
  const leads = computers.slice(1).flatMap(({ summary }) =>
    (summary.flow?.lanes ?? []).flatMap((theirs) =>
      theirs.lead !== undefined && theirs.projects.some((project) => keys.has(project.key)) ? [theirs.lead] : [],
    ),
  );
  return sessions.find((session) => leads.includes(session.globalRef));
}

/** The links to the chat it is under, by that one's project in this list; none when someone put it elsewhere. */
function relinked(
  session: GhostexSession,
  change: Partial<GhostexSession>,
  newProjectOf: ReadonlyMap<string, string>,
): GhostexSession {
  const parent = parentRow(session);
  if (parent === null) return session;
  const parentProject = newProjectOf.get(parent);
  const together = parentProject !== undefined && parentProject === change.projectId;
  const link = (projectId: string, sessionId: string): [string, string] =>
    together && sessionId.length > 0 ? [parentProject, sessionId] : together ? [projectId, sessionId] : ['', ''];
  const [coordinatorProjectId, coordinatorSessionId] = link(session.coordinatorProjectId, session.coordinatorSessionId);
  const [leadProjectId, leadSessionId] = link(session.leadProjectId, session.leadSessionId);
  return { ...session, coordinatorProjectId, coordinatorSessionId, leadProjectId, leadSessionId };
}

/** Under Recent: it runs or waits for the user. The first computer says so; for another one's chat it is read here. */
function isRecentOutsideLanes(merged: MergedComputers, session: GhostexSession, firstMachineId: string): boolean {
  if (session.flowRecent === true) return true;
  return (
    merged.origins.get(session)?.machineId !== firstMachineId &&
    (session.activity === 'working' ||
      session.activity === 'attention' ||
      session.awaitingAnswer === true ||
      session.awaitingApproval === true)
  );
}

/** The first computer's order, with each other computer's lane before the first one dragged to a later place. */
function inOrder(lanes: Lane[], ofFirst: ReadonlySet<string>): Lane[] {
  const ordered = lanes.filter(({ lane }) => ofFirst.has(lane.id));
  for (const added of lanes.filter(({ lane }) => !ofFirst.has(lane.id))) {
    const place = added.lane.place;
    const at = place === undefined ? -1 : ordered.findIndex(({ lane }) => lane.place === undefined || lane.place > place);
    ordered.splice(at < 0 ? ordered.length : at, 0, added);
  }
  return ordered;
}

function spaceOf(
  spaces: GhostexSidebarSpaces['spaces'],
  { id, name }: { id: string; name: string },
): GhostexSidebarSpace | undefined {
  const named = name.trim().toLowerCase();
  return spaces[id] ?? Object.values(spaces).find((space) => space.name.trim().toLowerCase() === named);
}

/** The Space row by lanes: Home first, then each Space with its lanes. One that only held what is at Home goes. */
function flowSpaces(
  summary: GhostexMobileSummary,
  lanes: readonly Lane[],
  atHome: readonly GhostexProject[],
): GhostexSidebarSpaces {
  const { order, spaces } = summary.sidebarSpaces;
  if (order.length === 0) return summary.sidebarSpaces;
  const members = new Map<string, string[]>(order.map((id) => [id, []]));
  const collectionOf = new Map(
    summary.projectCollections.flatMap(({ collectionId, projectIds }) => projectIds.map((id) => [id, collectionId])),
  );
  const claims = (space: GhostexSidebarSpace, projectId: string): boolean => {
    const parent = summary.projects.find((project) => project.projectId === projectId)?.worktreeParentProjectId ?? '';
    const parentProjectId = parent.length > 0 ? parent : undefined;
    const collectionId = collectionOf.get(projectId) ?? collectionOf.get(parent);
    return isSidebarSpaceProject({ collectionId, parentProjectId, projectId, space });
  };
  for (const { lane, entries } of lanes) {
    const space =
      lane.space === undefined
        ? order.flatMap((id) => spaces[id] ?? []).find((candidate) => [...entries].some((entry) => claims(candidate, entry)))
        : spaceOf(spaces, lane.space);
    if (space !== undefined) members.get(space.spaceId)?.push(lane.id);
  }
  const homeIds = new Set(atHome.map((project) => project.projectId));
  const holdsOnlyHome = (space: GhostexSidebarSpace): boolean =>
    members.get(space.spaceId)?.length === 0 && space.memberProjectIds.some((id) => homeIds.has(id));
  const shown = order.flatMap((id) => spaces[id] ?? []).filter((space) => !holdsOnlyHome(space));
  const home: GhostexSidebarSpace = {
    spaceId: HOME_SPACE_ID,
    name: HOME_SPACE_LABEL,
    icon: HOME_SPACE_ICON,
    color: '#4f5663',
    memberCollectionIds: [],
    memberProjectIds: [...homeIds],
  };
  return {
    order: [HOME_SPACE_ID, ...shown.map((space) => space.spaceId)],
    spaces: Object.fromEntries([
      [HOME_SPACE_ID, home],
      ...shown.map((space): [string, GhostexSidebarSpace] => [
        space.spaceId,
        { ...space, iconSource: undefined, memberCollectionIds: [], memberProjectIds: members.get(space.spaceId) ?? [] },
      ]),
    ]),
  };
}
