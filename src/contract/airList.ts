/**
 * What the phone's Gx Air list shows: each project with its coordinators and the user's own sessions, from the same
 * summaries the Sessions list draws. Free of React Native.
 *
 * CDXC:GxAir 2026-12-26 SEE-ALSO: packages/gx-air-core/src/list.rs in the main repo, the desktop's same rules, where the
 * user's words are: workers are never in it, and a project nobody wrote to for three days goes under Archived by itself.
 */

import { projectListSummary } from './sideChatNeeds';
import { isComputersMain } from './oneMainCoordinator';
import { CHIEF_LABEL } from './chief';
import { isHiddenProject } from './gbotsFilter';
import { buildDrawerItems, type ProjectHeaderItem, type SessionItem } from './grouping';
import {
  displayStatus,
  hasQuestion,
  isCoordinatorWorker,
  isLeftOutOfSearch,
  visibleSessions,
  type GhostexMobileSummary,
  type GhostexSession,
  type GhostexSummaryCapabilities,
} from './mobileSummary';

const DAY_MS = 24 * 60 * 60 * 1000;
const ARCHIVE_AFTER_DAYS = 3;

/** The one dot of a row, the most urgent first. */
export type AirDot = 'needsYou' | 'new' | 'working';
const URGENCY: readonly AirDot[] = ['needsYou', 'new', 'working'];

export type AirChat = {
  key: string;
  title: string;
  dot: AirDot | null;
  lastAtMs: number | null;
  lastMessage: string | null;
  /** The Sessions list's own row of it, which its menu and its opening take. */
  item: SessionItem;
};

export type AirProject = {
  key: string;
  machineId: string;
  title: string;
  /** The project's id as every computer knows it, which its ghost is picked by. */
  faceId: string;
  ghostColor: string;
  header: ProjectHeaderItem;
  /** The coordinator a tap on the project opens. */
  main: AirChat | null;
  coordinators: AirChat[];
  /** The newest first. */
  sessions: AirChat[];
  dot: AirDot | null;
  lastAtMs: number | null;
  /** The computer it is on, when that one is not connected. */
  outOfReach: string | null;
};

export type AirList = {
  projects: AirProject[];
  archived: AirProject[];
};

export type AirSource = {
  machineId: string;
  machineName: string;
  connected: boolean;
  summary: GhostexMobileSummary;
};

export function airDot(session: GhostexSession, capabilities: GhostexSummaryCapabilities): AirDot | null {
  const asks = hasQuestion(session.pendingQuestionCount, capabilities.awaitingAnswer && session.awaitingAnswer);
  if (session.awaitingApproval || asks) return 'needsYou';
  if (session.activity === 'attention' && !session.attentionAcknowledged) return 'new';
  const failed =
    session.programStatusFailed || session.modelSelectionFailed === true || (session.blockedSince ?? '').length > 0;
  if (failed) return 'needsYou';
  return displayStatus(session) === 'working' ? 'working' : null;
}

export function mostUrgent(dots: readonly (AirDot | null)[]): AirDot | null {
  return URGENCY.find((dot) => dots.includes(dot)) ?? null;
}

function timeOf(value: string | undefined): number | null {
  const at = Date.parse(value ?? '');
  return Number.isNaN(at) ? null : at;
}

function latest(times: readonly (number | null)[]): number | null {
  const known = times.filter((at): at is number => at !== null);
  return known.length === 0 ? null : Math.max(...known);
}

const newestFirst = (a: AirChat, b: AirChat): number => (b.lastAtMs ?? 0) - (a.lastAtMs ?? 0);

/** `gxAirArchiveAfter`: a number of days, or `never` (null). */
export function airArchiveAfterDays(setting: unknown): number | null {
  if (setting === 'never') return null;
  const days = typeof setting === 'string' ? Number.parseInt(setting, 10) : Number.NaN;
  return days > 0 ? days : ARCHIVE_AFTER_DAYS;
}

function airChat(
  { machineId, summary }: Pick<AirSource, 'machineId' | 'summary'>,
  session: GhostexSession,
  project: { key: string; title: string; path: string },
): AirChat {
  return {
    key: `${machineId}:${session.sessionId}`,
    title: session.displayTitle,
    dot: airDot(session, summary.capabilities),
    lastAtMs: session.lastMessage?.at ?? timeOf(session.lastInteractionAt) ?? timeOf(session.createdAt),
    lastMessage: session.lastMessage?.text ?? null,
    item: {
      type: 'SESSION',
      key: `air:${machineId}:${session.sessionId}`,
      machineId,
      projectKey: project.key,
      projectId: session.projectId,
      groupId: '',
      projectTitle: project.title,
      projectPath: project.path,
      session,
      capabilities: summary.capabilities,
    },
  };
}

/** Ghostex AI's older chats that are still awake on a computer, the newest first; those that sleep are in Earlier Chats. */
export function earlierAiChats(source: Pick<AirSource, 'machineId' | 'summary'>): AirChat[] {
  return visibleSessions(projectListSummary(source.summary).sessions)
    .filter((session) => session.chiefEarlier === true && !session.isChief && !session.isSleeping)
    .map((session) =>
      airChat(source, session, { key: `id:${session.projectId}`, title: CHIEF_LABEL, path: session.projectPath }),
    )
    .sort(newestFirst);
}

/** One computer's projects in the Sessions list's own order, each with its header there. */
function headersOf(source: AirSource): ProjectHeaderItem[] {
  const { summary } = source;
  const items = buildDrawerItems({
    machineId: source.machineId,
    summary: { ...summary, sessions: [], mergeRepositoryCopies: false },
    expandedProjectKeys: new Set(),
    expandedCollectionIds: new Set(summary.projectCollections.map((collection) => collection.collectionId)),
    expandedGroupKeys: new Set(),
    collapsedSessionKindKeys: new Set(),
  });
  return items.filter(
    (item): item is ProjectHeaderItem =>
      item.type === 'PROJECT_HEADER' && item.isHome !== true && item.isNoProject !== true,
  );
}

/**
 * `selectedSessionKey`: the project of the open chat (`AirProject.key`), which stays where it is until the user leaves it.
 * `archiveAfterDays`: null archives nothing.
 */
export function buildAirList(
  sources: readonly AirSource[],
  options: { nowMs: number; selectedSessionKey: string | null; archiveAfterDays: number | null },
): AirList {
  const list: AirList = { projects: [], archived: [] };
  for (const source of sources) {
    const { machineId, summary } = source;
    const projects = new Map(summary.projects.map((project) => [project.projectId, project]));
    // A worktree's chats are listed under its project.
    const homeOf = (projectId: string): string => {
      const parent = projects.get(projectId)?.worktreeParentProjectId ?? '';
      return parent.length > 0 && projects.has(parent) ? parent : projectId;
    };
    const sessionsOf = new Map<string, GhostexSession[]>();
    for (const session of visibleSessions(projectListSummary(summary).sessions)) {
      const home = homeOf(session.projectId);
      const known = sessionsOf.get(home);
      if (known === undefined) sessionsOf.set(home, [session]);
      else known.push(session);
    }
    for (const header of headersOf(source)) {
      const project = projects.get(header.projectId);
      if (project === undefined || isHiddenProject(project) || homeOf(header.projectId) !== header.projectId) continue;
      const own = (sessionsOf.get(header.projectId) ?? []).filter(
        (session) =>
          !session.isChief &&
          session.isDraft !== true &&
          session.surface !== 'browser' &&
          session.kind !== 'browser' &&
          !isCoordinatorWorker(session),
      );
      const chat = (session: GhostexSession): AirChat =>
        airChat(source, session, { key: header.projectKey, title: header.title, path: header.projectPath });
      // Each computer's copy of a project is a project of its own here.
      const mainSession = own.find((session) => isComputersMain(session));
      const coordinators = own.filter((session) => session.isCoordinator && session !== mainSession);
      const sessions = own.filter((session) => !session.isCoordinator && !isLeftOutOfSearch(session));
      const air: AirProject = {
        key: `${machineId}:${header.projectId}`,
        machineId,
        title: header.title,
        faceId: `combined-project:${header.projectId}`,
        ghostColor: project.ghostColor ?? '',
        header,
        main: mainSession === undefined ? null : chat(mainSession),
        coordinators: coordinators.map(chat).sort(newestFirst),
        sessions: sessions.map(chat).sort(newestFirst),
        dot: null,
        lastAtMs: null,
        outOfReach: source.connected ? null : source.machineName,
      };
      const chats = airChats(air);
      air.dot = mostUrgent(chats.map((entry) => entry.dot));
      air.lastAtMs = latest(chats.map((entry) => entry.lastAtMs));
      const held =
        air.dot !== null ||
        own.some((session) => session.isPinned || session.backgroundWorkDetectedAt.length > 0) ||
        chats.some((entry) => entry.key === options.selectedSessionKey);
      // An older chat may not know when the user wrote last; its last activity stands in.
      const wrote = latest(
        own.map((session) => timeOf(session.lastUserMessageAt) ?? timeOf(session.lastInteractionAt)),
      );
      const quiet =
        !held &&
        options.archiveAfterDays !== null &&
        // A project without a chat is new or empty: it stays where the user put it.
        wrote !== null &&
        wrote + options.archiveAfterDays * DAY_MS <= options.nowMs;
      (quiet ? list.archived : list.projects).push(air);
    }
  }
  list.archived.sort((a, b) => (b.lastAtMs ?? 0) - (a.lastAtMs ?? 0));
  return list;
}

/** Every chat of a project the list knows, its main coordinator first. */
export function airChats(project: AirProject): AirChat[] {
  return [...(project.main === null ? [] : [project.main]), ...project.coordinators, ...project.sessions];
}

/** The chat a tap on the project opens: its main coordinator, else its newest chat. */
export function airOpens(project: AirProject): AirChat | null {
  return project.main ?? project.coordinators[0] ?? project.sessions[0] ?? null;
}

/** The line under a project's name: what its chat said last, else that chat's own name. */
export function airLine(project: AirProject): string | null {
  const opens = airOpens(project);
  if (opens === null) return null;
  return opens.lastMessage ?? (opens.title.length > 0 && opens.title !== project.title ? opens.title : null);
}

/** Whose chat this is, for its header; null for a chat in no project of the list. */
export function airChatOwner(list: AirList, sessionKey: string): { project: AirProject; chat: AirChat } | null {
  for (const project of [...list.projects, ...list.archived]) {
    const chat = airChats(project).find((entry) => entry.key === sessionKey);
    if (chat !== undefined) return { project, chat };
  }
  return null;
}
