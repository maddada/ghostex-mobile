/**
 * The Unified list's inputs from the phone's per-computer summaries: each computer's projects,
 * sessions and Spaces as its own Workspace shows them, in the terms of ./build.ts.
 */

import {
  hasQuestion,
  isChosenIcon,
  visibleSessions,
  type GhostexMobileSummary,
  type GhostexGbotsBot,
  type GhostexProjectIcon,
  type GhostexSession,
  type GhostexSummaryCapabilities,
} from '../mobileSummary';
import { CHATS_LABEL } from '../chief';
import { needsUserOnly } from '../coordinatorTree';
import { withListedGbots } from '../gbotsFilter';
import { effectiveSessionTag } from '../sessionTags';
import { waitingSinceMs } from '../../spaces/activeProjects';
import { collectionIdByProjectId, orderedSpaces } from '../../spaces/spaceFilter';
import { filterSummaryForWorkspace } from '../../workspaces/workspaceFilter';
import {
  buildUnifiedList,
  EMPTY_UNIFIED_FILTER,
  isUnifiedFilterEmpty,
  type UnifiedFilter,
  type UnifiedFilterOptions,
  type UnifiedMachineInput,
  type UnifiedSessionInput,
  type UnifiedSettings,
  type UnifiedView,
} from './build';
import type { ActionTarget } from '../grouping';
import { mergedRepoIdentities, repoIdentity } from './repo';
import { NO_UNIFIED_FOLDS, type UnifiedFolds } from './tree';

/** One computer the phone holds a summary for. */
export type UnifiedComputer = {
  machineId: string;
  label: string;
  summary: GhostexMobileSummary;
  /** The Workspace the phone shows for it, or null while it has none. */
  workspaceId: string | null;
};

function millis(value: string | undefined): number | null {
  if (value === undefined || value === '') return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function isBrowserSession(session: GhostexSession): boolean {
  return session.kind === 'browser' || session.surface === 'browser';
}

/** What a main session's hidden side chats wait on (gx-core sidebar_view/rows.rs `SideChatNeeds`). */
export type SideChatNeeds = { questions: number; awaitingAnswer: boolean; approval: boolean; sinceMs: number };

/**
 * The questions and approvals each main session's side chats wait on, by `<projectId>\n<sessionId>` of the main
 * session (gx-core rows.rs `side_chat_needs`). A side chat is not a row of the list, so its main session's row counts
 * them as its own, as the desktop's row does (CDXC:SideChats 2026-11-02 there).
 */
export function sideChatNeedsOf(
  sessions: readonly GhostexSession[],
  capabilities: GhostexSummaryCapabilities,
): Map<string, SideChatNeeds> {
  const needs = new Map<string, SideChatNeeds>();
  for (const session of sessions) {
    if (session.sideChatParentSessionId === '') continue;
    const question = hasQuestion(session.pendingQuestionCount, capabilities.awaitingAnswer && session.awaitingAnswer);
    if (!question && session.awaitingApproval !== true) continue;
    const key = `${session.projectId ?? ''}\n${session.sideChatParentSessionId}`;
    const entry = needs.get(key) ?? { questions: 0, awaitingAnswer: false, approval: false, sinceMs: 0 };
    entry.questions += session.pendingQuestionCount;
    entry.awaitingAnswer ||= session.awaitingAnswer;
    entry.approval ||= session.awaitingApproval === true;
    entry.sinceMs = Math.max(entry.sinceMs, waitingSinceMs(session) ?? 0, millis(session.lastInteractionAt) ?? 0);
    needs.set(key, entry);
  }
  return needs;
}

/**
 * A session in the builder's terms, read by its computer's capabilities, keeping the phone's own record beside it;
 * `sideChats` is what its hidden side chats wait on, counted as its own.
 */
export function unifiedSessionInput(
  session: GhostexSession,
  capabilities: GhostexSummaryCapabilities,
  sideChats: SideChatNeeds | undefined = undefined,
): UnifiedSessionInput & { source: GhostexSession } {
  if (sideChats !== undefined) return readSession(session, capabilities, sideChats);
  // A session keeps its object while nothing of it changes (inventory/keepUnchanged.ts), and with it what was read here.
  const held = readSessions.get(session);
  if (held !== undefined && held.awaitingAnswer === capabilities.awaitingAnswer) return held.input;
  const input = readSession(session, capabilities, undefined);
  readSessions.set(session, { awaitingAnswer: capabilities.awaitingAnswer, input });
  return input;
}

const readSessions = new WeakMap<
  GhostexSession,
  { awaitingAnswer: boolean; input: UnifiedSessionInput & { source: GhostexSession } }
>();

function readSession(
  session: GhostexSession,
  capabilities: GhostexSummaryCapabilities,
  sideChats: SideChatNeeds | undefined,
): UnifiedSessionInput & { source: GhostexSession } {
  return {
    sessionId: session.sessionId,
    projectId: session.projectId ?? '',
    title: session.displayTitle,
    branch:
      session.gitBranch !== undefined && session.gitBranch.length > 0
        ? session.gitBranch
        : (session.work?.branch ?? ''),
    activity: session.activity,
    muted: session.muted,
    awaitingApproval: session.awaitingApproval === true || sideChats?.approval === true,
    hasQuestion: hasQuestion(
      session.pendingQuestionCount + (sideChats?.questions ?? 0),
      capabilities.awaitingAnswer && (session.awaitingAnswer || sideChats?.awaitingAnswer === true),
    ),
    modelSelectionFailed: session.modelSelectionFailed === true,
    // The desktop counts a program's `error` as Failed only once its turn is over (gx-core rows.rs).
    programStatusFailed: session.programStatusFailed === true && session.activity === 'attention',
    hasBackgroundWork: (session.backgroundWorkDetectedAt ?? '') !== '',
    attentionKind: session.attentionKind,
    attentionHandoverNeedsYou: session.attentionHandoverNeedsYou,
    sessionTag: effectiveSessionTag(session),
    isPinned: session.isPinned === true,
    isParked: session.isParked === true,
    isDraft: session.isDraft === true,
    isBrowser: isBrowserSession(session),
    coordinatorProjectId: session.coordinatorProjectId,
    coordinatorSessionId: session.coordinatorSessionId,
    leadProjectId: session.leadProjectId,
    leadSessionId: session.leadSessionId,
    isLead: session.isLead,
    isSubworker: session.isSubworker,
    startedByCoordinator: session.startedByCoordinator,
    isChief: session.isChief,
    lastUserMessageAt: session.lastUserMessageAt,
    threadState: session.coordinatorThreadState,
    attentionNeedsInput: session.attentionKind === 'needsInput',
    finishedTurnHeld: session.finishedTurnHeld,
    isCoordinator: session.isCoordinator,
    stuck: session.stuckSince.length > 0,
    needsUserOnly: needsUserOnly(session) || sideChats?.approval === true,
    quotaWaitState: session.quotaWaitState,
    quotaResetsAt: session.quotaResetsAt,
    globalRef: session.globalRef,
    remoteThreads: session.coordinatorRemoteThreads,
    createdMs: millis(session.createdAt),
    lastInteractionMs: millis(session.lastInteractionAt),
    waitingSinceMs: Math.max(waitingSinceMs(session) ?? 0, sideChats?.sinceMs ?? 0) || null,
    workingStartedMs: millis(session.workingStartedAt),
    snoozedUntilMs: millis(session.snoozedUntil),
    sidebarOrder: session.sidebarOrder,
    work: session.work,
    source: session,
  };
}

/**
 * One computer's builder input. `alone` is a phone holding just this computer: like the
 * desktop's own computer, its cards then carry no computer name.
 */
export function unifiedMachineInput(computer: UnifiedComputer, alone: boolean): UnifiedMachineInput<GhostexSession> {
  // The list, its filter's choices, its icons and its menus each read every computer, all from the same summary.
  let held = machineInputs.get(computer.summary);
  if (held === undefined) machineInputs.set(computer.summary, (held = new Map()));
  const key = JSON.stringify([computer.machineId, computer.label, computer.workspaceId, alone]);
  let input = held.get(key);
  if (input === undefined) held.set(key, (input = readMachine(computer, alone)));
  return input;
}

const machineInputs = new WeakMap<GhostexMobileSummary, Map<string, UnifiedMachineInput<GhostexSession>>>();

function readMachine(computer: UnifiedComputer, alone: boolean): UnifiedMachineInput<GhostexSession> {
  const summary = withListedGbots(
    computer.workspaceId === null
      ? computer.summary
      : filterSummaryForWorkspace(computer.summary, computer.workspaceId),
  );
  // Before the side chats are hidden, what they wait on goes to their main sessions' rows.
  const sideChats = sideChatNeedsOf(summary.sessions, summary.capabilities);
  const collections = collectionIdByProjectId(summary);
  const pathById = new Map(summary.projects.map((project) => [project.projectId, project.path ?? '']));
  const spaces = orderedSpaces(summary.sidebarSpaces);
  return {
    machine: computer.machineId,
    isLocal: alone,
    label: computer.label,
    spaces:
      spaces.length === 0
        ? null
        : spaces.map((space) => ({
            spaceId: space.spaceId,
            name: space.name,
            memberProjectIds: space.memberProjectIds,
            memberCollectionIds: space.memberCollectionIds,
          })),
    // The computer's Active projects switch (src/spaces/activeProjects.ts), which the filter's star follows.
    activeProjects: summary.sidebarActiveProjects !== false,
    projects: summary.projects.map((project) => {
      const parent = project.worktreeParentProjectId;
      return {
        projectId: project.projectId,
        title: project.name ?? '',
        ...(project.isNoProject === true ? { listLabel: CHATS_LABEL } : {}),
        ...(project.gbotsBot === undefined ? {} : { listLabel: project.gbotsBot.name, isGbot: true, gbot: project.gbotsBot }),
        path: project.path ?? '',
        gitRemoteOriginUrl: project.gitRemoteOriginUrl ?? null,
        gitWorkTree: project.gitWorkTree,
        worktreeParentPath: parent === '' ? null : (pathById.get(parent) ?? null),
        worktreeBranch: project.worktree?.branch ?? null,
        parentProjectId: parent === '' ? null : parent,
        collectionId: collections.get(project.projectId) ?? null,
        repos: project.repos,
        isHome: project.isHome,
        isHelpHome: project.isHelpHome,
        isNoProject: project.isNoProject,
      };
    }),
    sessions: visibleSessions(summary.sessions).map((session) =>
      unifiedSessionInput(
        session,
        summary.capabilities,
        sideChats.get(`${session.projectId ?? ''}\n${session.sessionId}`),
      ),
    ),
  };
}

/** Each computer's projects, and the repository of each of them as the list groups it. */
function repositoriesOf(computers: readonly UnifiedComputer[]) {
  const inputs = computers.map((computer) => unifiedMachineInput(computer, false));
  const identities = mergedRepoIdentities(
    inputs.map((input) =>
      input.projects.map((project) =>
        repoIdentity(project.gitRemoteOriginUrl, project.path, project.worktreeParentPath, project.title),
      ),
    ),
  );
  return { inputs, identities };
}

/** What a card draws before its project's name: the project's icon, or a GBot's face. */
export type RepoIcon = GhostexProjectIcon | { bot: GhostexGbotsBot };

/**
 * The icon each repository's cards draw, by repository key, ranked as the desktop does (`RepoIcons` in
 * packages/gx-core/src/unified_sidebar/repo_icon.rs): one the user chose, then a logo found in its folder; of each kind
 * the main checkout's before a worktree's, then the selected computer's. Among found logos a picture the list carries
 * comes before a ref that may not resolve, whose row repaints once the picture arrives (src/inventory/projectIcons.ts).
 * A GBot's folder has its face, which counts as chosen.
 */
export function repoIcons(
  computers: readonly UnifiedComputer[],
  selectedMachineId: string | null,
): Map<string, RepoIcon> {
  const { inputs, identities } = repositoriesOf(computers);
  const picks = new Map<string, { rank: number; icon: RepoIcon }>();
  for (const [index, input] of inputs.entries()) {
    const own = new Map(computers[index]!.summary.projects.map((project) => [project.projectId, project]));
    for (const [projectIndex, { projectId, parentProjectId, title }] of input.projects.entries()) {
      const project = own.get(projectId);
      if (project === undefined) continue;
      const { icon: stored, gbotsBot: bot } = project;
      // The project's own letter, not the first one of the repository's name.
      const icon = stored.letter && stored.letterOf === undefined ? { ...stored, letterOf: title } : stored;
      const found = icon.discoveredIconDataUrl.length > 0 ? 4 : icon.discoveredIconRef.length > 0 ? 8 : null;
      const kind = bot !== undefined || isChosenIcon(icon) ? 0 : found;
      if (kind === null) continue;
      const { key } = identities[index]![projectIndex]!;
      const rank = kind + (parentProjectId === null ? 0 : 2) + (input.machine === selectedMachineId ? 0 : 1);
      const pick = picks.get(key);
      if (pick === undefined || rank < pick.rank) picks.set(key, { rank, icon: bot === undefined ? icon : { bot } });
    }
  }
  return new Map([...picks].map(([key, { icon }]) => [key, icon]));
}

/**
 * The project Close Project closes under each repository's header, by repository key: the one whose menu the desktop's
 * header opens (`repo_menu_groups` in apps/desktop/src/app/gx_store/unified_sidebar.rs), so the selected computer's
 * before another's, then the main checkout before a worktree. A repository is left out when that project never closes: a
 * worktree, No project or Ghostex AI's. Not `unifiedProjectChoices`, which takes a worktree whose main project is not in
 * the list for a main checkout.
 */
export function closableProjects(
  computers: readonly UnifiedComputer[],
  selectedMachineId: string | null,
): Map<string, ActionTarget> {
  const { inputs, identities } = repositoriesOf(computers);
  const picks = new Map<string, { rank: number; target: ActionTarget; closes: boolean }>();
  // `inputs` and `identities` follow `computers` and their projects one to one, so every index below has its entry.
  for (const [index, input] of inputs.entries()) {
    const own = new Map(computers[index]!.summary.projects.map((project) => [project.projectId, project]));
    for (const [projectIndex, { projectId, parentProjectId }] of input.projects.entries()) {
      const { key } = identities[index]![projectIndex]!;
      const isWorktree = parentProjectId !== null;
      const rank = (input.machine === selectedMachineId ? 0 : 2) + (isWorktree ? 1 : 0);
      const pick = picks.get(key);
      if (pick !== undefined && pick.rank <= rank) continue;
      const project = own.get(projectId);
      const closes = projectId.length > 0 && !isWorktree && project?.isNoProject !== true && project?.isHome !== true;
      picks.set(key, { rank, target: { machineId: input.machine, projectId }, closes });
    }
  }
  return new Map([...picks].flatMap(([key, { target, closes }]) => (closes ? [[key, target] as const] : [])));
}

/** The filter without picks its options no longer offer (a computer gone, a Space deleted). */
export function filterWithinOptions(filter: UnifiedFilter, options: UnifiedFilterOptions): UnifiedFilter {
  const within = (picked: string[], offered: { key: string }[]) =>
    picked.filter((key) => offered.some((option) => option.key === key));
  return {
    repos: within(filter.repos, options.repos),
    machines: within(filter.machines, options.machines),
    spaces: within(filter.spaces, options.spaces),
    query: filter.query ?? '',
  };
}

/** The Unified list of every computer the phone holds a summary for. */
export function unifiedListOf(
  computers: UnifiedComputer[],
  settings: UnifiedSettings,
  filter: UnifiedFilter,
  nowMs: number,
  folds: UnifiedFolds = NO_UNIFIED_FOLDS,
  /** The session the phone has open, `machineId` and `sessionId`: never tucked behind an older-threads row. */
  focused: { machineId: string; sessionId: string } | null = null,
): UnifiedView<GhostexSession> & { filter: UnifiedFilter } {
  const inputs = computers.map((computer) => {
    const input = unifiedMachineInput(computer, computers.length === 1);
    if (focused === null || focused.machineId !== computer.machineId) return input;
    return {
      ...input,
      sessions: input.sessions.map((session) =>
        session.sessionId === focused.sessionId ? { ...session, isFocused: true } : session,
      ),
    };
  });
  // The options do not depend on the filter, so a pick they no longer offer is let go first.
  const everything = buildUnifiedList(inputs, settings, EMPTY_UNIFIED_FILTER, nowMs, folds);
  const kept = filterWithinOptions(filter, everything.options);
  const view =
    isUnifiedFilterEmpty(kept) && (kept.query ?? '').trim().length === 0
      ? everything
      : buildUnifiedList(inputs, settings, kept, nowMs, folds);
  return { ...view, filter: kept };
}
