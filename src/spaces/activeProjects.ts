/**
 * Active projects: the star chip first in the Space row, a view that lists the projects being worked on from every
 * Space of every connected computer in one list, as the desktop's star does.
 *
 * CDXC:Spaces 2026-12-30 SEE-ALSO: the three DECISIONs in packages/gx-core/src/sidebar_view/active_projects.rs, which
 * this mirrors rule for rule. A session keeps its project while it works, or waits for nothing and still runs something
 * in the background, for 24 hours from when it began to wait on the user (approval, question, attention) or was last
 * used, and for 8 hours after it was used. That project is the one the list draws it in, so a project with nothing to
 * open is never listed: a coordinator's thread counts for its coordinator's, and for the one it works in only while it
 * works or once the user wrote in it (`activeProjectEnds`). What Ghostex AI started on any computer counts like the
 * user's own chats, and so does an agent's chat that asks the user something with no coordinator listed. Agents' folders
 * (`isAgentsFolder`) count only for a chat the user wrote in, each chat by the folder it is in. The project of the session open now always stays. The list is flat, in the Space row's order and
 * each Space's own project order, with every session of a project. The computer's `sidebarActiveProjects` switch
 * (Settings > Sidebar, on by default) shows or hides the star; a long press on it turns that
 * switch off on the computer.
 */

import { isAutopilotProject, withoutGbots } from '../contract/gbotsFilter';
import { needsUserOnly } from '../contract/coordinatorTree';
import { showsBackgroundWork } from '../contract/grouping';
import { homeChatsOf } from '../contract/homeChats';
import {
  hasQuestion,
  visibleSessions,
  type GhostexMobileSummary,
  type GhostexSession,
} from '../contract/mobileSummary';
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
  /** Waits on something only the user can fix (coordinatorTree.ts `needsUserOnly`). */
  needsUserOnly?: boolean;
  hasBackgroundWork: boolean;
  lastInteractionMs: number | null;
  /** The newest of when its attention began, when the user last wrote to it and what its waiting side chats did. */
  waitingSinceMs?: number | null;
  isBrowser?: boolean;
};

/** Who a session belongs to, as the rule reads it: the drawer's sessions and the Unified list's both have it. */
export type ActiveRuleLinks = {
  sessionId: string;
  projectId?: string;
  coordinatorProjectId?: string;
  coordinatorSessionId?: string;
  leadProjectId?: string;
  leadSessionId?: string;
  isCoordinator?: boolean;
  isLead?: boolean;
  isSubworker?: boolean;
  isChief?: boolean;
  startedByCoordinator?: boolean;
  /** When the user last wrote in it (ISO); absent when they never did. */
  lastUserMessageAt?: string;
  globalRef?: string;
  /** The folder of its own copy of the project, in a list merged from several computers (mergedComputers.ts). */
  ownProjectPath?: string;
};

export type ActiveRuleProject = {
  projectId: string;
  path?: string;
  /** Its parent project, on a worktree. */
  worktreeParentProjectId?: string | null;
  isHome?: boolean;
  isHelpHome?: boolean;
  isNoProject?: boolean;
};

/** Where the list is drawn from: the clock it is read at and the session open now (`<sessionId>`), if any. */
export type ActiveProjectsContext = {
  nowMs: number;
  focusedSessionId: string | null;
  /** `ghostexAiRefs` of every computer, for one computer's summary by itself; a merged one links those chats. */
  askedRefs?: ReadonlySet<string>;
};

/** The `globalRef`s of the chats a Ghostex AI has on another computer, whose own rows don't name it (gx-core `asked_elsewhere`). */
export function ghostexAiRefs(
  sessions: Iterable<{ isChief?: boolean; threads?: readonly { globalRef: string }[] }>,
): Set<string> {
  const refs = new Set<string>();
  for (const session of sessions) {
    if (session.isChief !== true) continue;
    for (const thread of session.threads ?? []) if (thread.globalRef.length > 0) refs.add(thread.globalRef);
  }
  return refs;
}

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
    isBrowser: session.kind === 'browser' || session.surface === 'browser',
    activity: session.activity,
    awaitingApproval: session.awaitingApproval,
    hasQuestion: hasQuestion(session.pendingQuestionCount, awaitingAnswer && session.awaitingAnswer),
    needsUserOnly: needsUserOnly(session),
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

/** The longest chain of openers a thread follows to its coordinator (gx-core `MAX_CHAIN`). */
const MAX_CHAIN = 4;

const rowKey = (projectId: string | undefined, sessionId: string): string => `${projectId ?? ''}\n${sessionId}`;

/** gx-core `coordinator_parent` of a session that stands under it: not one that is only linked to a lead. */
function openerKey(session: ActiveRuleLinks): string | null {
  if ((session.coordinatorSessionId ?? '') !== '') return rowKey(session.coordinatorProjectId, session.coordinatorSessionId!);
  if (session.isSubworker === true && (session.leadSessionId ?? '') !== '') {
    return rowKey(session.leadProjectId, session.leadSessionId!);
  }
  return null;
}

/** gx-core `is_agents_folder`: a folder agents or Ghostex keep their own files in, which nobody works in by hand. */
export function isAgentsFolder(path: string): boolean {
  const parts = path.split(/[\\/]/).filter((part) => part.length > 0);
  if (parts.includes('agent-work')) return true;
  const agent = parts.findIndex((part) => part.startsWith('claude-'));
  if (agent >= 0 && parts.includes('scratchpad', agent)) return true;
  return parts.some((part, at) => {
    if (part !== 'ghostex') return false;
    const folder = parts[at - 1];
    if (folder === '.cache' || folder === '.config') return true;
    return (folder === 'share' || folder === 'state') && parts[at - 2] === '.local';
  });
}

/** The project whose list draws each session: its coordinator's for a thread, else `placeOf` it. */
export function drawnProjectsOf<S extends ActiveRuleLinks>(
  sessions: readonly S[],
  placeOf: (session: S) => string,
): (session: S) => { projectId: string; led: boolean; top: S } {
  const byKey = new Map(sessions.map((session) => [rowKey(session.projectId, session.sessionId), session]));
  return (session) => {
    let top = session;
    for (let step = 0; step < MAX_CHAIN; step += 1) {
      const key = openerKey(top);
      const opener = key === null ? undefined : byKey.get(key);
      // Ghostex AI's threads stay in the project they work in.
      if (opener === undefined || opener.isChief === true || !(opener.isCoordinator || opener.isLead)) break;
      top = opener;
    }
    return { projectId: placeOf(top), led: top !== session, top };
  };
}

/**
 * gx-core `active_projects`: the ids of the projects that are active at `nowMs`, each with when time alone ends it
 * (`Infinity` for none). `isListed` says whether the list shows a session at all, which a side chat is not.
 */
export function activeProjectEnds<S extends ActiveRuleLinks>(input: {
  projects: readonly ActiveRuleProject[];
  sessions: readonly S[];
  placeOf: (session: S) => string;
  isListed: (session: S) => boolean;
  ruleOf: (session: S) => ActiveRuleSession;
  nowMs: number;
  askedRefs?: ReadonlySet<string>;
}): Map<string, number> {
  const { projects, sessions, placeOf, isListed, ruleOf, nowMs, askedRefs } = input;
  const projectById = new Map(projects.map((project) => [project.projectId, project]));
  // Each chat by the folder it is in: one entry can hold the user's folder and agents' clones. A worktree counts as the
  // project it belongs to, wherever agents put its folder.
  const inAgentsFolder = (session: S): boolean => {
    const project = projectById.get(session.projectId ?? '');
    if (project?.isHome === true || project?.isHelpHome === true || project?.isNoProject === true) return false;
    const parentId = project?.worktreeParentProjectId ?? '';
    const listed = parentId === '' ? project : projectById.get(parentId);
    return isAgentsFolder(session.ownProjectPath ?? listed?.path ?? '');
  };
  const chiefs = new Set(
    sessions.filter((session) => session.isChief === true).map((session) => rowKey(session.projectId, session.sessionId)),
  );
  const drawnIn = drawnProjectsOf(sessions, placeOf);
  const withChats = new Set<string>();
  const found: [projectId: string, ends: number][] = [];
  for (const session of sessions) {
    const rule = ruleOf(session);
    if (rule.isBrowser === true) continue;
    const drawn = drawnIn(session);
    if (isListed(session)) withChats.add(drawn.projectId);
    const wrote = parseMs(session.lastUserMessageAt) !== null;
    const until = activeUntilMs(rule);
    const asAny = until !== null && until > nowMs ? until : null;
    const asAgents = wrote ? asAny : rule.activity === 'working' ? asAny : null;
    const opener = openerKey(session);
    const own =
      opener === null
        ? session.isCoordinator === true || !(session.startedByCoordinator === true || session.isSubworker === true)
        : chiefs.has(opener);
    const asked = (session.globalRef ?? '') !== '' && askedRefs?.has(session.globalRef!) === true;
    // With no coordinator in the list to show the wait, only its own project can.
    const asks = rule.needsUserOnly === true || rule.hasQuestion;
    const ends = own || asked || drawn.led || asks ? asAny : asAgents;
    if (ends !== null && (wrote || !inAgentsFolder(drawn.top))) found.push([drawn.projectId, ends]);
    const worksIn = placeOf(session);
    if (drawn.led && asAgents !== null && worksIn !== drawn.projectId && (wrote || !inAgentsFolder(session))) {
      found.push([worksIn, asAgents]);
    }
  }
  const active = new Map<string, number>();
  for (const [projectId, ends] of found) {
    if (withChats.has(projectId)) active.set(projectId, Math.max(ends, active.get(projectId) ?? 0));
  }
  return active;
}

/**
 * The ids of the projects the list shows: those a session keeps active, and the one holding the session open now.
 * A worktree's activity counts for its parent too, whose card can list the worktree's sessions.
 */
export function activeProjectIds(summary: GhostexMobileSummary, context: ActiveProjectsContext): Set<string> {
  const { placeOf, onlyInEarlierChats } = homeChatsOf(summary);
  const listed = new Set(visibleSessions(summary.sessions).filter((session) => !onlyInEarlierChats(session)));
  const ends = activeProjectEnds({
    projects: summary.projects,
    sessions: summary.sessions,
    placeOf,
    isListed: (session) => listed.has(session),
    ruleOf: (session) => activeRuleSession(session, summary.capabilities.awaitingAnswer),
    nowMs: context.nowMs,
    askedRefs: context.askedRefs,
  });
  const active = new Set(ends.keys());
  const open = summary.sessions.find((session) => session.sessionId === context.focusedSessionId);
  if (open !== undefined) active.add(drawnProjectsOf(summary.sessions, placeOf)(open).projectId);
  const parentOf = new Map(summary.projects.map((project) => [project.projectId, project.worktreeParentProjectId]));
  for (const projectId of [...active]) {
    const parent = parentOf.get(projectId);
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
  const drawnIn = drawnProjectsOf(summary.sessions, homeChats.placeOf);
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
      // By the project that draws them, so a coordinator keeps its threads that work in a project the list leaves out.
      ...summary.sessions.filter((session) => keptIds.has(drawnIn(session).projectId)),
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
