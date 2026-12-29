/**
 * Active projects: the star chip first in the Space row, a view that lists the projects being worked on from every
 * Space of every connected computer in one list, as the desktop's star does.
 *
 * CDXC:Spaces 2026-12-28 SEE-ALSO: the two DECISIONs in packages/gx-core/src/sidebar_view/active_projects.rs, which
 * this mirrors rule for rule: a project is active while one of its sessions works, or waits for nothing and still
 * runs something in the background, for 24 hours from when one began to wait on the user (approval, question,
 * attention) or was last used, or when one was used in the last 8 hours, and the project of the session open now always stays; it leaves as soon as
 * none holds. The list is flat, in the Space row's order and
 * each Space's own project order, with every session of a project. The computer's `sidebarActiveProjects` switch
 * (Settings > Sidebar, on by default) shows or hides the star; a long press on it turns that
 * switch off on the computer.
 */

import { isAutopilotProject, withoutGbots } from '../contract/gbotsFilter';
import { showsBackgroundWork } from '../contract/grouping';
import { homeChatsOf } from '../contract/homeChats';
import { hasQuestion, type GhostexMobileSummary, type GhostexSession } from '../contract/mobileSummary';
import { isSidebarSpaceProject } from './otherSpace';
import { orderedSpaces } from './spaceFilter';

/** The reserved Space id the star picks, the desktop's `ACTIVE_SPACE_ID`. */
export const ACTIVE_SPACE_ID = 'active';
export const ACTIVE_SPACE_LABEL = 'Active projects';
/** The desktop star's glyph and colour (`starFilled`, the menus' star yellow). */
export const ACTIVE_SPACE_ICON = 'starFilled';
export const ACTIVE_SPACE_COLOR = '#e8b931';
/** How long a project stays active after it was last used. */
export const ACTIVE_RECENT_MS = 8 * 60 * 60 * 1000;
/** How long a session that waits on the user keeps its project active. */
export const ACTIVE_WAITING_MS = 24 * 60 * 60 * 1000;

/** What the rule reads of a session, from the drawer's sessions and the Unified list's alike. */
export type ActiveRuleSession = {
  activity: string;
  /** Its project is muted, which keeps it out of the list. */
  muted?: boolean;
  awaitingApproval: boolean;
  hasQuestion: boolean;
  hasBackgroundWork: boolean;
  lastInteractionMs: number | null;
  /** The newest of when its attention began, when the user last wrote to it and what its waiting side chats did. */
  waitingSinceMs?: number | null;
  isBrowser?: boolean;
};

/** Where the list is drawn from: the clock it is read at and the session open now (`<sessionId>`), if any. */
export type ActiveProjectsContext = { nowMs: number; focusedSessionId: string | null };

/** The computer shows the star: Spaces are on there and its `sidebarActiveProjects` is not off. */
export function activeProjectsOn(summary: GhostexMobileSummary | null | undefined): boolean {
  if (summary == null) return false;
  return summary.sidebarActiveProjects !== false && orderedSpaces(summary.sidebarSpaces).length > 0;
}

/** gx-core `row_keeps_active`: whether this session keeps its project in the list at `nowMs`. */
export function sessionKeepsActive(session: ActiveRuleSession, nowMs: number): boolean {
  const ends = activeUntilMs(session);
  return ends !== null && ends > nowMs;
}

/** When this session stops keeping its project with no new summary: `Infinity` while it works, `null` when it keeps none. */
function activeUntilMs(session: ActiveRuleSession): number | null {
  if (session.isBrowser === true || session.muted === true) return null;
  if (session.activity === 'working') return Infinity;
  const used = session.lastInteractionMs;
  if (session.activity === 'attention' || session.awaitingApproval || session.hasQuestion) {
    const since = Math.max(used ?? 0, session.waitingSinceMs ?? 0);
    return since > 0 ? since + ACTIVE_WAITING_MS : null;
  }
  if (session.hasBackgroundWork) return Infinity;
  return used === null ? null : used + ACTIVE_RECENT_MS;
}

function parseMs(iso: string | undefined): number | null {
  const trimmed = (iso ?? '').trim();
  if (trimmed.length === 0) return null;
  const ms = Date.parse(trimmed);
  return Number.isNaN(ms) ? null : ms;
}

/** A drawer session as the rule reads it (the same time the row draws: its last meaningful activity). */
export function activeRuleSession(session: GhostexSession, awaitingAnswer: boolean): ActiveRuleSession {
  return {
    muted: session.muted,
    activity: session.activity,
    awaitingApproval: session.awaitingApproval,
    hasQuestion: hasQuestion(session.pendingQuestionCount, awaitingAnswer && session.awaitingAnswer),
    hasBackgroundWork: showsBackgroundWork(session),
    lastInteractionMs: parseMs(session.lastInteractionAt) ?? parseMs(session.lastActiveAt),
    waitingSinceMs: waitingSinceMs(session),
  };
}

/** gx-core `waiting_since_ms` with the user's last message: what a wait is counted from beside its last activity. */
export function waitingSinceMs(session: GhostexSession): number | null {
  const since = Math.max(parseMs(session.attentionEnteredAt) ?? 0, parseMs(session.lastUserMessageAt) ?? 0);
  return since > 0 ? since : null;
}

/**
 * The ids of the projects the list shows: those a session keeps active, and the one holding the session open now.
 * A worktree's activity counts for its parent too, whose card can list the worktree's sessions.
 */
export function activeProjectIds(summary: GhostexMobileSummary, context: ActiveProjectsContext): Set<string> {
  const parentOf = new Map(summary.projects.map((project) => [project.projectId, project.worktreeParentProjectId]));
  const active = new Set<string>();
  const { placeOf } = homeChatsOf(summary);
  for (const session of summary.sessions) {
    const keeps =
      session.sessionId === context.focusedSessionId ||
      sessionKeepsActive(activeRuleSession(session, summary.capabilities.awaitingAnswer), context.nowMs);
    if (!keeps) continue;
    active.add(placeOf(session));
    const parent = parentOf.get(session.projectId);
    if (parent !== undefined && parent.length > 0) active.add(parent);
  }
  return active;
}

/**
 * Where a project sorts in Space order (gx-core `space_rank_of_project`): its Space's place in the row, Other after
 * every Space. `spaceNames` ranks by name instead, so another computer's copy of a synced Space sorts with this one's.
 */
export function spaceRankOfProject(
  summary: GhostexMobileSummary,
  projectId: string,
  collectionId: string | undefined,
  parentProjectId: string | undefined,
  spaceNames?: readonly string[],
): number {
  const spaces = orderedSpaces(summary.sidebarSpaces);
  const own = spaces.findIndex((space) => isSidebarSpaceProject({ collectionId, parentProjectId, projectId, space }));
  const order = spaceNames ?? spaces.map((space) => space.name);
  if (own < 0) return order.length;
  const named = order.findIndex((name) => name.trim().toLowerCase() === spaces[own]!.name.trim().toLowerCase());
  return named < 0 ? order.length : named;
}

/**
 * The summary the drawer renders for Active projects: the active projects alone, in Space order, with no collection
 * folding them (the list is flat), and their sessions. GBots belong to no Space, so they are left out.
 */
export function filterSummaryForActiveProjects(
  whole: GhostexMobileSummary,
  context: ActiveProjectsContext,
  collectionOf: (projectId: string) => string | undefined,
  spaceNames?: readonly string[],
): GhostexMobileSummary {
  const autopilotProjects = whole.projects.filter(isAutopilotProject);
  const autopilotIds = new Set(autopilotProjects.map((project) => project.projectId));
  const autopilotSessions =
    autopilotIds.size > 0 ? whole.sessions.filter((session) => autopilotIds.has(session.projectId)) : [];
  const summary = withoutGbots(whole);
  const active = activeProjectIds(summary, context);
  const homeProject = summary.projects.find((project) => project.isHome === true);
  if (
    homeProject !== undefined &&
    autopilotSessions.some(
      (session) =>
        session.sessionId === context.focusedSessionId ||
        sessionKeepsActive(activeRuleSession(session, whole.capabilities.awaitingAnswer), context.nowMs),
    )
  ) {
    active.add(homeProject.projectId);
  }
  const kept = summary.projects.filter((project) => active.has(project.projectId));
  // The list's own project order (the desktop's), then stably by Space.
  const base = [
    ...(summary.workspaceGroups?.projectOrder ?? []).filter((projectId) => active.has(projectId)),
    ...kept.map((project) => project.projectId),
  ].filter((projectId, index, all) => all.indexOf(projectId) === index);
  const projectById = new Map(kept.map((project) => [project.projectId, project]));
  const rank = (projectId: string): number => {
    const project = projectById.get(projectId);
    const parent = project?.worktreeParentProjectId ?? '';
    return spaceRankOfProject(
      summary,
      projectId,
      collectionOf(projectId),
      parent.length > 0 ? parent : undefined,
      spaceNames,
    );
  };
  const order = base
    .map((projectId, index) => ({ projectId, index, rank: rank(projectId) }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map((entry) => entry.projectId);
  const keptIds = new Set(order);
  const homeChats = homeChatsOf(summary);
  const includeAutopilot = homeProject !== undefined && keptIds.has(homeProject.projectId) && autopilotProjects.length > 0;
  return {
    ...summary,
    homeChatProjectIds: [...homeChats.projectIds],
    projects: [
      ...order.flatMap((projectId) => {
        const project = projectById.get(projectId);
        return project === undefined ? [] : [project];
      }),
      ...(includeAutopilot ? autopilotProjects : []),
    ],
    projectCollections: [],
    workspaceGroups:
      summary.workspaceGroups == null ? summary.workspaceGroups : { ...summary.workspaceGroups, projectOrder: order },
    sessions: [
      ...summary.sessions.filter((session) => keptIds.has(homeChats.placeOf(session))),
      ...(includeAutopilot ? autopilotSessions : []),
    ],
  };
}

/**
 * The next time a session's hours run out after `nowMs` (its project may then leave the list), or `null` when none do:
 * a session that works leaves only with a new summary.
 */
export function nextActiveExpiryMs(sessions: readonly GhostexSession[], nowMs: number): number | null {
  let next: number | null = null;
  for (const session of sessions) {
    // Its computer may or may not say that a question card is open, and that decides which hours count.
    for (const awaitingAnswer of session.awaitingAnswer ? [true, false] : [true]) {
      const ends = activeUntilMs(activeRuleSession(session, awaitingAnswer));
      if (ends === null || ends === Infinity) continue;
      if (ends > nowMs && (next === null || ends < next)) next = ends;
    }
  }
  return next;
}
