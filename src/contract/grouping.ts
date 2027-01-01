/**
 * Drawer item builder: turns a normalized mobile summary plus collapse state
 * into the flat, typed item list the sessions drawer renders.
 * Source of truth: docs/specs/sessions-drawer.md §§2-3, mirrored from the
 * Android reference implementation (GhostexDrawerItem.buildItems).
 */

import type { ListedComputer } from '../components/sessions/shownComputers';
import { CHATS_LABEL } from './chief';
import type { GhostexAiStatus } from './ghostexAiElsewhere';
import { folderProblemOf, type FolderProblemView } from './folderProblem';
import { SessionCopy } from '../copy';
import {
  coordinatorBadges,
  crewBadgeOf,
  coordinatorRowKey,
  isWorker,
  needsUserOnly,
  ownRowKeys,
  nestCoordinatorThreads,
  showsWorkerWorkingDot,
  staysUnderCoordinator,
  parentKey as threadParentKey,
  type CoordinatorBadge,
  type RowNesting,
} from './coordinatorTree';
import { amongProjects, placesOf, standsAtHome } from '../spaces/homeSpace';
import { isAutopilotProject, withListedGbots } from './gbotsFilter';
import { homeChatsOf } from './homeChats';
import { isNewSidebarSession, isSidebarDraftSectionSession } from './sessionDrafts';
import {
  displayStatus,
  hasQuestion,
  NO_PROJECT_ICON,
  NO_SUMMARY_CAPABILITIES,
  type GhostexAgentLauncher,
  type GhostexGbotsBot,
  type GhostexMobileSummary,
  type GhostexProject,
  type GhostexProjectIcon,
  type GhostexQuickAction,
  type GhostexSession,
  type GhostexSessionGroup,
  type GhostexSummaryCapabilities,
  visibleSessions,
} from './mobileSummary';
import { folderInRepository, mergeRepoIdentities, projectRepoKey, repoIdentity } from './unified/repo';
import { compareCodePoints } from './unified/build';
import type { ProjectSessionOrder } from './mobileSummary/session';

// ---------------------------------------------------------------------------
// Item types.
// ---------------------------------------------------------------------------

/** Which drawer state a STATE_CARD stands in for; the screen picks the renderer by it. */
export type StateCardVariant = 'noMachines' | 'connecting' | 'failure' | 'empty';

export type StateCardItem = {
  type: 'STATE_CARD';
  key: string;
  title: string;
  body: string;
  /** The card's main button label; empty for none. */
  actionHint: string;
  variant: StateCardVariant;
  /** The tag filter's empty card, whose button clears the filter. */
  tagFilter?: boolean;
  /** The empty card while computers are hidden, whose button shows them all. */
  hiddenComputers?: boolean;
};

/**
 * No longer emitted: the sessions drawer shows ONE machine, chosen by the
 * machine tab strip (src/components/sessions/MachineTabs.tsx), instead of
 * stacking every machine behind collapsible headers. Kept as part of the item
 * contract; do not reintroduce the stacked layout.
 */
export type MachineHeaderItem = {
  type: 'MACHINE_HEADER';
  key: string;
  machineId: string;
  title: string;
  collapsed: boolean;
  workingCount: number;
  attentionCount: number;
  questionCount: number;
  /** Sessions waiting for approval (the red dot); never also in the attention or question counts. */
  approvalCount: number;
  backgroundWorkCount: number;
  awakeCount: number;
};

/**
 * Desktop reference-sidebar section label ("Projects" above collections +
 * project cards).
 */
export type SectionLabelItem = {
  type: 'SECTION_LABEL';
  key: string;
  machineId: string;
  section: 'projects';
  title: string;
  collapsed: boolean;
  workingCount: number;
  attentionCount: number;
  questionCount: number;
  /** Sessions waiting for approval (the red dot); never also in the attention or question counts. */
  approvalCount: number;
  backgroundWorkCount: number;
  awakeCount: number;
};

export type CollectionHeaderItem = {
  type: 'COLLECTION_HEADER';
  key: string;
  machineId: string;
  collectionId: string;
  title: string;
  /** "#rrggbb"; drives the tinted header + member rail. */
  color: string;
  collapsed: boolean;
  projectCount: number;
  /** Member projects that draw no session; known while the collection is folded and draws no cards (Hide projects without sessions). */
  projectsWithoutSessions: number;
  sessionCount: number;
  workingCount: number;
  attentionCount: number;
  questionCount: number;
  /** Sessions waiting for approval (the red dot); never also in the attention or question counts. */
  approvalCount: number;
  backgroundWorkCount: number;
  awakeCount: number;
  /** Collapsed with the open session inside: the header carries the selected card look (desktop collections.rs `active`). */
  containsActive: boolean;
};

/** Where a merged entry's header or group acts (contract/mergedComputers.ts): another computer's copy. */
export type ActionTarget = { machineId: string; projectId: string };

export type ProjectHeaderItem = {
  type: 'PROJECT_HEADER';
  key: string;
  machineId: string;
  projectKey: string;
  projectId: string;
  /**
   * In the one list of every computer: the copy its creating actions (New terminal, the agent button, the ⋯ menu)
   * go to, when it is not the list's own computer and project id. Folding stays with `machineId`.
   */
  actionTarget?: ActionTarget;
  /**
   * Set with `actionTarget`: the copy Close Project closes, the entry's first (the selected computer's when it has
   * one), as on the desktop. `actionTarget` follows the newest session, so it can be another computer's copy, whose
   * closing would leave the project in the list the user is looking at.
   */
  closeTarget?: ActionTarget;
  /** In the one list of every computer: every copy of the project, which Mute mutes together. */
  everyCopy?: ActionTarget[];
  /** In the one list of every computer: the computers whose copies the entry holds, when more than one. */
  machineIds?: string[];
  /** Those of them the list shows, for its menu's Computers and the "2 of 3" after its name. */
  computers?: (ListedComputer & { projectId: string })[];
  /** In the one list of every computer: the computers its chats run on; absent without chats. */
  chatsOn?: string[];
  /** The home project: drawn as Ghostex AI's one row (`chiefRow`), with no header of its own. */
  isHome?: boolean;
  /** The No project project: titled Chats, with the message icon and a menu of its own. */
  isNoProject?: boolean;
  /** The GBot this is the heading of: its face in the project's tile, and a tap opens its main chat. */
  gbot?: GhostexGbotsBot;
  /** Muted, by itself or with its Space: dimmed, with a crossed bell. */
  muted?: boolean;
  /** On the home project's header: Ghostex AI's one row, on the computer it stands for (drawerModel.ts `withOneChiefRow`). */
  chiefRow?: {
    machineId: string;
    /** `null` before its first open. */
    item: SessionItem | null;
    /** The dot of another computer's Ghostex AI, drawn in place of the row's own (ghostexAiElsewhere.ts). */
    elsewhere?: GhostexAiStatus | null;
  };
  /** Legacy per-session groupId carried for sparse payloads. */
  legacyGroupId: string;
  title: string;
  projectPath: string;
  collapsed: boolean;
  sessionCount: number;
  workingCount: number;
  attentionCount: number;
  questionCount: number;
  /** Sessions waiting for approval (the red dot); never also in the attention or question counts. */
  approvalCount: number;
  backgroundWorkCount: number;
  sleepingCount: number;
  /** Awake (running terminal/browser) count for the collapsed count pills. */
  awakeCount: number;
  /** Collapsed with the open session inside, its session groups included: the header carries the selected card look (desktop project_header.rs `collapsed_active`). */
  containsActive: boolean;
  /** Set when the project renders inside a colored collection panel. */
  collectionColor?: string;
  /** Identity icon inputs, ranked by the row renderer like the desktop does. */
  icon: GhostexProjectIcon;
  /** Workspace theme color ("#rrggbb"), or "" — tints the project's rail. */
  themeColor: string;
  /**
   * Header launcher data (desktop agent split-button + actions menu): the
   * global agent launcher rows and this project's quick actions. Empty for
   * projects without a stable projectId. The computer's Global Actions are not
   * carried here; the menu reads them from the current summary.
   */
  agents: GhostexAgentLauncher[];
  quickActions: GhostexQuickAction[];
  /**
   * The folders of one repository this computer's list merged into this entry (`mergeRepositoryCopyBuckets`), the
   * entry's own first; only when there are two or more. The New Coordinator form's Folder row lists them.
   */
  copies?: ProjectCopy[];
  /** The folder New Coordinator starts on: the one holding the entry's newest session, else the entry's own. */
  defaultCopyProjectId?: string;
  /** The project's folder is missing: the slashed computer after its name and the sheet it opens (folderProblem.ts). */
  folderProblem?: FolderProblemView;
  /** The project's extra folders beside `projectPath`: the header's folder chip (components/sessions/ProjectFolders.tsx). */
  extraFolders?: string[];
};

/** One folder of a merged project (`ProjectHeaderItem.copies`). */
export type ProjectCopy = {
  projectId: string;
  path: string;
  /** The folder's name, or the end of its path that tells it from another copy with the same name. */
  label: string;
};

export type ProjectEmptyItem = {
  type: 'PROJECT_EMPTY';
  key: string;
  machineId: string;
  projectKey: string;
  text: string;
  collectionColor?: string;
};

export type GroupHeaderItem = {
  type: 'GROUP_HEADER';
  key: string;
  machineId: string;
  projectKey: string;
  projectId: string;
  groupId: string;
  /** In the one list of every computer: the computer and project id the group's actions go to (see ProjectHeaderItem). */
  actionTarget?: ActionTarget;
  /** Collapse key: `${projectKey}|${groupId}` (persisted per machine). */
  groupCollapseKey: string;
  title: string;
  count: number;
  collapsed: boolean;
  /** Collapsed with the open session inside: drawn like a collapsed project holding it. */
  containsActive: boolean;
  /** The group's header counts; a user-made group draws a project header's counts on the desktop. */
  status: Pick<
    SessionCounts,
    'workingCount' | 'attentionCount' | 'backgroundWorkCount' | 'questionCount' | 'approvalCount' | 'awakeCount'
  >;
  collectionColor?: string;
};

/**
 * A computer's own Autopilot supervisor row: named by its computer with the computer's icon, one row per computer,
 * never folded (CDXC:Chief 2026-11-29 in components/sessions/drawerModel.ts `nameHomeMachineRows`).
 */
export type MachineFoldInfo = {
  role: 'machine';
  /** The computer's short name (machines/computerShortNames.ts), which the row reads. */
  machineLabel: string;
  machineId: string;
  /** What the row is with the computer's full name ("Autopilot supervisor on Mohamad's MacBook Pro (2)"): its menu's title. */
  title: string;
};

export type SessionItem = {
  type: 'SESSION';
  key: string;
  machineId: string;
  projectKey: string;
  projectId: string;
  groupId: string;
  projectTitle: string;
  projectPath: string;
  session: GhostexSession;
  /** The capabilities of the computer's summary, which the row's question rule reads (`hasQuestion`). */
  capabilities: GhostexSummaryCapabilities;
  collectionColor?: string;
  /** The row's place in its coordinator's tree; absent on an ordinary top-level row. */
  nesting?: RowNesting;
  /** On a coordinator row: its crew badge. */
  coordinatorBadge?: CoordinatorBadge;
  /** A row of a user-made session group, drawn indented under the group with a tree line. */
  inSessionGroup?: boolean;
  /**
   * The worktree a session runs in, on a row its parent project lists (`foldWorktreeBuckets`):
   * its branch, else its folder's name. Absent everywhere else.
   */
  worktree?: string;
  /**
   * A coordinator's thread the list moved here from another project (`foldCrossProjectThreads`): that project's name,
   * which the row shows under its title. Absent everywhere else.
   */
  threadProject?: string;
  /**
   * In the one list of every computer, a row given back its own computer (drawerModel.ts `withOrigins`): the
   * coordinatorRowKey of the list's copy, which the list's folds were read under. That copy's project can carry the
   * entry's id (contract/mergedComputers.ts renames a merged copy's project), so the row's own `session` gives another
   * key. Absent: `coordinatorRowKey(session)`. Read it through `sessionItemCoordinatorKey`.
   */
  listCoordinatorKey?: string;
  /** An Autopilot supervisor row lifted into Main Hub's Autopilot section. */
  isAutopilotSupervisor?: boolean;
  /** The Autopilot list's per-computer rows, each named by its computer. */
  machineFold?: MachineFoldInfo;
  /** Ghostex AI's one row: the flower and "Ghostex AI", whatever its chat is called. */
  chiefRow?: true;
};

/** The key a SESSION row's coordinator fold is saved and read under (`expandedCoordinatorKeys`). */
export function sessionItemCoordinatorKey(item: Pick<SessionItem, 'session' | 'listCoordinatorKey'>): string {
  return item.listCoordinatorKey ?? coordinatorRowKey(item.session);
}

/**
 * In-project kind disclosure, mirroring the desktop
 * ProjectSessionSectionToggle: an uppercase Browser / Pinned / Sessions label
 * above the first row of that kind, collapsing only its own rows.
 */
export type SessionKindLabelItem = {
  type: 'SESSION_KIND_LABEL';
  key: string;
  machineId: string;
  projectKey: string;
  section: SessionKindSection;
  /** Collapse key: `${projectKey}|${section}` (persisted per machine). */
  kindCollapseKey: string;
  /** In English: the heading says it through `t`, since the grouped rows are kept when the language changes. */
  label: string;
  collapsed: boolean;
  /** What the heading draws while collapsed. */
  status: SectionStatusCounts;
  collectionColor?: string;
};

/**
 * What follows an expanded coordinator's threads: the quiet row that lists its older ones (or tucks
 * them away again); coordinatorTree.ts decides which threads are older.
 */
export type CoordinatorOlderItem = {
  type: 'COORDINATOR_OLDER';
  key: string;
  machineId: string;
  projectKey: string;
  /** The coordinator's coordinatorRowKey(), which the shown state is remembered under. */
  coordinatorKey: string;
  /** The coordinator's own depth; the row sits one level in. */
  depth: number;
  /** The tree lines that run past the row, toward the coordinator's next sibling or an ancestor's. */
  passingLines: number;
  /** The older-threads row's words. */
  label: string;
  collectionColor?: string;
  /** The coordinator's session group, so a row of a user-made group stays among that group's indented rows. */
  groupId: string;
  inSessionGroup?: boolean;
};

export type DrawerItem =
  | StateCardItem
  | MachineHeaderItem
  | SectionLabelItem
  | CollectionHeaderItem
  | ProjectHeaderItem
  | ProjectEmptyItem
  | GroupHeaderItem
  | SessionKindLabelItem
  | SessionItem
  | CoordinatorOlderItem;

export type DrawerItemType = DrawerItem['type'];

// ---------------------------------------------------------------------------
// Keys and helpers.
// ---------------------------------------------------------------------------

/** Project key derivation: `id:` → `path:` → `name:` → `session:` fallback. */
export function projectKeyForSession(session: GhostexSession): string {
  if (session.projectId.length > 0) return `id:${session.projectId}`;
  if (session.projectPath.length > 0) return `path:${session.projectPath}`;
  if (session.projectName.length > 0) return `name:${session.projectName}`;
  return `session:${session.sessionId}`;
}

export function groupCollapseKey(projectKey: string, groupId: string): string {
  return `${projectKey}|${groupId}`;
}

/** CDXC:Mobile 2026-09-12 DECISION:
 * User: parked sessions need their own section on mobile, with a Park action.
 * Keep the project-level Parked disclosure accessible independently of ordinary row clipping and named groups.
 */
export type SessionKindSection =
  | 'browser'
  | 'pinned'
  | 'autopilot'
  | 'sessions'
  | 'terminals'
  | 'drafts'
  | 'parked'
  | 'working'
  | 'snoozed';

/** The headings' words in English (`SessionKindLabelItem.label`): read here at start, before a language is in use. */
const SESSION_KIND_LABELS: Readonly<Record<SessionKindSection, string>> = {
  browser: SessionCopy.browserKindLabel,
  pinned: SessionCopy.pinnedKindLabel,
  autopilot: SessionCopy.autopilotKindLabel,
  sessions: SessionCopy.sessionsKindLabel,
  terminals: SessionCopy.terminalsKindLabel,
  drafts: SessionCopy.draftsKindLabel,
  parked: SessionCopy.parkedKindLabel,
  working: SessionCopy.workingKindLabel,
  snoozed: SessionCopy.snoozedKindLabel,
};

/** What decides a row's section beyond the row itself: the synced switches, and the rows held out of Working. */
export type SectionRules = {
  /** Enable session parking (`enableSessionParking`): off, a parked row sits where it would unparked. */
  parking: boolean;
  /** Group working sessions (`groupWorkingSessions`). */
  groupWorking: boolean;
  /** Sessions Group working sessions leaves where they are (gx-core `held_out_of_working`), by session id. */
  held?: ReadonlySet<string>;
  /** Project ids of Autopilot supervisor projects, whose rows sit under Autopilot in Main Hub. */
  autopilotProjectIds?: ReadonlySet<string>;
};

const DEFAULT_SECTION_RULES: SectionRules = { parking: true, groupWorking: false };

/** Sections listed apart from a project's ordinary rows and never inside a session group. */
const SECTIONS_APART: readonly SessionKindSection[] = ['drafts', 'parked', 'snoozed'];

/**
 * Sections folded until opened (their open state is kept with Parked's in collapseStore).
 *
 * CDXC:Chief 2026-11-27 DECISION:
 * User (Q5289 A): Autopilot is its own section in Ghostex AI, "always collapse autopilot section by default", as gx-core
 * sidebar_view/inputs.rs `SectionCollapse` (autopilot: true) folds it on the desktop.
 */
const FOLDED_FIRST: readonly SessionKindSection[] = ['working', 'parked', 'snoozed', 'autopilot'];

/** gx-core `session_is_snoozed`: a wake time still ahead; a past one never hides a session. */
export function isSnoozedSession(session: GhostexSession, nowMs: number = Date.now()): boolean {
  const wake = Date.parse(session.snoozedUntil ?? '');
  return Number.isFinite(wake) && wake > nowMs;
}

/**
 * gx-core `is_grouped_working`: the agent works and nothing on the row waits for the user (a question, an approval,
 * a failed model change or program).
 */
function isGroupedWorking(session: GhostexSession): boolean {
  return (
    session.activity === 'working' &&
    session.awaitingAnswer !== true &&
    session.awaitingApproval !== true &&
    session.modelSelectionFailed !== true &&
    session.programStatusFailed !== true
  );
}

/**
 * gx-core `is_plain_terminal`: a terminal with no agent in it.
 *
 * CDXC:Sidebar 2026-12-29 SEE-ALSO: the DECISION on `is_plain_terminal` in packages/gx-core/src/sidebar_view/ordering.rs:
 * a project's plain terminals sit under Terminals, right below Sessions. It asks for no agent at all, not for an icon:
 * one this phone doesn't know yet (a newer computer's) is still a chat.
 */
function isPlainTerminal(session: GhostexSession): boolean {
  return session.kind === 'terminal' && !session.agent && !session.agentIcon && !session.agentName;
}

/**
 * gx-core `section_of` (sidebar_view/ordering.rs): Browser, Snoozed, Parked (while parking is on), Drafts, Pinned,
 * Terminals, Working (while Group working sessions is on), else Sessions.
 */
export function sessionKindSection(
  session: GhostexSession,
  nowMs: number = Date.now(),
  rules: SectionRules = DEFAULT_SECTION_RULES,
): SessionKindSection {
  if (session.kind === 'browser' || session.surface === 'browser') return 'browser';
  if (isSnoozedSession(session, nowMs)) return 'snoozed';
  if (rules.parking && session.isParked) return 'parked';
  if (rules.autopilotProjectIds?.has(session.projectId) === true) return 'autopilot';
  if (isSidebarDraftSectionSession(session, nowMs)) return 'drafts';
  if (session.isPinned) return 'pinned';
  if (isPlainTerminal(session)) return 'terminals';
  if (rules.groupWorking && rules.held?.has(session.sessionId) !== true && isGroupedWorking(session)) return 'working';
  return 'sessions';
}

/**
 * gx-core `held_out_of_working`: the open session and every coordinator above it stay in their own section while
 * their agents work, so opening a thread never hides it inside its working coordinator's block.
 */
export function heldOutOfWorking(
  sessions: readonly GhostexSession[],
  isActive: (session: GhostexSession) => boolean,
): Set<string> {
  const held = new Set<string>();
  let current = sessions.find(isActive);
  for (let step = 0; current !== undefined && step < sessions.length; step += 1) {
    if (held.has(current.sessionId)) break;
    held.add(current.sessionId);
    const parent: GhostexSession = current;
    current = sessions.find(
      (candidate) =>
        candidate.sessionId === parent.coordinatorSessionId &&
        (parent.coordinatorProjectId === '' || candidate.projectId === parent.coordinatorProjectId),
    );
  }
  return held;
}

export function sessionKindCollapseKey(projectKey: string, section: SessionKindSection): string {
  return `${projectKey}|${section}`;
}

export function stateCardItem(
  variant: StateCardVariant,
  title: string,
  body: string,
  actionHint: string,
): StateCardItem {
  return { type: 'STATE_CARD', key: 'state-card', title, body, actionHint, variant };
}

export function machineHeaderItem(
  machineId: string,
  title: string,
  collapsed: boolean,
  counts: Pick<
    SessionCounts,
    'workingCount' | 'attentionCount' | 'backgroundWorkCount' | 'questionCount' | 'approvalCount' | 'awakeCount'
  >,
): MachineHeaderItem {
  return {
    type: 'MACHINE_HEADER',
    key: `machine:${machineId}`,
    machineId,
    title,
    collapsed,
    workingCount: counts.workingCount,
    attentionCount: counts.attentionCount - counts.questionCount,
    questionCount: counts.questionCount,
    approvalCount: counts.approvalCount,
    backgroundWorkCount: counts.backgroundWorkCount,
    awakeCount: counts.awakeCount,
  };
}

function displayProjectName(session: GhostexSession): string {
  if (session.projectName.length > 0) return session.projectName;
  if (session.projectPath.length > 0) return session.projectPath;
  return 'Ungrouped';
}

export function projectDisplayName(project: GhostexProject): string {
  if (project.name !== undefined && project.name.length > 0) return project.name;
  if (project.path !== undefined && project.path.length > 0) return project.path;
  return 'Project';
}

export function groupsForProject(summary: GhostexMobileSummary, projectId: string): GhostexSessionGroup[] {
  if (projectId.length === 0 || summary.workspaceGroups === null) return [];
  const projectGroups = summary.workspaceGroups.projects?.[projectId]?.groups;
  if (projectGroups === undefined) return [];
  const groups: GhostexSessionGroup[] = [];
  for (const group of projectGroups) {
    if (group.groupId.length === 0) continue;
    groups.push({
      groupId: group.groupId,
      title: group.title !== undefined && group.title.length > 0 ? group.title : 'Group',
      sessionIds: group.sessionIds ?? [],
    });
  }
  return groups;
}

/**
 * In-project display ordering, mirroring the desktop sidebar's default
 * "lastActivity" layout (packages/shared/active-sessions-sort.ts): browser-kind →
 * pinned (saved order) → drafts → new sessions newest-first → attention(2) > working(1) > idle(0) → most recent
 * lastInteractionAt → parked. The wire order (server sortOrder) is the stable
 * base, which matches the desktop's saved manual order.
 */
export function compareForSidebarOrder(
  left: GhostexSession,
  right: GhostexSession,
  nowMs: number = Date.now(),
  pinnedOrder: 'manual' | 'recent' = 'manual',
  /** Enable session parking: off, a parked row is ordered as an ordinary one. */
  parking: boolean = true,
  /** Autopilot supervisor project ids, ordered in their Autopilot section right after Pinned. */
  autopilotIds?: ReadonlySet<string>,
  /** The computer's Session order (`projectSessionOrder`) for the unpinned rows. */
  sessionOrder: ProjectSessionOrder = 'recent',
): number {
  // A GBot's main chat, the one its name opens, leads its chats.
  const mainDelta = Number(right.gbotsChat?.main === true) - Number(left.gbotsChat?.main === true);
  if (mainDelta !== 0) return mainDelta;
  const kindDelta = sessionKindRank(left) - sessionKindRank(right);
  if (kindDelta !== 0) return kindDelta;
  // gx-core `order_kind` (sidebar_view/ordering.rs): a snoozed row goes to Snoozed ahead of every other section
  // (a snoozed parked row too), and Snoozed is drawn last, after Parked.
  const snoozedDelta = Number(isSnoozedSession(left, nowMs)) - Number(isSnoozedSession(right, nowMs));
  if (snoozedDelta !== 0) return snoozedDelta;
  const leftParked = parking && left.isParked === true;
  const rightParked = parking && right.isParked === true;
  const parkedDelta = Number(leftParked) - Number(rightParked);
  if (parkedDelta !== 0) return parkedDelta;
  // CDXC:Sessions 2026-09-12 SEE-ALSO: packages/shared/active-sessions-sort.ts owns the decision to sort Parked by activity time alone, newest first, on every client.
  if (leftParked && rightParked) {
    return (
      parseTimestamp(right.lastInteractionAt) - parseTimestamp(left.lastInteractionAt) ||
      left.sessionId.localeCompare(right.sessionId)
    );
  }
  const leftAutopilot = autopilotIds?.has(left.projectId) === true;
  const rightAutopilot = autopilotIds?.has(right.projectId) === true;
  if (leftAutopilot || rightAutopilot) {
    if (leftAutopilot && rightAutopilot) {
      return (
        parseTimestamp(right.lastInteractionAt) - parseTimestamp(left.lastInteractionAt) ||
        left.sessionId.localeCompare(right.sessionId)
      );
    }
    const other = leftAutopilot ? right : left;
    const otherIsPinned = other.isPinned && !isSidebarDraftSectionSession(other, nowMs);
    return leftAutopilot ? (otherIsPinned ? 1 : -1) : otherIsPinned ? -1 : 1;
  }
  const leftDraft = sessionKindSection(left, nowMs, { parking, groupWorking: false, autopilotProjectIds: autopilotIds }) === 'drafts';
  const rightDraft = sessionKindSection(right, nowMs, { parking, groupWorking: false, autopilotProjectIds: autopilotIds }) === 'drafts';
  if (leftDraft !== rightDraft) {
    return leftDraft ? (right.isPinned ? 1 : -1) : left.isPinned ? -1 : 1;
  }
  if (leftDraft && rightDraft) return parseTimestamp(right.createdAt) - parseTimestamp(left.createdAt);
  const pinnedDelta = pinnedRank(left) - pinnedRank(right);
  if (pinnedDelta !== 0) return pinnedDelta;
  // CDXC:Sidebar 2026-11-07 SEE-ALSO: packages/gx-core/src/sidebar_view/ordering.rs `sort_pinned`. Manual follows
  // the dragged order (`sidebarOrder`), which also places a worktree's folded sessions among their parent's; a row
  // with none keeps its wire place after the numbered ones. Most recently updated puts the one that came back last first.
  // CDXC:Chief 2026-11-08 SEE-ALSO: the DECISION in packages/gx-core/src/sidebar_view/ordering.rs `sort_pinned`:
  // Chief of Staff leads the pinned rows.
  const chiefDelta = Number(right.isChief) - Number(left.isChief);
  if (left.isPinned && right.isPinned && chiefDelta !== 0) return chiefDelta;
  if (left.isPinned && right.isPinned) {
    if (pinnedOrder === 'recent') {
      return pinnedCameBackMs(right) - pinnedCameBackMs(left) || left.sessionId.localeCompare(right.sessionId);
    }
    return (left.sidebarOrder ?? Number.MAX_SAFE_INTEGER) - (right.sidebarOrder ?? Number.MAX_SAFE_INTEGER);
  }
  // CDXC:Sidebar 2026-12-05 SEE-ALSO: the DECISION in packages/gx-core/src/sidebar_view/ordering.rs `order_kind`:
  // only Recent activity keeps the 10-minute New bucket and the activity order; Alphabetical goes by title A to Z,
  // Created newest first, and Manual by the dragged `sidebarOrder` with a session that has none first. Snoozed
  // sessions keep their own order, as Pinned, Drafts, Autopilot and Parked do above.
  // CDXC:Sidebar 2026-12-22 SEE-ALSO: gx-core sidebar_view/ordering.rs `manual_session_cmp` and gxserver's
  // domain/repository/session_manual_order.rs: a session's first message puts it at `sidebarOrder` 0 with
  // `sidebarOrderAt`, and rows at the same number sort by that moment, newest first, else by `createdAt`.
  if (sessionOrder !== 'recent' && !isSnoozedSession(left, nowMs) && !isSnoozedSession(right, nowMs)) {
    const created = parseTimestamp(right.createdAt) - parseTimestamp(left.createdAt);
    const id = compareCodePoints(left.sessionId, right.sessionId);
    if (sessionOrder === 'alphabetical') {
      return compareCodePoints(left.displayTitle.toLowerCase(), right.displayTitle.toLowerCase()) || id;
    }
    if (sessionOrder === 'created') return created || id;
    const placed = (session: GhostexSession) => parseTimestamp(session.sidebarOrderAt || session.createdAt);
    return (left.sidebarOrder ?? 0) - (right.sidebarOrder ?? 0) || placed(right) - placed(left) || id;
  }
  const leftNew = sessionKindRank(left) !== 0 && isNewSidebarSession(left, nowMs);
  const rightNew = sessionKindRank(right) !== 0 && isNewSidebarSession(right, nowMs);
  if (leftNew !== rightNew) return Number(rightNew) - Number(leftNew);
  if (leftNew && rightNew) return parseTimestamp(right.createdAt) - parseTimestamp(left.createdAt);
  const priorityDelta = activityPriority(right) - activityPriority(left);
  if (priorityDelta !== 0) return priorityDelta;
  const timeDelta = parseTimestamp(right.lastInteractionAt) - parseTimestamp(left.lastInteractionAt);
  if (timeDelta > 0) return 1;
  if (timeDelta < 0) return -1;
  return 0;
}

/** When a session last came back to the user, as gx-core `came_back_ms` reads it (the Unified list's clock). */
function pinnedCameBackMs(session: GhostexSession): number {
  const created = parseTimestamp(session.createdAt);
  const moment =
    session.activity === 'working'
      ? parseTimestamp(session.workingStartedAt ?? session.lastInteractionAt)
      : parseTimestamp(session.lastInteractionAt);
  return Math.max(created, moment);
}

function sessionKindRank(session: GhostexSession): number {
  return session.kind === 'browser' || session.surface === 'browser' ? 0 : 1;
}

function pinnedRank(session: GhostexSession): number {
  return session.isPinned ? 0 : 1;
}

/** Plain terminals stand last in a session group too (gx-core `order_rows_for_display`). */
function terminalRank(session: GhostexSession): number {
  return isPlainTerminal(session) ? 1 : 0;
}

function activityPriority(session: GhostexSession): number {
  const status = displayStatus(session);
  if (status === 'attention') return 2;
  if (status === 'working') return 1;
  return 0;
}

function parseTimestamp(value: string): number {
  if (value.length === 0) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function stableSort<T>(items: T[], compare: (a: T, b: T) => number): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const delta = compare(a.item, b.item);
      return delta !== 0 ? delta : a.index - b.index;
    })
    .map((entry) => entry.item);
}

// ---------------------------------------------------------------------------
// Builder.
// ---------------------------------------------------------------------------

/**
 * Awake mirror of the desktop's getAwakeTerminalAndBrowserCount: sessions whose
 * lifecycle is "running" (live, not sleeping, not done/error).
 */
function isAwakeSession(session: GhostexSession): boolean {
  if (!session.isLive || session.isSleeping) return false;
  const status = displayStatus(session);
  return status !== 'sleep' && status !== 'sleeping' && status !== 'done' && status !== 'error';
}

export type SessionCounts = {
  workingCount: number;
  /** In attention or waiting on an answer; the header views (`headerStatusCounts`) leave the question rows out of the blue count and draw them pink. */
  attentionCount: number;
  /** Rows drawing the grey dot: idle with a background shell or monitor still running. */
  backgroundWorkCount: number;
  /** Rows with a question (`hasQuestion`: an open question card the computer announces, or a counted question); every one is also in `attentionCount`, unless it waits for approval (then it is in `approvalCount` alone). */
  questionCount: number;
  /** Sessions waiting for approval (the red dot); never also in the attention or question counts. */
  approvalCount: number;
  sleepingCount: number;
  awakeCount: number;
};

/**
 * What a Space or computer tile's one status dot and its long-press counts draw (packages/gx-core
 * view.rs `TileStatus`): each session once, under its most urgent state.
 *
 * CDXC:Spaces 2026-11-20 DECISION: User picked A of the one-dot page (Q4264): a Space tile and a
 * computer tile show at most one dot, in the colour of their most urgent state, with the counts on
 * the desktop's hover and in the phone's long-press menu. "blocker is higher than needs you": an
 * approval, then a failed, blocked or stuck session (red), outrank a question (pink) and an unseen
 * finished turn (blue), which outrank working (amber) and a running shell (grey).
 */
export type TileStatusCounts = {
  approvalCount: number;
  /** The red failed dot, not waiting for approval: a program error, blocked, or stuck. */
  failedCount: number;
  questionCount: number;
  attentionCount: number;
  workingCount: number;
  backgroundWorkCount: number;
};

export const NO_TILE_STATUS: TileStatusCounts = {
  approvalCount: 0,
  failedCount: 0,
  questionCount: 0,
  attentionCount: 0,
  workingCount: 0,
  backgroundWorkCount: 0,
};

/**
 * The coordinatorRowKey() of every coordinator, lead and Ghostex AI with a worker under it, at any depth and in any
 * project, that works: Spaces, computer tabs and folded headers count it as working then, once however many do
 * (`worksThroughCrew`). A thread on another computer counts as its coordinator's computer reports it. Read it off the
 * whole summary: a Space or a project can hold the coordinator without its workers.
 *
 * CDXC:Coordinators 2026-12-28 SEE-ALSO: the user's decision on gx-core `SessionView::counted_tile_status` in
 * packages/gx-core/src/sidebar_view/view.rs (issue #3128: one working dot per coordinator).
 */
export function workingCrews(summary: Pick<GhostexMobileSummary, 'sessions' | 'projects'>): ReadonlySet<string> {
  const parents = new Map<string, string>();
  const working: string[] = [];
  const counting = new Set<string>();
  const autopilot = new Set(summary.projects.filter(isAutopilotProject).map((project) => project.projectId));
  for (const session of visibleSessions(summary.sessions)) {
    const key = coordinatorRowKey(session);
    if (
      (session.isCoordinator || session.isLead || session.isChief) &&
      !isWorker(session) &&
      !autopilot.has(session.projectId)
    ) {
      counting.add(key);
    }
    if ((session.coordinatorRemoteThreads ?? []).some((thread) => thread.threadState === 'working')) working.push(key);
    const parent = threadParentKey(session);
    if (parent === null) continue;
    parents.set(key, parent);
    if (!session.muted && session.coordinatorThreadState !== 'done' && showsWorkerWorkingDot(session)) {
      working.push(parent);
    }
  }
  const above = new Set<string>();
  for (const first of working) {
    for (let key: string | undefined = first; key !== undefined && !above.has(key); key = parents.get(key)) above.add(key);
  }
  return new Set([...above].filter((key) => counting.has(key)));
}

/**
 * `summary` as the lists draw it: a coordinator's finished turn (blue) waits while a worker under it works, on its row
 * and in every count, and shows once none works. A turn that stopped to ask something keeps its mark, unless a question or
 * an approval draws its own dot, which the blue would only stand behind. Alerts and marking a turn as seen read the
 * computer's own summary instead.
 *
 * CDXC:Coordinators 2026-12-28 SEE-ALSO: the user's decision on gx-core `SessionView::counted_tile_status` in
 * packages/gx-core/src/sidebar_view/view.rs ("ALWAYS no blue on coordinator except as i said above").
 */
export function holdFinishedTurns(summary: GhostexMobileSummary): GhostexMobileSummary {
  const drawsItsOwnDot = (session: GhostexSession): boolean =>
    session.awaitingApproval ||
    hasQuestion(session.pendingQuestionCount, summary.capabilities.awaitingAnswer && session.awaitingAnswer);
  const waits = (session: GhostexSession): boolean =>
    session.activity === 'attention' &&
    (session.attentionKind !== 'needsInput' || drawsItsOwnDot(session)) &&
    !session.programStatusFailed;
  if (!summary.sessions.some(waits)) return summary;
  const crews = workingCrews(summary);
  if (crews.size === 0) return summary;
  return {
    ...summary,
    sessions: summary.sessions.map((session) =>
      waits(session) && crews.has(coordinatorRowKey(session))
        ? {
            ...session,
            activity: 'idle',
            status: session.status === 'attention' ? 'idle' : session.status,
            finishedTurnHeld: true,
          }
        : session,
    ),
  };
}

/** Whether `session`, no worker itself, counts as working for a worker under it: nothing on it waits on the user. */
function worksThroughCrew(
  session: GhostexSession,
  capabilities: GhostexSummaryCapabilities,
  crews: ReadonlySet<string>,
): boolean {
  return (
    crews.has(coordinatorRowKey(session)) &&
    !session.awaitingApproval &&
    session.activity !== 'attention' &&
    !hasQuestion(session.pendingQuestionCount, capabilities.awaitingAnswer && session.awaitingAnswer)
  );
}

/** packages/gx-core view.rs `tile_status`, after rows.rs `session_failed`; `crews` is `workingCrews`. */
export function countTileStatus(
  sessions: readonly GhostexSession[],
  capabilities: GhostexSummaryCapabilities,
  crews: ReadonlySet<string>,
): TileStatusCounts {
  const counts = { ...NO_TILE_STATUS };
  for (const session of sessions) {
    if (session.muted) continue;
    // A worker counts only its red dot while it waits on the user alone (gx-core `SessionRow::counted_tile_status`,
    // CDXC:Coordinators 2026-12-04 in coordinatorTree.ts `isWorker`).
    if (isWorker(session)) {
      if (needsUserOnly(session)) {
        if (session.awaitingApproval) counts.approvalCount++;
        else counts.failedCount++;
      }
      continue;
    }
    const failed =
      (session.blockedSince ?? '').length > 0 ||
      session.quotaWaitState === 'blocked' ||
      session.stuckSince.length > 0 ||
      (session.programStatusFailed && session.activity === 'attention');
    if (session.awaitingApproval) counts.approvalCount++;
    else if (failed) counts.failedCount++;
    else if (hasQuestion(session.pendingQuestionCount, capabilities.awaitingAnswer && session.awaitingAnswer))
      counts.questionCount++;
    else if (session.activity === 'attention') counts.attentionCount++;
    else if (session.activity === 'working' || worksThroughCrew(session, capabilities, crews)) counts.workingCount++;
    else if (session.backgroundWorkDetectedAt.length > 0) counts.backgroundWorkCount++;
  }
  return counts;
}

/** The tile's counts as lines, the most urgent first (desktop status.rs `TileCounts::tooltip_lines`). */
export function tileStatusLines(counts: TileStatusCounts): string[] {
  const line = (count: number, one: string, many: string) => (count > 0 ? `${count} ${count === 1 ? one : many}` : '');
  return [
    line(counts.approvalCount, 'waiting for approval', 'waiting for approval'),
    line(counts.failedCount, 'blocked or failed', 'blocked or failed'),
    line(counts.questionCount, 'question', 'questions'),
    line(counts.attentionCount, 'finished', 'finished'),
    line(counts.workingCount, 'working', 'working'),
    line(counts.backgroundWorkCount, 'shell running', 'shells running'),
  ].filter((text) => text.length > 0);
}

/**
 * packages/gx-core/src/sidebar_view/view.rs `shows_background_work`: the row
 * draws the grey dot, so a header counts it.
 */
export function showsBackgroundWork(session: GhostexSession): boolean {
  return (
    session.backgroundWorkDetectedAt.length > 0 &&
    session.activity !== 'working' &&
    session.activity !== 'attention' &&
    !session.awaitingApproval
  );
}

/**
 * What a project, collection, section or group header's collapsed counts draw (packages/gx-core/src/sidebar_view/groups.rs
 * `group_summary`): a session with a pending question counts pink instead of blue, so the attention count leaves it out.
 */
export function headerStatusCounts(
  counts: Pick<
    SessionCounts,
    'workingCount' | 'attentionCount' | 'backgroundWorkCount' | 'questionCount' | 'approvalCount' | 'awakeCount'
  >,
): Pick<
  SessionCounts,
  'workingCount' | 'attentionCount' | 'backgroundWorkCount' | 'questionCount' | 'approvalCount' | 'awakeCount'
> {
  return { ...counts, attentionCount: counts.attentionCount - counts.questionCount };
}

/**
 * packages/gx-core/src/sidebar_view/groups.rs `group_summary`, the counts a
 * project, collection, Space or machine header draws. Read off the raw
 * activity the row draws, so a header never disagrees with its rows; a question
 * by the row's rule, read with the computer's `capabilities`. The awake and sleeping counts take only `ownRows`, when
 * given. `crews` is `workingCrews`.
 */
export function countSessions(
  sessions: readonly GhostexSession[],
  capabilities: GhostexSummaryCapabilities,
  crews: ReadonlySet<string>,
  ownRows?: ReadonlySet<string>,
): SessionCounts {
  const counts: SessionCounts = {
    workingCount: 0,
    attentionCount: 0,
    backgroundWorkCount: 0,
    questionCount: 0,
    approvalCount: 0,
    sleepingCount: 0,
    awakeCount: 0,
  };
  for (const session of sessions) {
    if (session.muted) continue;
    const status = displayStatus(session);
    if (isWorker(session)) {
      // A worker adds only its red dot (gx-core `SessionRow::counted_needs_you`, coordinatorTree.ts `isWorker`).
      if (needsUserOnly(session)) counts.approvalCount++;
    } else {
      const question = hasQuestion(
        session.pendingQuestionCount,
        capabilities.awaitingAnswer && session.awaitingAnswer,
      );
      const crewWorks = worksThroughCrew(session, capabilities, crews);
      if (session.activity === 'working' || crewWorks) counts.workingCount++;
      // A session waiting for approval counts in red only (gx-core `SessionRow::needs_you`).
      if (session.awaitingApproval) counts.approvalCount++;
      else if (session.activity === 'attention' || question) counts.attentionCount++;
      if (showsBackgroundWork(session) && !crewWorks) counts.backgroundWorkCount++;
      if (question && !session.awaitingApproval) counts.questionCount++;
    }
    if (ownRows !== undefined && !ownRows.has(coordinatorRowKey(session))) continue;
    if (status === 'sleep' || status === 'sleeping') counts.sleepingCount++;
    if (isAwakeSession(session)) counts.awakeCount++;
  }
  return counts;
}

/** How many of `sessions` are rows of their own (coordinatorTree.ts `ownRowKeys`). */
function ownRowCount(sessions: readonly GhostexSession[], ownRows: ReadonlySet<string>): number {
  return sessions.filter((session) => ownRows.has(coordinatorRowKey(session))).length;
}

/** What a collapsed in-project section heading draws (packages/gx-core/src/sidebar_view/sections.rs). */
export type SectionStatusCounts = {
  /** The section's rows of their own (coordinatorTree.ts `ownRowKeys`), hidden ones too: a coordinator with its threads is one. */
  count: number;
  workingCount: number;
  /** In attention with no question pending; a question shows as the pink dot instead. */
  attentionCount: number;
  backgroundWorkCount: number;
  questionCount: number;
  /** Sessions waiting for approval (the red dot); never also in the attention or question counts. */
  approvalCount: number;
  /** The section's session ids, so the renderer can ring a collapsed section holding the selected session. */
  sessionIds: string[];
};

/**
 * packages/gx-core/src/sidebar_view/sections.rs `project_session_sections`, one section's counts; a question by the
 * row's rule, read with the computer's `capabilities`. `crews` is `workingCrews`.
 */
export function countSectionSessions(
  sessions: readonly GhostexSession[],
  capabilities: GhostexSummaryCapabilities,
  crews: ReadonlySet<string>,
  ownRows: ReadonlySet<string>,
): SectionStatusCounts {
  const counts: SectionStatusCounts = {
    count: ownRowCount(sessions, ownRows),
    workingCount: 0,
    attentionCount: 0,
    backgroundWorkCount: 0,
    questionCount: 0,
    approvalCount: 0,
    sessionIds: sessions.map((session) => session.sessionId),
  };
  for (const session of sessions) {
    if (session.muted) continue;
    // A worker adds only its red dot (gx-core `SessionRow::counted_needs_you`, coordinatorTree.ts `isWorker`).
    if (isWorker(session)) {
      if (needsUserOnly(session)) counts.approvalCount++;
      continue;
    }
    const crewWorks = worksThroughCrew(session, capabilities, crews);
    if (session.activity === 'working' || crewWorks) counts.workingCount++;
    if (showsBackgroundWork(session) && !crewWorks) counts.backgroundWorkCount++;
    // gx-core `SessionRow::needs_you`: red, else pink, else blue, each row in one count.
    if (session.awaitingApproval) counts.approvalCount++;
    else if (hasQuestion(session.pendingQuestionCount, capabilities.awaitingAnswer && session.awaitingAnswer)) {
      counts.questionCount++;
    } else if (session.activity === 'attention') counts.attentionCount++;
  }
  return counts;
}

/**
 * Per-machine roll-up for the machine tab strip: the working and attention
 * counts of every session the machine reports, before any Space filter, so an
 * unselected tab still says something needs the user (desktop machine-tabs.tsx).
 */
export function machineSessionCounts(summary: GhostexMobileSummary | null): TileStatusCounts {
  if (summary === null) return { ...NO_TILE_STATUS };
  return countTileStatus(visibleSessions(summary.sessions), summary.capabilities, workingCrews(summary));
}

export type DrawerBuildInput = {
  nowMs?: number;
  /** The session the phone has open on this machine, if any; a folded coordinator above it carries its highlight. */
  activeSessionId?: string | null;
  expandedDraftSessionKeys?: ReadonlySet<string>;
  machineId: string;
  summary: GhostexMobileSummary;
  /**
   * Expanded disclosure sets (persisted per machine). Absence = collapsed, so
   * a fresh install starts with every collection/project/group collapsed,
   * mirroring the requested first-start state.
   */
  expandedProjectKeys: ReadonlySet<string>;
  expandedCollectionIds: ReadonlySet<string>;
  /** Named-group expansion, keyed by groupCollapseKey(). */
  expandedGroupKeys: ReadonlySet<string>;
  /**
   * Collapsed in-project Browser / Pinned / Sessions disclosures, keyed by
   * sessionKindCollapseKey(). Presence = collapsed; all three default expanded
   * like the desktop sidebar's EXPANDED_PROJECT_SESSION_SECTIONS.
   */
  collapsedSessionKindKeys: ReadonlySet<string>;
  /** Parked starts collapsed on each app launch, matching the desktop sidebar. */
  expandedParkedSessionKeys?: ReadonlySet<string>;
  /** Coordinators the user unfolded during this run, by coordinatorRowKey() (never saved: every coordinator starts folded). */
  expandedCoordinatorKeys?: ReadonlySet<string>;
  /** Coordinators whose older threads the user listed, by coordinatorRowKey() (persisted per machine). */
  expandedCoordinatorOlderKeys?: ReadonlySet<string>;
  /**
   * Autopilot's rows (its supervisors and the threads they started) in the Project list: `apart` leaves them out of
   * Ghostex AI's card, `only` lists them alone, Ghostex AI's card open and nothing else around them (the Autopilot
   * list, CDXC:Autopilot 2026-12-05 in components/sessions/drawerModel.ts). Absent, they stay in Ghostex AI's
   * Autopilot section.
   */
  autopilotRows?: 'apart' | 'only';
  /** Draw a worker's folder although no chat is listed in it (`leaveOutWorkerFolders`): a lookup of its own header. */
  keepWorkerFolders?: boolean;
};

/**
 * Whether a session of `summary` is one of Autopilot's rows (`autopilotRowKeys`), which only the Autopilot list and its
 * tile count, never a Space tile or the Active projects star.
 */
export function isAutopilotRowOf(
  summary: Pick<GhostexMobileSummary, 'projects' | 'sessions'>,
): (session: GhostexSession) => boolean {
  const ids = new Set(summary.projects.filter(isAutopilotProject).map((project) => project.projectId));
  if (ids.size === 0) return () => false;
  const keys = autopilotRowKeys(summary.sessions, ids);
  return (session) => keys.has(coordinatorRowKey(session));
}

/**
 * Autopilot's rows by coordinatorRowKey(): its supervisors (`autopilotSupervisorProject` sessions) and every thread
 * nested under one, as gx-core chief.rs `is_autopilot_row` takes them.
 */
export function autopilotRowKeys(sessions: readonly GhostexSession[], autopilotIds: ReadonlySet<string>): Set<string> {
  const keys = new Set(
    sessions.filter((session) => autopilotIds.has(session.projectId)).map((session) => coordinatorRowKey(session)),
  );
  if (keys.size === 0) return keys;
  for (let grew = true; grew; ) {
    grew = false;
    for (const session of sessions) {
      const key = coordinatorRowKey(session);
      const parent = threadParentKey(session);
      if (!keys.has(key) && parent !== null && keys.has(parent)) {
        keys.add(key);
        grew = true;
      }
    }
  }
  return keys;
}

/** Puts each expanded coordinator's "N older threads" row after the last row of its tree. */
function withOlderThreadRows(items: DrawerItem[]): DrawerItem[] {
  const result: DrawerItem[] = [];
  const open: CoordinatorOlderItem[] = [];
  const close = (depth: number): void => {
    while (open.length > 0 && open[open.length - 1].depth >= depth) result.push(open.pop() as CoordinatorOlderItem);
  };
  for (const item of items) {
    close(item.type === 'SESSION' ? (item.nesting?.depth ?? 0) : -1);
    result.push(item);
    const nesting = item.type === 'SESSION' ? item.nesting : undefined;
    if (item.type !== 'SESSION' || nesting === undefined || nesting.collapsed) continue;
    if (nesting.olderThreads === 0) continue;
    open.push({
      type: 'COORDINATOR_OLDER',
      key: `older:${item.projectKey}:${item.session.sessionId}`,
      machineId: item.machineId,
      projectKey: item.projectKey,
      coordinatorKey: coordinatorRowKey(item.session),
      depth: nesting.depth,
      passingLines: nesting.passingLinesBelow,
      label: SessionCopy.olderThreadsRow(nesting.olderThreads, nesting.finishedThreads, nesting.olderShown, nesting.olderAreSubworkers),
      collectionColor: item.collectionColor,
      groupId: item.groupId,
      inSessionGroup: item.inSessionGroup,
    });
  }
  close(-1);
  return result;
}

/**
 * CDXC:Worktrees 2026-11-06 SEE-ALSO: the DECISION in packages/gx-core/src/sidebar_view/worktree_fold.rs. While the computer's Worktree sessions show in their project is on (the default), the Project list moves every worktree project's sessions into its parent project's bucket and drops the worktree's own entry; a row there names its worktree's branch and still acts in the worktree's project. The Unified list groups worktrees by repository itself, so it never folds.
 */
function foldWorktreeBuckets(
  summary: GhostexMobileSummary,
  projectById: ReadonlyMap<string, GhostexProject>,
  sessionsByProjectKey: Map<string, GhostexSession[]>,
): Map<string, { project: GhostexProject; label: string }> {
  const worktreeOf = new Map<string, { project: GhostexProject; label: string }>();
  if (summary.worktreeSessionsInProject === false || summary.sidebarView === 'unified') return worktreeOf;
  for (const project of summary.projects) {
    const parent = projectById.get(project.worktreeParentProjectId);
    if (parent === undefined || parent.worktreeParentProjectId.length > 0) continue;
    const parentKey = `id:${parent.projectId}`;
    const ownKey = `id:${project.projectId}`;
    const parentBucket = sessionsByProjectKey.get(parentKey);
    if (parentBucket === undefined) continue;
    parentBucket.push(...(sessionsByProjectKey.get(ownKey) ?? []));
    sessionsByProjectKey.delete(ownKey);
    const branch = project.worktree?.branch ?? '';
    worktreeOf.set(project.projectId, {
      project,
      label: branch.length > 0 ? branch : (project.worktree?.name ?? projectDisplayName(project)),
    });
  }
  return worktreeOf;
}

/**
 * CDXC:RemoteMachines 2026-11-09 SEE-ALSO: the DECISIONs in packages/gx-core/src/sidebar_view/merged.rs (Q1352, #461, #518). While the computer's Merge copies of the same repository is on (the default) and Separate by machine is off, the Project list draws two folders of this computer that are copies of one repository (the same origin, opened at the same folder inside it) as one project: the first in the list's order keeps its entry, name and session groups, and the others' sessions are listed with its own. Off, each folder is its own project, as the computer draws it. A worktree and the home project never merge; the Unified list groups by repository itself. The entry remembers the folders it took in, which the New Coordinator form's Folder row offers.
 */
function mergeRepositoryCopyBuckets(
  summary: GhostexMobileSummary,
  projectById: ReadonlyMap<string, GhostexProject>,
  sessionsByProjectKey: Map<string, GhostexSession[]>,
): Map<string, GhostexProject[]> {
  const copiesOf = new Map<string, GhostexProject[]>();
  if (summary.mergeRepositoryCopies === false || summary.separateByMachine === true) return copiesOf;
  if (summary.sidebarView === 'unified') return copiesOf;
  const order: string[] = [];
  for (const projectId of [
    ...(summary.workspaceGroups?.projectOrder ?? []),
    ...summary.projects.map((project) => project.projectId),
  ]) {
    if (!order.includes(projectId) && projectById.has(projectId)) order.push(projectId);
  }
  const mergeable = order
    .map((projectId) => projectById.get(projectId)!)
    .filter(
      (project) =>
        project.isHome !== true && project.gbotsBot === undefined && project.worktreeParentProjectId.length === 0,
    );
  const identityOf = (project: GhostexProject) =>
    repoIdentity(project.gitRemoteOriginUrl, project.path ?? '', null, projectDisplayName(project));
  const canonical = mergeRepoIdentities(mergeable.map(identityOf));
  const entryOfKey = new Map<string, string>();
  for (const project of mergeable) {
    const identity = identityOf(project);
    const fromOrigin = !identity.key.startsWith('dir:');
    const ownKey = `id:${project.projectId}`;
    // A project with no git origin is only itself (gx-core merged.rs `key_of`, 2026-11-16): two folders of one name are
    // not copies of one repository.
    if (!fromOrigin) continue;
    const folder = folderInRepository(project.path ?? '', project.gitRepositoryRootPath);
    const key = projectRepoKey(canonical.get(identity.key)?.key ?? identity.key, folder);
    const entry = entryOfKey.get(key);
    if (entry === undefined) {
      entryOfKey.set(key, ownKey);
      copiesOf.set(ownKey, [project]);
      continue;
    }
    sessionsByProjectKey.get(entry)?.push(...(sessionsByProjectKey.get(ownKey) ?? []));
    sessionsByProjectKey.delete(ownKey);
    copiesOf.get(entry)?.push(project);
  }
  for (const [entry, copies] of copiesOf) if (copies.length < 2) copiesOf.delete(entry);
  return copiesOf;
}

/**
 * Drops the projects that are one only because an agent's worker started in their folder, while no chat is listed in
 * them. Runs after the folds, so what counts is the chats left once each worker moved under the chat that started it.
 *
 * CDXC:Projects 2026-12-30 SEE-ALSO: the user's decision in packages/gx-core/src/sidebar_view/assemble.rs
 * (`is_empty_worker_folder`).
 */
function leaveOutWorkerFolders(
  summary: GhostexMobileSummary,
  sessionsByProjectKey: Map<string, GhostexSession[]>,
  worktreeOf: ReadonlyMap<string, { project: GhostexProject }>,
  copiesOf: ReadonlyMap<string, GhostexProject[]>,
): void {
  if (!summary.projects.some((project) => project.addedByAgent === true)) return;
  // A project the user added stands in this entry too: a folded worktree, or another copy of the repository.
  const usersOwn = new Set(
    [...worktreeOf.values()]
      .filter(({ project }) => project.addedByAgent !== true)
      .map(({ project }) => `id:${project.worktreeParentProjectId}`),
  );
  for (const [key, copies] of copiesOf) {
    if (copies.some((copy) => copy.addedByAgent !== true || usersOwn.has(`id:${copy.projectId}`))) usersOwn.add(key);
  }
  for (const project of summary.projects) {
    const key = `id:${project.projectId}`;
    if (project.addedByAgent !== true || usersOwn.has(key)) continue;
    if (sessionsByProjectKey.get(key)?.length === 0) sessionsByProjectKey.delete(key);
  }
}

/**
 * CDXC:Coordinators 2026-11-16 SEE-ALSO: the WHY in packages/gx-core/src/sidebar_view/thread_fold.rs. In the Project list a coordinator's thread that lives in another project of this computer (linked with `ghostex coordinator link`, or started with `--project-id`/`--path`) moves into the bucket that holds its coordinator, so it is nested under it instead of listed as a plain row in its own project; the session still runs and acts in its own project. The Unified list nests across projects itself. Returns the moved threads' row keys.
 * CDXC:Coordinators 2026-12-28 DECISION: User (Q84, 2026-12-24; Q3448 B, 2026-12-28): agents Ghostex AI (`isChief`) started show in the project they work in, or in Chats, never under its row, which has no rows under it. Supersedes the 2026-12-01 decision for Ghostex AI's threads ("we need to show worker threads under their coordinator, not show this thread under No project"); every other coordinator still folds its threads.
 * CDXC:Coordinators 2026-11-25 SEE-ALSO: the user's decision in server/src/coordinators/thread_shelves.rs ("they always appear below it"): a thread in a worktree project listed on its own moves under its coordinator too (one in a worktree the worktree fold already put in its coordinator's bucket stays there), and `withMovedThreads` puts a thread in its coordinator's session group.
 */
function foldCrossProjectThreads(
  summary: GhostexMobileSummary,
  sessionsByProjectKey: Map<string, GhostexSession[]>,
): Set<string> {
  const moved = new Set<string>();
  if (summary.sidebarView === 'unified') return moved;
  // A subworker follows its worker, which its coordinator may have moved first (gx-core thread_fold.rs `MAX_CHAIN`).
  for (let step = 0; step < 4 && foldOnce(sessionsByProjectKey, moved); step += 1);
  return moved;
}

function foldOnce(sessionsByProjectKey: Map<string, GhostexSession[]>, moved: Set<string>): boolean {
  const bucketOfCoordinator = new Map<string, string>();
  for (const [bucketKey, bucket] of sessionsByProjectKey) {
    for (const session of bucket) {
      if ((session.isCoordinator || session.isLead) && !session.isChief) bucketOfCoordinator.set(coordinatorRowKey(session), bucketKey);
    }
  }
  if (bucketOfCoordinator.size === 0) return false;
  const moves: { from: string; to: string; session: GhostexSession }[] = [];
  for (const [bucketKey, bucket] of sessionsByProjectKey) {
    for (const session of bucket) {
      const [parentProjectId, parentSessionId] =
        session.isSubworker && (session.coordinatorSessionId ?? '').length === 0
          ? [session.leadProjectId, session.leadSessionId]
          : [session.coordinatorProjectId ?? '', session.coordinatorSessionId ?? ''];
      if (parentProjectId.length === 0 || parentSessionId.length === 0) continue;
      const target = bucketOfCoordinator.get(
        coordinatorRowKey({ projectId: parentProjectId, sessionId: parentSessionId }),
      );
      if (target === undefined || target === bucketKey) continue;
      moves.push({ from: bucketKey, to: target, session });
    }
  }
  for (const { from, to, session } of moves) {
    const source = sessionsByProjectKey.get(from);
    if (source !== undefined)
      sessionsByProjectKey.set(
        from,
        source.filter((listed) => listed !== session),
      );
    sessionsByProjectKey.get(to)?.push(session);
    moved.add(coordinatorRowKey(session));
  }
  return moves.length > 0;
}

/**
 * A project's session groups, with each coordinator's thread (a moved one, `foldCrossProjectThreads`, or one of this
 * project) in the group that holds its coordinator and in no other, as gx-core moves the row into whichever group
 * draws the coordinator (thread_fold.rs).
 */
function withMovedThreads(
  groups: GhostexSessionGroup[],
  sessions: readonly GhostexSession[],
  moved: ReadonlySet<string>,
): GhostexSessionGroup[] {
  if (groups.length === 0) return groups;
  const home = new Map<string, string | null>();
  for (const session of sessions) {
    if (!moved.has(coordinatorRowKey(session)) && !staysUnderCoordinator(session)) continue;
    const coordinatorInBucket = sessions.some(
      (listed) =>
        listed.projectId === (session.coordinatorProjectId || session.leadProjectId) &&
        listed.sessionId === (session.coordinatorSessionId || session.leadSessionId),
    );
    if (!coordinatorInBucket) continue;
    const group = groups.find((candidate) => 
      candidate.sessionIds.includes(session.coordinatorSessionId || session.leadSessionId),
    );
    home.set(session.sessionId, group?.groupId ?? null);
  }
  if (home.size === 0) return groups;
  return groups.map((group) => {
    const kept = group.sessionIds.filter((id) => !home.has(id) || home.get(id) === group.groupId);
    const added = [...home]
      .filter(([id, groupId]) => groupId === group.groupId && !kept.includes(id))
      .map(([id]) => id);
    return kept.length === group.sessionIds.length && added.length === 0
      ? group
      : { ...group, sessionIds: [...kept, ...added] };
  });
}

function pathParts(path: string): string[] {
  return path.split(/[\\/]/).filter((part) => part.length > 0);
}

/** The shortest end of `path` (whole folder names) that none of `others` ends with. */
function distinguishingPath(path: string, others: readonly string[]): string {
  const parts = pathParts(path);
  const otherParts = others.map(pathParts);
  for (let take = 1; take <= parts.length; take += 1) {
    const tail = parts.slice(parts.length - take);
    const shared = otherParts.some(
      (other) => other.length >= take && other.slice(other.length - take).every((part, index) => part === tail[index]),
    );
    if (!shared) return tail.join('/');
  }
  return parts.join('/');
}

/**
 * An entry's folders as the New Coordinator form lists them, and the one it starts on: the folder of the entry's newest
 * session when that session is in one of them (a worktree session listed here is not), else the entry's own — the
 * desktop's rule (gx-core merged.rs `last_used_copy`).
 */
function projectCopies(
  copies: readonly GhostexProject[],
  sessions: readonly GhostexSession[],
): { copies: ProjectCopy[]; defaultProjectId: string } {
  const listed = copies.map((project, index) => {
    const path = project.path ?? '';
    const others = copies.filter((_, other) => other !== index).map((other) => other.path ?? '');
    return {
      projectId: project.projectId,
      path,
      label: distinguishingPath(path, others) || projectDisplayName(project),
    };
  });
  let newest: GhostexSession | null = null;
  for (const session of sessions) {
    if (newest === null || Date.parse(session.createdAt) > Date.parse(newest.createdAt)) newest = session;
  }
  const newestCopy = listed.find((copy) => copy.projectId === newest?.projectId);
  return { copies: listed, defaultProjectId: (newestCopy ?? listed[0]).projectId };
}

export function buildDrawerItems(input: DrawerBuildInput): DrawerItem[] {
  const {
    machineId,
    expandedProjectKeys,
    expandedCollectionIds,
    expandedGroupKeys,
    collapsedSessionKindKeys,
    expandedParkedSessionKeys = new Set<string>(),
    expandedDraftSessionKeys = new Set<string>(),
    expandedCoordinatorKeys = new Set<string>(),
    expandedCoordinatorOlderKeys = new Set<string>(),
    nowMs = Date.now(),
    activeSessionId = null,
    autopilotRows,
  } = input;
  // Autopilot's supervisor projects are never drawn as projects either; their sessions are lifted into Main Hub's
  // Autopilot section.
  const autopilotProjects = new Map<string, GhostexProject>();
  for (const project of input.summary.projects) {
    if (isAutopilotProject(project)) autopilotProjects.set(project.projectId, project);
  }
  const autopilotIds = new Set(autopilotProjects.keys());
  const autopilotSessions =
    autopilotIds.size > 0
      ? visibleSessions(input.summary.sessions).filter((session) => autopilotIds.has(session.projectId))
      : [];
  const autopilotKeys =
    autopilotRows === undefined
      ? new Set<string>()
      : autopilotRowKeys(visibleSessions(input.summary.sessions), autopilotIds);
  const summary = withListedGbots(input.summary);
  const isActive = (session: GhostexSession): boolean => session.sessionId === activeSessionId;
  const crews = workingCrews(summary);
  const badges = coordinatorBadges(summary.sessions, summary.capabilities, nowMs);

  const projectById = new Map<string, GhostexProject>();
  for (const project of summary.projects) projectById.set(project.projectId, project);

  // Bucket sessions by the key of the project they are listed in (homeChats.ts). Insertion order preserves the wire
  // session order. Ghostex AI's chats stand apart from every bucket: they are its row, never one of a project's chats.
  const homeChats = homeChatsOf(summary);
  const chiefs: GhostexSession[] = [];
  const homeProject = summary.projects.find((project) => project.isHome === true);
  const sessionsByProjectKey = new Map<string, GhostexSession[]>();
  for (const session of visibleSessions(summary.sessions)) {
    if (session.isChief && homeProject !== undefined) {
      chiefs.push(session);
      continue;
    }
    if (homeChats.onlyInEarlierChats(session)) continue;
    const place = homeChats.placeOf(session);
    const key = place === session.projectId ? projectKeyForSession(session) : `id:${place}`;
    const bucket = sessionsByProjectKey.get(key);
    if (bucket === undefined) sessionsByProjectKey.set(key, [session]);
    else bucket.push(session);
  }
  if (homeProject !== undefined && autopilotSessions.length > 0) {
    const homeKey = `id:${homeProject.projectId}`;
    const bucket = sessionsByProjectKey.get(homeKey);
    if (bucket === undefined) sessionsByProjectKey.set(homeKey, [...autopilotSessions]);
    else bucket.push(...autopilotSessions);
  }
  // Active projects stay visible even with zero sessions.
  for (const project of summary.projects) {
    const key = `id:${project.projectId}`;
    if (!sessionsByProjectKey.has(key)) sessionsByProjectKey.set(key, []);
  }

  const worktreeOf = foldWorktreeBuckets(summary, projectById, sessionsByProjectKey);
  const copiesOf = mergeRepositoryCopyBuckets(summary, projectById, sessionsByProjectKey);
  const movedThreads = foldCrossProjectThreads(summary, sessionsByProjectKey);
  if (input.keepWorkerFolders !== true) leaveOutWorkerFolders(summary, sessionsByProjectKey, worktreeOf, copiesOf);

  // Desktop display layout: the wire order (server sortOrder) is the stable
  // manual base; browser-first/pinned-first/autopilot/draft-first/activity sorting is applied on top
  // exactly like the gpui sidebar's default "lastActivity" mode.
  for (const [key, bucket] of sessionsByProjectKey) {
    sessionsByProjectKey.set(
      key,
      stableSort(bucket, (left, right) =>
        compareForSidebarOrder(
          left,
          right,
          nowMs,
          summary.pinnedSessionOrder ?? 'manual',
          summary.enableSessionParking !== false,
          autopilotIds,
          summary.projectSessionOrder ?? 'recent',
        ),
      ),
    );
  }

  // What every number of sessions counts, each project's list by itself.
  const ownRows = new Set<string>();
  for (const bucket of sessionsByProjectKey.values()) {
    const parking = summary.enableSessionParking !== false;
    const own = ownRowKeys(bucket, (session) => sessionKindSection(session, nowMs, { parking, groupWorking: false }));
    for (const key of own) ownRows.add(key);
  }

  // Project order: workspaceGroups.projectOrder → projects array order →
  // leftovers in bucket insertion order.
  const orderedProjectKeys: string[] = [];
  const pushKey = (key: string): void => {
    if (sessionsByProjectKey.has(key) && !orderedProjectKeys.includes(key)) {
      orderedProjectKeys.push(key);
    }
  };
  // The GBots go among them, each where the user dropped it (spaces/homeSpace.ts).
  const saved = summary.workspaceGroups?.projectOrder ?? [];
  const bots = summary.projects.filter((project) => project.gbotsBot !== undefined);
  const isBot = new Set(bots.map((project) => project.projectId));
  const own = [...new Set([...saved, ...summary.projects.map((project) => project.projectId)])].flatMap(
    (projectId) => (isBot.has(projectId) ? [] : (projectById.get(projectId) ?? [])),
  );
  for (const project of amongProjects(own, bots, placesOf(saved, summary.projects))) pushKey(`id:${project.projectId}`);
  for (const key of sessionsByProjectKey.keys()) pushKey(key);

  const items: DrawerItem[] = [];

  const emitProject = (projectKey: string, collectionColor?: string): void => {
    const bucketSessions = sessionsByProjectKey.get(projectKey);
    if (bucketSessions === undefined) return;
    const project = projectKey.startsWith('id:') ? (projectById.get(projectKey.slice(3)) ?? null) : null;
    // The list leaves this project out, and its coordinators' threads all moved under them (`foldCrossProjectThreads`).
    if (project === null && bucketSessions.length === 0) return;
    // The Autopilot list draws Ghostex AI's card alone; Autopilot's rows were lifted (and its threads folded) into it.
    if (autopilotRows === 'only' && project?.isHome !== true) return;
    // Ghostex Help's chats stand in Chats, so its own project shows only where the computer has no Chats.
    if (project?.isHelpHome === true && bucketSessions.length === 0) return;
    const allProjectSessions =
      autopilotRows === undefined || project?.isHome !== true
        ? bucketSessions
        : bucketSessions.filter(
            (session) => autopilotKeys.has(coordinatorRowKey(session)) === (autopilotRows === 'only'),
          );
    const first = allProjectSessions.length > 0 ? allProjectSessions[0] : null;

    const projectId = project !== null ? project.projectId : first === null ? '' : first.projectId;
    const projectTitle =
      project?.isNoProject === true
        ? CHATS_LABEL
        : project !== null
          ? (project.gbotsBot?.name ?? projectDisplayName(project))
          : first === null
            ? 'Project'
            : displayProjectName(first);
    const projectPath = project !== null ? (project.path ?? '') : first === null ? '' : first.projectPath;
    const legacyGroupId = first === null ? '' : first.groupId;
    const counts = countSessions(allProjectSessions, summary.capabilities, crews, ownRows);
    const icon = project !== null ? project.icon : NO_PROJECT_ICON;

    const namedGroups = withMovedThreads(groupsForProject(summary, projectId), allProjectSessions, movedThreads);
    const groupedSessionIds = new Set(namedGroups.flatMap((group) => group.sessionIds));
    // The synced Enable session parking and Group working sessions (settingsSync/sidebarOrganization.ts).
    const rules: SectionRules = {
      parking: summary.enableSessionParking !== false,
      groupWorking: summary.groupWorkingSessions === true,
      held: summary.groupWorkingSessions === true ? heldOutOfWorking(allProjectSessions, isActive) : undefined,
      autopilotProjectIds: autopilotIds,
    };
    const inNamedGroup = (session: GhostexSession): boolean => {
      const section = sessionKindSection(session, nowMs, rules);
      return (
        !SECTIONS_APART.includes(section) &&
        section !== 'working' &&
        section !== 'autopilot' &&
        groupedSessionIds.has(session.sessionId)
      );
    };
    /*
     * Coordinator trees (coordinatorTree.ts, gx-core nest_threads): each
     * thread follows its coordinator and takes its section. A named group's
     * members are nested inside that group below.
     */
    const kindSection = (session: GhostexSession): SessionKindSection => sessionKindSection(session, nowMs, rules);
    const tree = nestCoordinatorThreads(
      allProjectSessions.filter((session) => !inNamedGroup(session)),
      summary.capabilities,
      expandedCoordinatorKeys,
      kindSection,
      expandedCoordinatorOlderKeys,
      nowMs,
      isActive,
      input.expandedCoordinatorKeys === undefined ? null : `${input.machineId}\n${projectKey}`,
    );
    const nesting = new Map(tree.nesting);
    const sectionOf = (session: GhostexSession): SessionKindSection =>
      tree.sections.get(coordinatorRowKey(session)) ?? kindSection(session);
    const isFolded = (session: GhostexSession): boolean => nesting.get(coordinatorRowKey(session))?.folded === true;
    const parkedSessions = tree.sessions.filter((session) => sectionOf(session) === 'parked');
    const snoozedSessions = tree.sessions.filter((session) => sectionOf(session) === 'snoozed');
    const draftSessions = tree.sessions.filter((session) => sectionOf(session) === 'drafts');
    const workingSessions = tree.sessions.filter((session) => sectionOf(session) === 'working');
    const ordinarySessions = tree.sessions.filter(
      (session) => ![...SECTIONS_APART, 'working'].includes(sectionOf(session)),
    );
    const projectSessions = [
      ...ordinarySessions.filter((session) => sectionOf(session) !== 'terminals'),
      // Right below Sessions, as gx-core's section order.
      ...ordinarySessions.filter((session) => sectionOf(session) === 'terminals'),
      ...allProjectSessions.filter(inNamedGroup),
    ];
    /*
     * What a section heading counts from: every session of that section, including
     * the threads of a folded coordinator (their red dot; its number leaves them out),
     * less the members of named groups, which the desktop draws as groups of their own.
     */
    const sectionPool = tree.sessions;
    /*
     * CDXC:Sidebar 2026-10-27 SEE-ALSO: the 2026-09-24 decision in apps/desktop/src/app/native_sidebar/rows.rs (`hide_lone_sessions_heading`). A project whose own rows are all ordinary sessions (no browser, pinned, draft or parked rows; its session groups are drawn apart) shows no Sessions heading, so nothing can fold those rows away either.
     */
    const ownSections = new Set(tree.sessions.map(sectionOf));
    const loneSessionsSection = ownSections.size === 1 && ownSections.has('sessions');
    const shownProjectSessions = projectSessions.filter((session) => !isFolded(session));

    // Ghostex AI's row folds nothing, so what a computer without Chats lists under it always shows.
    const collapsed = !expandedProjectKeys.has(projectKey) && autopilotRows !== 'only' && project?.isHome !== true;
    const merged = copiesOf.get(projectKey);
    const folders = merged !== undefined ? projectCopies(merged, allProjectSessions) : null;
    items.push({
      type: 'PROJECT_HEADER',
      key: `project:${projectKey}`,
      machineId,
      projectKey,
      projectId,
      isHome: project?.isHome === true,
      isNoProject: project?.isNoProject === true,
      muted: project?.muted === true || project?.mutedBySpace === true,
      legacyGroupId,
      title: projectTitle,
      ...(project?.gbotsBot === undefined ? {} : { gbot: project.gbotsBot }),
      projectPath,
      collapsed,
      sessionCount: ownRowCount(allProjectSessions, ownRows),
      workingCount: counts.workingCount,
      attentionCount: counts.attentionCount - counts.questionCount,
      questionCount: counts.questionCount,
      approvalCount: counts.approvalCount,
      backgroundWorkCount: counts.backgroundWorkCount,
      sleepingCount: counts.sleepingCount,
      awakeCount: counts.awakeCount,
      containsActive: collapsed && allProjectSessions.some(isActive),
      collectionColor,
      icon,
      themeColor: project !== null ? project.themeColor : '',
      agents: projectId.length > 0 ? summary.agents : [],
      quickActions: projectId.length > 0 ? (summary.quickActionsByProject[projectId] ?? []) : [],
      ...(folders !== null ? { copies: folders.copies, defaultCopyProjectId: folders.defaultProjectId } : {}),
      folderProblem:
        project !== null
          ? folderProblemOf(projectTitle, projectPath, project.pathState, project.pathProblem)
          : undefined,
      ...(project?.extraFolders !== undefined && project.worktreeParentProjectId.length === 0
        ? { extraFolders: project.extraFolders }
        : {}),
    });
    if (collapsed) return;

    const sessionItem = (session: GhostexSession, groupId: string): SessionItem => {
      // A worktree session this project lists acts in its worktree's own project.
      const worktree = worktreeOf.get(session.projectId);
      if (worktree !== undefined) {
        return {
          type: 'SESSION',
          key: `session:${projectKey}:${session.sessionId}`,
          machineId,
          projectKey,
          projectId: worktree.project.projectId,
          groupId: session.groupId,
          projectTitle: projectDisplayName(worktree.project),
          projectPath: worktree.project.path ?? session.projectPath,
          session,
          capabilities: summary.capabilities,
          collectionColor,
          nesting: nesting.get(coordinatorRowKey(session)),
          coordinatorBadge: crewBadgeOf(session, badges, nesting.get(coordinatorRowKey(session))),
          worktree: worktree.label,
        };
      }
      // An Autopilot supervisor lifted into Main Hub still opens and acts in its own project.
      const autopilotProject = autopilotProjects.get(session.projectId);
      if (autopilotProject !== undefined) {
        return {
          type: 'SESSION',
          key: `session:${projectKey}:${session.sessionId}`,
          machineId,
          projectKey,
          projectId: autopilotProject.projectId,
          groupId: session.groupId,
          projectTitle: projectDisplayName(autopilotProject),
          projectPath: autopilotProject.path ?? session.projectPath,
          session,
          capabilities: summary.capabilities,
          collectionColor,
          nesting: nesting.get(coordinatorRowKey(session)),
          coordinatorBadge: crewBadgeOf(session, badges, nesting.get(coordinatorRowKey(session))),
          isAutopilotSupervisor: true,
        };
      }
      return sessionItemOf(session, groupId);
    };
    // A chat of the home project listed in Chats, and Ghostex AI's own, still open and act in their own project.
    const actsAtHome = (session: GhostexSession): boolean =>
      session.projectId !== projectId && (session.isChief || session.movingTo !== undefined || homeChats.projectIds.has(session.projectId));
    const sessionItemOf = (session: GhostexSession, groupId: string): SessionItem => ({
      type: 'SESSION',
      key: `session:${projectKey}:${session.sessionId}`,
      machineId,
      projectKey,
      projectId: actsAtHome(session) ? session.projectId : projectId,
      groupId:
        groupId ||
        namedGroups.find((group) => group.sessionIds.includes(session.sessionId))?.groupId ||
        session.groupId,
      projectTitle,
      projectPath: actsAtHome(session) ? session.projectPath : projectPath,
      session,
      capabilities: summary.capabilities,
      collectionColor,
      nesting: nesting.get(coordinatorRowKey(session)),
      coordinatorBadge: crewBadgeOf(session, badges, nesting.get(coordinatorRowKey(session))),
      ...threadProjectOf(session),
    });
    // A thread moved here from another project names it (CDXC:Coordinators 2026-12-16 in gx-core thread_fold.rs); a
    // thread from No project or the home folder names none, as on the desktop.
    const threadProjectOf = (session: GhostexSession): { threadProject?: string } => {
      if (session.projectId === projectId || !movedThreads.has(coordinatorRowKey(session))) return {};
      const own = projectById.get(session.projectId);
      // Active projects may leave out the project the thread works in; its session still names it.
      if (own === undefined) {
        const unlisted = homeChats.projectIds.has(session.projectId) ? '' : session.projectName.trim();
        return unlisted.length > 0 && unlisted !== 'No project' ? { threadProject: unlisted } : {};
      }
      if (own.isNoProject === true || own.isHome === true) return {};
      const name = projectDisplayName(own).trim();
      return name.length > 0 ? { threadProject: name } : {};
    };

    if (project?.isHome === true && autopilotRows !== 'only') {
      items.push(...chiefs.map((session): SessionItem => ({ ...sessionItemOf(session, ''), chiefRow: true })));
    }
    if (allProjectSessions.length === 0) {
      // The home project is Ghostex AI's row; it has no empty row of its own.
      if (project?.isHome === true) return;
      /**
       * CDXC:Projects 2026-12-05 DECISION: User, of the quiet "New Chat" row that ended No project's Chats: "remove
       * this please from the sidebar". No project draws no start row of its own, not even while it has no chats; its
       * header's New Chat and the New session sheet start one. Supersedes the 2026-11-27 decision that added the row
       * (Q5260 C, Q5263 A, Q5283 A). The desktop matches (apps/desktop/src/app/native_sidebar/rows.rs).
       */
      if (project?.isNoProject === true) return;
      items.push({
        type: 'PROJECT_EMPTY',
        key: `empty:${projectKey}`,
        machineId,
        projectKey,
        text: SessionCopy.emptyProjectRow,
        collectionColor,
      });
      return;
    }

    /*
     * Desktop parity (session-group-section.tsx ProjectSessionSectionToggle):
     * The label sits above the first row of its kind, and collapsing one hides
     * only that kind's rows. Drafts and Parked are emitted separately so the
     * ordinary "Show N more" cap cannot hide their disclosures.
     */
    const emitSessionsWithKindLabels = (sessions: readonly GhostexSession[], groupId: string): void => {
      const labelledSections = new Set<SessionKindSection>();
      for (const session of sessions) {
        const section = sectionOf(session);
        if (section === 'sessions' || section === 'terminals') emitDraftSection();
        const kindCollapseKey = sessionKindCollapseKey(projectKey, section);
        const unlabelled = section === 'sessions' && loneSessionsSection;
        // Drafts, Working, Parked and Snoozed start folded (gx-core sidebar_view/inputs.rs). The Autopilot list has no
        // headings: every row shows.
        const kindCollapsed =
          unlabelled || autopilotRows === 'only'
            ? false
            : section === 'drafts'
              ? !expandedDraftSessionKeys.has(kindCollapseKey)
              : FOLDED_FIRST.includes(section)
                ? !expandedParkedSessionKeys.has(kindCollapseKey)
                : collapsedSessionKindKeys.has(kindCollapseKey);
        if (!labelledSections.has(section) && !unlabelled && autopilotRows !== 'only') {
          labelledSections.add(section);
          items.push({
            type: 'SESSION_KIND_LABEL',
            key: `kind:${kindCollapseKey}`,
            machineId,
            projectKey,
            section,
            kindCollapseKey,
            label: SESSION_KIND_LABELS[section],
            collapsed: kindCollapsed,
            status: countSectionSessions(
              sectionPool.filter((candidate) => sectionOf(candidate) === section),
              summary.capabilities,
              crews,
              ownRows,
            ),
            collectionColor,
          });
        }
        if (kindCollapsed || isFolded(session)) continue;
        items.push(sessionItem(session, groupId));
      }
    };

    // Drafts, then Working, sit above the first Sessions row (gx-core sidebar_view/inputs.rs section order).
    let didEmitDraftSection = false;
    const emitDraftSection = (): void => {
      if (didEmitDraftSection) return;
      didEmitDraftSection = true;
      emitSessionsWithKindLabels(draftSessions, '');
      emitSessionsWithKindLabels(workingSessions, '');
    };

    if (namedGroups.length === 0) {
      /**
       * CDXC:Projects 2026-10-13 DECISION: User: "remove this feature, no more show less / show
       * more." A project and the Chats collection always list every session; the 6-row collapse,
       * its "Show N more" row and the saved collapsed lists are gone (gx-core sidebar_view/sections.rs
       * holds the desktop's half). Section headings still collapse.
       */
      emitSessionsWithKindLabels(shownProjectSessions, legacyGroupId);
      emitDraftSection();
      emitSessionsWithKindLabels(parkedSessions, '');
      emitSessionsWithKindLabels(snoozedSessions, '');
      return;
    }

    // Grouped project: ungrouped "main" sessions first, then named groups in
    // order with subsection ordering and new sessions first inside Sessions; other members keep sessionIds order.
    const sessionsById = new Map<string, GhostexSession>();
    for (const session of projectSessions) sessionsById.set(session.sessionId, session);
    const claimedSessionIds = new Set<string>();
    for (const group of namedGroups) {
      for (const sessionId of group.sessionIds) claimedSessionIds.add(sessionId);
    }
    emitSessionsWithKindLabels(
      projectSessions.filter((session) => !claimedSessionIds.has(session.sessionId)),
      legacyGroupId,
    );
    emitDraftSection();
    for (const group of namedGroups) {
      const groupSessions: GhostexSession[] = [];
      for (const sessionId of group.sessionIds) {
        const session = sessionsById.get(sessionId);
        if (session !== undefined) groupSessions.push(session);
      }
      if (groupSessions.length === 0) continue;
      groupSessions.sort(
        (left, right) =>
          sessionKindRank(left) - sessionKindRank(right) ||
          pinnedRank(left) - pinnedRank(right) ||
          terminalRank(left) - terminalRank(right) ||
          (isNewSidebarSession(left, nowMs) || isNewSidebarSession(right, nowMs)
            ? compareForSidebarOrder(left, right, nowMs)
            : 0),
      );
      const groupTree = nestCoordinatorThreads(
        groupSessions,
        summary.capabilities,
        expandedCoordinatorKeys,
        kindSection,
        expandedCoordinatorOlderKeys,
        nowMs,
        isActive,
        input.expandedCoordinatorKeys === undefined ? null : `${input.machineId}\n${projectKey}`,
      );
      for (const [key, value] of groupTree.nesting) nesting.set(key, value);
      const collapseKey = groupCollapseKey(projectKey, group.groupId);
      const groupCollapsed = !expandedGroupKeys.has(collapseKey);
      items.push({
        type: 'GROUP_HEADER',
        key: `group:${collapseKey}`,
        machineId,
        projectKey,
        projectId,
        groupId: group.groupId,
        groupCollapseKey: collapseKey,
        title: group.title,
        count: ownRowCount(groupSessions, ownRows),
        collapsed: groupCollapsed,
        containsActive: groupCollapsed && groupSessions.some(isActive),
        status: headerStatusCounts(countSessions(groupSessions, summary.capabilities, crews, ownRows)),
        collectionColor,
      });
      if (groupCollapsed) continue;
      for (const session of groupTree.sessions) {
        if (isFolded(session)) continue;
        items.push({ ...sessionItem(session, group.groupId), inSessionGroup: true });
      }
    }
    emitSessionsWithKindLabels(parkedSessions, '');
    emitSessionsWithKindLabels(snoozedSessions, '');
  };

  /*
   * Top-level layout mirrors the desktop reference sidebar: a "Projects"
   * section label with colored collection panels (members in project order)
   * followed by ungrouped project cards.
   */
  if (summary.sessions.length === 0 && summary.projects.length === 0) return items;

  const emittedProjectKeys = new Set<string>();

  const projectSessions = orderedProjectKeys.flatMap((projectKey) => sessionsByProjectKey.get(projectKey) ?? []);
  const projectCounts = countSessions(projectSessions, summary.capabilities, crews, ownRows);
  /*
   * Projects is the page itself, not a disclosure: collapsing it would leave
   * the drawer empty, so the header carries no caret and this section is
   * always emitted expanded.
   */
  items.push({
    type: 'SECTION_LABEL',
    key: 'section:projects',
    machineId,
    section: 'projects',
    title: SessionCopy.projectsSectionTitle,
    collapsed: false,
    workingCount: projectCounts.workingCount,
    attentionCount: projectCounts.attentionCount - projectCounts.questionCount,
    questionCount: projectCounts.questionCount,
    approvalCount: projectCounts.approvalCount,
    backgroundWorkCount: projectCounts.backgroundWorkCount,
    awakeCount: projectCounts.awakeCount,
  });

  /*
   * CDXC:Chief 2026-11-08 SEE-ALSO: the DECISIONs in packages/gx-core/src/sidebar_view/chief.rs and assemble.rs. The
   * home project leads the list, outside any collection, as Ghostex AI's row, and the chats without a project stand
   * under it, in Active projects too.
   */
  const leading = [
    ...summary.projects.filter((project) => project.isHome === true),
    ...summary.projects.filter((project) => project.isHome !== true && standsAtHome(project)),
  ];
  for (const project of leading) {
    const key = `id:${project.projectId}`;
    if (!sessionsByProjectKey.has(key)) continue;
    emittedProjectKeys.add(key);
    emitProject(key);
  }

  for (const collection of summary.projectCollections) {
    const memberKeys = collection.projectIds
      .map((projectId) => `id:${projectId}`)
      .filter((key) => sessionsByProjectKey.has(key) && !emittedProjectKeys.has(key));
    if (memberKeys.length === 0) continue;
    const collectionSessions: GhostexSession[] = [];
    for (const key of memberKeys) {
      collectionSessions.push(...(sessionsByProjectKey.get(key) ?? []));
    }
    const counts = countSessions(collectionSessions, summary.capabilities, crews, ownRows);
    const collectionCollapsed = !expandedCollectionIds.has(collection.collectionId);
    items.push({
      type: 'COLLECTION_HEADER',
      key: `collection:${collection.collectionId}`,
      machineId,
      collectionId: collection.collectionId,
      title: collection.title,
      color: collection.color,
      collapsed: collectionCollapsed,
      projectCount: memberKeys.length,
      projectsWithoutSessions: memberKeys.filter((key) => (sessionsByProjectKey.get(key) ?? []).length === 0).length,
      sessionCount: ownRowCount(collectionSessions, ownRows),
      workingCount: counts.workingCount,
      attentionCount: counts.attentionCount - counts.questionCount,
      questionCount: counts.questionCount,
      approvalCount: counts.approvalCount,
      backgroundWorkCount: counts.backgroundWorkCount,
      awakeCount: counts.awakeCount,
      containsActive: collectionCollapsed && collectionSessions.some(isActive),
    });
    for (const key of memberKeys) emittedProjectKeys.add(key);
    if (collectionCollapsed) continue;
    for (const key of memberKeys) {
      emitProject(key, collection.color);
    }
  }

  for (const projectKey of orderedProjectKeys) {
    if (emittedProjectKeys.has(projectKey)) continue;
    emitProject(projectKey);
  }
  return withOlderThreadRows(items);
}

/**
 * The project's header as its card in the Project list would carry it, for the Unified list, which has no header: its
 * agent picker and a session menu's Actions…. A project in a saved collection has a header only while that collection
 * is open, as the Project list draws it; `throughCollections` opens the project's collections for the lookup, so the
 * header does not depend on how the collection is folded (Actions… and the agent pickers use it). The project's own
 * folder is looked up with copies of a repository unmerged, since the Project list folds every copy but the first into
 * one entry and a picked copy (New session, the agent menu's project row, a Unified group) would have no header. A
 * folder only a worker made a project has one too, though the list leaves it out: the worker's menus act in it.
 */
export function projectHeaderOf(
  machineId: string,
  summary: GhostexMobileSummary,
  projectId: string,
  { throughCollections = false }: { throughCollections?: boolean } = {},
): ProjectHeaderItem | null {
  const items = buildDrawerItems({
    machineId,
    // A worktree's own header, which the Project list may fold into its parent's (grouping.ts), and a repository
    // copy's own, which Merge copies of the same repository folds into the first copy's.
    summary: { ...summary, worktreeSessionsInProject: false, mergeRepositoryCopies: false },
    keepWorkerFolders: true,
    nowMs: Date.now(),
    expandedProjectKeys: new Set([`id:${projectId}`]),
    expandedCollectionIds: new Set(
      throughCollections
        ? summary.projectCollections
            .filter((collection) => collection.projectIds.includes(projectId))
            .map((collection) => collection.collectionId)
        : [],
    ),
    expandedGroupKeys: new Set(),
    collapsedSessionKindKeys: new Set(),
  });
  for (const item of items) {
    if (item.type === 'PROJECT_HEADER' && item.projectId === projectId) return item;
  }
  return null;
}
