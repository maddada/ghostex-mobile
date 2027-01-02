/**
 * Sessions drawer list assembly: turns the selected machine's
 * `buildDrawerItems` output into a list of render BLOCKS matching the desktop
 * layered-panel skin — plain rows (section labels and state cards), project
 * cards (header + child rows in one bordered card), and collection panels
 * (tinted panel containing member project cards).
 *
 * It is one list of every connected computer (`everyComputerList`, contract/mergedComputers.ts), as the desktop's
 * sidebar is, filtered to the shown workspace and then to the picked Space.
 *
 * CDXC:RemoteMachines 2027-01-02 DECISION:
 * User, of the old way with a tab for each computer (Sessions list › Computers, "A tab each"): "separating the list by
 * the computer we need to take it out", then "Take it out everywhere" (Q4283), on the computer and the phone together.
 * The setting, the tabs and the synced value's part in the list are gone; a computer of an older version that still
 * sends it is shown in the one list. The computer the app remembers (machines/store.ts `selectedMachineId`) only leads
 * the list: its projects come first, and its workspace and Sort & Filter are the list's. This supersedes the
 * tabs of 2026-11-02 and 2026-11-12.
 * SEE-ALSO: packages/gx-core/src/sidebar_view/merged.rs (the computer's).
 */

import {
  buildDrawerItems,
  countTileStatus,
  workingCrews,
  isAutopilotRowOf,
  NO_TILE_STATUS,
  stateCardItem,
  type CollectionHeaderItem,
  type DrawerItem,
  type MachineFoldInfo,
  type ProjectHeaderItem,
  type SessionItem,
  type TileStatusCounts,
} from '../../contract/grouping';
import { projectListSummary } from '../../contract/sideChatNeeds';
import { chiefComputer, chiefSessionIn } from '../../contract/chief';
import { elsewhereDot, ghostexAiStatus, mostUrgent, type GhostexAiStatus } from '../../contract/ghostexAiElsewhere';
import { computerShortName } from '../../machines/computerShortNames';
import { chiefCrew, coordinatorRowKey } from '../../contract/coordinatorTree';
import { homeChatsOf } from '../../contract/homeChats';
import { creatingCopy, mergeComputers, type MergedComputers, type SessionOrigin } from '../../contract/mergedComputers';
import { matchesTagFilters } from '../../contract/sessionTagList';
import { effectiveSessionTag } from '../../contract/sessionTags';
import { visibleSessions, type GhostexMobileSummary } from '../../contract/mobileSummary';
import { StateCardCopy } from '../../copy';
import { listAnswers } from '../../inventory/listAnswers';
import type { MachineInventory } from '../../inventory/store';
import { machineDisplayLabel, machineName, type MachineRecord } from '../../machines/store';
import { ACTIVE_SPACE_ID } from '../../spaces/activeProjects';
import {
  copyKey,
  leaveOutComputers,
  NOTHING_HIDDEN,
  withoutUnshownProjects,
  type HiddenComputers,
} from './shownComputers';
import { filterSummaryForSpace } from '../../spaces/spaceFilter';
import { filterSummaryForWorkspace } from '../../workspaces/workspaceFilter';

export type ProjectCardBlock = {
  header: ProjectHeaderItem;
  children: DrawerItem[];
};

export type DrawerBlock =
  | { kind: 'row'; listKey: string; machineId: string; item: DrawerItem }
  | { kind: 'project'; listKey: string; machineId: string; card: ProjectCardBlock }
  | {
      kind: 'collection';
      listKey: string;
      machineId: string;
      header: CollectionHeaderItem;
      projects: ProjectCardBlock[];
    };

export type DrawerCollapseInput = {
  expandedProjectsByMachine: Record<string, string[]>;
  expandedCollectionsByMachine: Record<string, string[]>;
  expandedGroupsByMachine: Record<string, string[]>;
  collapsedSessionKindsByMachine: Record<string, string[]>;
  expandedCoordinatorsByMachine?: Record<string, string[]>;
  expandedCoordinatorOlderByMachine?: Record<string, string[]>;
  expandedParkedSessionKeysByMachine?: Record<string, string[]>;
  expandedDraftSessionKeysByMachine?: Record<string, string[]>;
};

export type DrawerListInput = {
  nowMs?: number;
  /** The open session's attachSessionKey (`<machineId>:<sessionId>`), if any. */
  selectedSessionKey?: string | null;
  /** Enabled machines only; empty means the "no machines" state card. */
  machines: MachineRecord[];
  /** The machine whose content the drawer renders; null falls back to the first. */
  selectedMachineId: string | null;
  /** The main computer (settingsSync/primary.ts), whose Ghostex AI the one list of every computer shows. */
  mainMachineId?: string | null;
  inventoriesByMachineId: Record<string, MachineInventory>;
  /** Resolved Space id for the selected machine (a Space id, or "other"). */
  selectedSpaceId: string;
  /** Resolved workspace id for the selected machine; null when it has no workspaces. */
  selectedWorkspaceId: string | null;
  /** Each other computer's resolved workspace id, for the one list of every computer (null: none). */
  workspaceIdOf?: (machineId: string) => string | null;
  /** The tag filter (./tagFilterStore.ts), already pruned to the tags the list offers; empty keeps every session. */
  tagFilters?: readonly string[];
  /** The tag filter's labels, for its empty card ("No sessions tagged Bug."). */
  tagFilterLabel?: string;
  /** The computers the user hid (./shownComputers.ts); absent hides none. */
  hiddenComputers?: HiddenComputers;
  collapse: DrawerCollapseInput;
  /** The Autopilot list (`autopilotBlocks`) in place of the Project list. */
  autopilot?: boolean;
  /** Each computer's picked short name (machines/computerIcons.ts `shortName`), by machine id. */
  pickedShortNames?: Readonly<Record<string, string | null | undefined>>;
};

/**
 * The tag filter (gx-core sidebar_view/tags.rs `matches_session_filters`, applied in groups.rs): only the sessions
 * carrying a picked tag (or no tag, for No tag), and no project the filter leaves empty, Main Hub included.
 */
export function withTagFilter(
  summary: GhostexMobileSummary,
  filters: readonly string[] | undefined,
): GhostexMobileSummary {
  if (filters === undefined || filters.length === 0) return summary;
  const homeChats = homeChatsOf(summary);
  const sessions = summary.sessions.filter(
    (session) =>
      matchesTagFilters(effectiveSessionTag(session), filters) && !homeChats.onlyInEarlierChats(session),
  );
  const withSessions = new Set(sessions.map(homeChats.placeOf));
  const parentOf = new Map(summary.projects.map((project) => [project.projectId, project.worktreeParentProjectId]));
  for (const projectId of [...withSessions]) {
    const parent = parentOf.get(projectId);
    if (parent !== undefined && parent.length > 0) withSessions.add(parent);
  }
  return {
    ...summary,
    homeChatProjectIds: [...homeChats.projectIds],
    sessions,
    projects: summary.projects.filter((project) => withSessions.has(project.projectId)),
  };
}

/** The empty card while hidden computers leave nothing (gx-core assemble.rs `empty_state`). */
function hiddenComputersBlock(machineId: string, input: Pick<DrawerListInput, 'machines' | 'hiddenComputers'>): DrawerBlock {
  const hidden = new Set(input.hiddenComputers?.machines);
  const none = input.machines.every((machine) => hidden.has(machine.id));
  return rowBlock(machineId, {
    ...stateCardItem(
      'empty',
      none ? 'No computer is picked' : 'Nothing on the computers shown here',
      'Choose them in Sort & Filter › Computers.',
      'Show every computer',
    ),
    hiddenComputers: true,
  });
}

/** The empty card while the tag filter leaves nothing (gx-core assemble.rs's "No sessions tagged X."). */
function tagFilterEmptyBlock(machineId: string, label: string | undefined): DrawerBlock {
  return rowBlock(
    machineId,
    {
      ...stateCardItem(
        'empty',
        `No sessions tagged ${label ?? 'that'}`,
        'Long-press a session and pick Tag As to tag it.',
        'Clear the filter',
      ),
      tagFilter: true,
    },
  );
}

function connectingBlock(machine: MachineRecord): DrawerBlock {
  const copy = StateCardCopy.connecting;
  return rowBlock(
    machine.id,
    stateCardItem('connecting', copy.title, copy.body(machineDisplayLabel(machine)), copy.actionHint),
  );
}

function failureBlock(machine: MachineRecord, inventory: MachineInventory | undefined): DrawerBlock {
  const copy = StateCardCopy.failure;
  return rowBlock(
    machine.id,
    stateCardItem('failure', copy.title, inventory?.lastError ?? copy.fallbackBody, copy.actionHint),
  );
}

/** What stands in for "No sessions yet" while `machines` have not answered (inventory/listAnswers.ts); null once they have. */
function unansweredBlock(
  selected: MachineRecord,
  machines: readonly MachineRecord[],
  inventoriesByMachineId: Record<string, MachineInventory>,
): DrawerBlock | null {
  const answers = listAnswers(machines, inventoriesByMachineId);
  if (answers === 'loading') return connectingBlock(selected);
  return answers === 'noneAnswered' ? failureBlock(selected, inventoriesByMachineId[selected.id]) : null;
}

function rowBlock(machineId: string, item: DrawerItem): DrawerBlock {
  return { kind: 'row', listKey: `${machineId}:${item.key}`, machineId, item };
}

function isProjectChild(item: DrawerItem): boolean {
  return (
    item.type === 'PROJECT_EMPTY' ||
    item.type === 'GROUP_HEADER' ||
    item.type === 'SESSION' ||
    item.type === 'SESSION_KIND_LABEL' ||
    item.type === 'COORDINATOR_OLDER'
  );
}

/**
 * The mobile Sessions page starts at the project list: the "Projects" header row is gone.
 *
 * CDXC:Sessions 2026-10-08 DECISION:
 * User: "Please remove the 'Projects' header in the sessions list and instead make holding on the machine itself at the top do what the 3 dots button next to Projects does." The list draws no section header rows; the machine menu (long press on the machine tab or the page title) carries the actions the header's ⋮ button had.
 */
function withoutSectionLabels(items: DrawerItem[]): DrawerItem[] {
  return items.filter((item) => item.type !== 'SECTION_LABEL');
}

/** Group the flat builder output into card/panel blocks. */
export function blocksFromItems(machineId: string, items: DrawerItem[]): DrawerBlock[] {
  const blocks: DrawerBlock[] = [];
  let index = 0;

  const collectCard = (header: ProjectHeaderItem): ProjectCardBlock => {
    const children: DrawerItem[] = [];
    while (index < items.length && isProjectChild(items[index])) {
      children.push(items[index]);
      index++;
    }
    return { header, children };
  };

  while (index < items.length) {
    const item = items[index];
    if (item.type === 'COLLECTION_HEADER') {
      index++;
      const projects: ProjectCardBlock[] = [];
      while (index < items.length) {
        const member = items[index];
        if (member.type !== 'PROJECT_HEADER' || member.collectionColor === undefined) break;
        index++;
        projects.push(collectCard(member));
      }
      blocks.push({
        kind: 'collection',
        listKey: `${machineId}:${item.key}`,
        machineId,
        header: item,
        projects,
      });
      continue;
    }
    if (item.type === 'PROJECT_HEADER') {
      index++;
      blocks.push({
        kind: 'project',
        listKey: `${machineId}:${item.key}`,
        machineId,
        card: collectCard(item),
      });
      continue;
    }
    blocks.push(rowBlock(machineId, item));
    index++;
  }
  return blocks;
}

function inWorkspace(summary: GhostexMobileSummary, workspaceId: string | null): GhostexMobileSummary {
  return projectListSummary(workspaceId === null ? summary : filterSummaryForWorkspace(summary, workspaceId));
}

function machineBlocks(
  machine: MachineRecord,
  inventory: MachineInventory | undefined,
  selectedSpaceId: string,
  selectedWorkspaceId: string | null,
  collapse: DrawerCollapseInput,
  nowMs: number,
  selectedSessionKey: string | null,
  tagFilters?: readonly string[],
  tagFilterLabel?: string,
): DrawerBlock[] {
  if (inventory === undefined || (inventory.summary === null && !inventory.hasLoaded)) return [connectingBlock(machine)];
  if (inventory.summary === null) return [failureBlock(machine, inventory)];
  const items = withoutSectionLabels(
    buildDrawerItems({
      machineId: machine.id,
      nowMs,
      activeSessionId: selectedSessionKey?.startsWith(`${machine.id}:`)
        ? selectedSessionKey.slice(machine.id.length + 1)
        : null,
      expandedDraftSessionKeys: new Set(collapse.expandedDraftSessionKeysByMachine?.[machine.id] ?? []),
      summary: withTagFilter(
        filterSummaryForSpace(inWorkspace(inventory.summary, selectedWorkspaceId), selectedSpaceId),
        tagFilters,
      ),
      expandedProjectKeys: new Set(collapse.expandedProjectsByMachine[machine.id] ?? []),
      expandedCollectionIds: new Set(collapse.expandedCollectionsByMachine[machine.id] ?? []),
      expandedGroupKeys: new Set(collapse.expandedGroupsByMachine[machine.id] ?? []),
      collapsedSessionKindKeys: new Set(collapse.collapsedSessionKindsByMachine[machine.id] ?? []),
      expandedParkedSessionKeys: new Set(collapse.expandedParkedSessionKeysByMachine?.[machine.id] ?? []),
      expandedCoordinatorKeys: new Set(collapse.expandedCoordinatorsByMachine?.[machine.id] ?? []),
      expandedCoordinatorOlderKeys: new Set(collapse.expandedCoordinatorOlderByMachine?.[machine.id] ?? []),
      autopilotRows: 'apart',
    }),
  );
  if (items.length === 0) {
    const unknown = unansweredBlock(machine, [machine], { [machine.id]: inventory });
    if (unknown !== null) return [unknown];
    if ((tagFilters?.length ?? 0) > 0) return [tagFilterEmptyBlock(machine.id, tagFilterLabel)];
    return [
      rowBlock(
        machine.id,
        stateCardItem('empty', StateCardCopy.empty.title, StateCardCopy.empty.body, StateCardCopy.empty.actionHint),
      ),
    ];
  }
  return withOneChiefRow(blocksFromItems(machine.id, items), {
    leadMachineId: machine.id,
    mainMachineId: null,
    summaryOf: () => inventory.summary,
    statusOn: () => null,
    merged: null,
    nowMs,
  });
}

/**
 * The computer the Sessions screen draws its Project list, Space row and Sort & Filter for: the selected computer,
 * unless it can't give a list and another listed computer can, then the first connected one with a list.
 *
 * "Can't give a list": it is not one of the listed computers (none picked, hidden, a Cloud Box's id), or its read
 * failed with nothing read yet. A computer still on its first read keeps its place, so the list doesn't hop to
 * another computer while the app starts. With no other list it stays, and its own state card and notice speak.
 *
 * CDXC:RemoteMachines 2026-11-19: user, "i can't see my sessions on android". The selected computer was the one
 * that couldn't connect (a red cloud icon), so the list was its failure card alone, which the screen hides behind
 * the notice line, and the line is left out while its red icon shows (2026-11-15): the list was empty, with no
 * Space row, while two other computers were connected.
 */
export function listMachine(
  selected: MachineRecord | null,
  machines: readonly MachineRecord[],
  inventoriesByMachineId: Record<string, MachineInventory>,
): MachineRecord | null {
  const listed = selected === null ? undefined : machines.find((entry) => entry.id === selected.id);
  if (listed !== undefined) {
    const inventory = inventoriesByMachineId[listed.id];
    if (inventory === undefined || inventory.summary !== null || inventory.lastError === null) return listed;
  }
  const withList = machines.filter((entry) => inventoriesByMachineId[entry.id]?.summary != null);
  const anchor = withList.find((entry) => inventoriesByMachineId[entry.id]?.lastError === null) ?? withList[0];
  return anchor ?? selected;
}

export function buildDrawerList(input: DrawerListInput): DrawerBlock[] {
  const { machines, selectedMachineId, inventoriesByMachineId, selectedSpaceId, selectedWorkspaceId, collapse } = input;
  if (machines.length === 0) {
    return [
      rowBlock(
        '',
        stateCardItem(
          'noMachines',
          StateCardCopy.noMachines.title,
          StateCardCopy.noMachines.body,
          StateCardCopy.noMachines.actionHint,
        ),
      ),
    ];
  }
  const machine = machines.find((entry) => entry.id === selectedMachineId) ?? machines[0];
  if (input.autopilot === true) return autopilotBlocks(input, machine);
  const merged = everyComputerList(input, machine);
  if (merged !== null) return mergedBlocks(input, machine, merged);
  return machineBlocks(
    machine,
    inventoriesByMachineId[machine.id],
    selectedSpaceId,
    selectedWorkspaceId,
    collapse,
    input.nowMs ?? Date.now(),
    input.selectedSessionKey ?? null,
    input.tagFilters,
    input.tagFilterLabel,
  );
}

/**
 * Whether the Project list leaves out projects without sessions: the synced Hide projects without sessions, laid
 * over the computer's summary (settingsSync/sidebarOrganization.ts).
 */
export function hidesProjectsWithoutSessions(summary: GhostexMobileSummary | null | undefined): boolean {
  return summary?.sidebarHideProjectsWithoutSessions === true;
}

/**
 * The list without a No project section that holds no session.
 *
 * CDXC:Projects 2026-12-27 DECISION:
 * User: "let's please not show "No Project" session if there's no sessions inside it". It comes with its first session and goes with its last one, whatever Hide projects without sessions says, as on the desktop (gx-core `is_empty_no_project`, sidebar_view/assemble.rs). New Chat in the New session sheet starts one. Supersedes Q5283 A (2026-11-27), under which it always showed.
 */
function withoutEmptyNoProject(blocks: DrawerBlock[]): DrawerBlock[] {
  const isEmpty = (block: DrawerBlock): boolean =>
    block.kind === 'project' && block.card.header.isNoProject === true && block.card.header.sessionCount === 0;
  return blocks.some(isEmpty) ? blocks.filter((block) => !isEmpty(block)) : blocks;
}

/**
 * Hide projects without sessions: the list without project cards that draw no session, and how many it left out,
 * for the Show all projects row (`sidebar_view/assemble.rs` on desktop).
 *
 * The card decides, not the session list: a card draws its own sessions plus those of its worktrees and of the
 * repository copies merged into it (`header.sessionCount`, in any state), so a project whose sessions all live
 * in a worktree or a merged copy stays. Main Hub's home card always stays, as on the desktop.
 *
 * CDXC:Sidebar 2026-10-31 DECISION:
 * User (Q851, "show all row"; Q856): the Project list has the same Show all projects row. With `showAll` they come back in their own places and the row stays, as the way back. Since 2026-11-09 the phone has its own switch for it (`sessionsListHideProjectsWithoutSessions`).
 */
export function hideProjectsWithoutSessions(
  blocks: DrawerBlock[],
  hide: boolean,
  showAll: boolean,
): { blocks: DrawerBlock[]; emptyProjects: number } {
  const shown = withoutEmptyNoProject(blocks);
  if (!hide) return { blocks: shown, emptyProjects: 0 };
  // Ghostex AI's row and a GBot stay without sessions.
  const hasSessions = (card: ProjectCardBlock): boolean =>
    card.header.isHome === true || card.header.gbot !== undefined || card.header.sessionCount > 0;
  let emptyProjects = 0;
  const kept: DrawerBlock[] = [];
  for (const block of shown) {
    if (block.kind === 'project') {
      if (hasSessions(block.card)) kept.push(block);
      else emptyProjects += 1;
    } else if (block.kind === 'collection') {
      // A folded collection draws no cards, so its header knows which members are empty.
      const projects = block.projects.filter(hasSessions);
      const empty = block.header.projectsWithoutSessions;
      emptyProjects += empty;
      if (block.header.projectCount - empty > 0) kept.push({ ...block, projects });
    } else {
      kept.push(block);
    }
  }
  return { blocks: showAll ? shown : kept, emptyProjects };
}

/**
 * Whether a computer beside the selected one gives the one list its rows: its last ones stay while it can't be reached,
 * as on the desktop, and wear it (machines/awayComputers.ts), unless the user has them hidden. Until 2026-12-28 they left
 * the list at once, so a computer that fell asleep looked like chats that were gone.
 */
function givesRows(inventory: MachineInventory | undefined, listSummary: GhostexMobileSummary | null): boolean {
  return (
    inventory?.summary != null && (inventory.lastError === null || listSummary?.hideDisconnectedMachines !== true)
  );
}

/**
 * Whether the Project list is one list of every connected computer (contract/mergedComputers.ts), and that list's
 * summary before any Space: while another computer is connected, and always for Active projects. Each computer is read
 * in its own shown workspace. `null`: the phone has only this one computer's list.
 */
export function everyComputerList(
  input: Pick<
    DrawerListInput,
    'machines' | 'inventoriesByMachineId' | 'selectedWorkspaceId' | 'workspaceIdOf' | 'selectedSpaceId' | 'hiddenComputers'
  >,
  selected: MachineRecord,
): MergedComputers | null {
  const ownInventory = input.inventoriesByMachineId[selected.id];
  const ownSummary = ownInventory?.summary ?? null;
  if (ownSummary === null) return null;
  /*
   * CDXC:RemoteMachines 2026-11-15 DECISION (packages/gx-core/src/sidebar_view/merged.rs): with Hide sessions and
   * projects from computers that aren't connected on, a computer's last rows leave the list while it is not connected,
   * and come back once it answers; off (the default), every computer keeps them (`givesRows`). The selected computer's
   * settings still drive the list, so its summary stays the list's first, with no sessions and only Main Hub's project.
   */
  const ownOffline = ownSummary.hideDisconnectedMachines === true && (ownInventory?.lastError ?? null) !== null;
  const own: GhostexMobileSummary = ownOffline
    ? { ...ownSummary, sessions: [], projects: ownSummary.projects.filter((project) => project.isHome === true) }
    : ownSummary;
  const others = input.machines.filter((machine) => {
    if (machine.id === selected.id) return false;
    return givesRows(input.inventoriesByMachineId[machine.id], ownSummary);
  });
  const active = input.selectedSpaceId === ACTIVE_SPACE_ID;
  if (!active && others.length === 0 && !ownOffline) return null;
  const ownShown = inWorkspace(own, input.selectedWorkspaceId);
  const computers = [
    { machineId: selected.id, summary: ownShown },
    ...others.map((machine) => ({
      machineId: machine.id,
      summary: withoutSpacesFiledElsewhere(
        inWorkspace(input.inventoriesByMachineId[machine.id]!.summary!, input.workspaceIdOf?.(machine.id) ?? null),
        own,
        ownShown,
      ),
    })),
  ];
  const hidden = input.hiddenComputers ?? NOTHING_HIDDEN;
  const hides = hidden.machines.length + hidden.copies.length > 0 && input.machines.length > 1;
  const shown = hides ? leaveOutComputers(computers, hidden) : null;
  const every = mergeComputers(shown?.computers ?? computers);
  const merged = shown === null ? every : withoutUnshownProjects(every, shown.leftOut);
  // The left-out selected computer gives the list nothing, so it is not one of the computers project headers name.
  return ownOffline ? { ...merged, computerCount: others.length } : merged;
}

/**
 * Another computer's summary without the Spaces the selected computer files in a workspace it is not showing, matched
 * as `unionSpaces` (contract/mergedComputers.ts) matches them: by id, else by name. A name the shown Spaces also use
 * still joins, and a Space the selected computer does not have joins as before. The projects filed in such a Space
 * (directly, through their group, or as a worktree of such a project) leave with it, with their sessions, instead of
 * falling to Other.
 *
 * CDXC:Workspaces 2026-11-21 SEE-ALSO: the WHY and the DECISION (option b) at `OtherWorkspaceSpaces` in
 * packages/gx-core/src/sidebar_view/merged.rs. Settings sync gives every computer the same Spaces but not their
 * workspace, so the other computer holds a Work Space in its own default workspace, and the one list showed it (empty)
 * in Personal too, and its projects under Other.
 */
function withoutSpacesFiledElsewhere(
  theirs: GhostexMobileSummary,
  own: GhostexMobileSummary,
  ownShown: GhostexMobileSummary,
): GhostexMobileSummary {
  const key = (name: string) => name.trim().toLowerCase();
  const shownIds = new Set(ownShown.sidebarSpaces.order);
  const shownNames = new Set(Object.values(ownShown.sidebarSpaces.spaces).map((space) => key(space.name)));
  const elsewhere = Object.values(own.sidebarSpaces.spaces).filter((space) => !shownIds.has(space.spaceId));
  if (elsewhere.length === 0) return theirs;
  const elsewhereIds = new Set(elsewhere.map((space) => space.spaceId));
  const elsewhereNames = new Set(elsewhere.map((space) => key(space.name)));
  const keep = (spaceId: string): boolean => {
    const space = theirs.sidebarSpaces.spaces[spaceId];
    if (space === undefined) return false;
    if (shownIds.has(spaceId)) return true;
    if (elsewhereIds.has(spaceId)) return false;
    return shownNames.has(key(space.name)) || !elsewhereNames.has(key(space.name));
  };
  const order = theirs.sidebarSpaces.order.filter(keep);
  if (order.length === theirs.sidebarSpaces.order.length) return theirs;
  const spaces = Object.fromEntries(order.map((spaceId) => [spaceId, theirs.sidebarSpaces.spaces[spaceId]!]));
  // The projects the left-out Spaces hold, directly or through a group; a worktree follows its parent.
  const filed = new Set<string>();
  for (const spaceId of theirs.sidebarSpaces.order) {
    const space = theirs.sidebarSpaces.spaces[spaceId];
    if (space === undefined || keep(spaceId)) continue;
    for (const projectId of space.memberProjectIds) filed.add(projectId);
    for (const collection of theirs.projectCollections) {
      if (space.memberCollectionIds.includes(collection.collectionId)) {
        for (const projectId of collection.projectIds) filed.add(projectId);
      }
    }
  }
  const leaves = (projectId: string, parentProjectId: string) =>
    filed.has(parentProjectId.length > 0 ? parentProjectId : projectId);
  const projects = theirs.projects.filter(
    (project) => project.autopilotSupervisorProject === true || !leaves(project.projectId, project.worktreeParentProjectId),
  );
  const kept = new Set(projects.map((project) => project.projectId));
  const known = new Set(theirs.projects.map((project) => project.projectId));
  const { placeOf, projectIds: homeChatProjectIds } = homeChatsOf(theirs);
  const sessions = theirs.sessions.filter((session) => {
    const place = placeOf(session);
    return !known.has(place) || kept.has(place);
  });
  return { ...theirs, homeChatProjectIds: [...homeChatProjectIds], projects, sessions, sidebarSpaces: { order, spaces } };
}

/** Each drawn row of the one list given back its own computer, and each entry's header its creating copy. */
function withOrigins(
  items: DrawerItem[],
  merged: MergedComputers,
  listMachineId: string,
  inventories: Record<string, MachineInventory>,
): DrawerItem[] {
  const summaryOf = (machineId: string) => inventories[machineId]?.summary ?? null;
  const answers = (machineId: string) => (inventories[machineId]?.lastError ?? null) === null;
  const chatsOn = new Map<string, string[]>();
  const { placeOf } = homeChatsOf(merged.summary);
  for (const session of merged.summary.sessions) {
    const on = merged.origins.get(session)?.machineId;
    if (on === undefined) continue;
    const place = placeOf(session);
    const known = chatsOn.get(place);
    if (known === undefined) chatsOn.set(place, [on]);
    else if (!known.includes(on)) known.push(on);
  }
  return items.map((drawn): DrawerItem => {
    const item =
      drawn.type === 'PROJECT_HEADER' && chatsOn.has(drawn.projectId)
        ? { ...drawn, chatsOn: chatsOn.get(drawn.projectId) }
        : drawn;
    if (item.type === 'SESSION') {
      const origin = merged.origins.get(item.session);
      if (origin === undefined || origin.machineId === listMachineId) return item;
      return {
        ...item,
        machineId: origin.machineId,
        // The list's folds were read under the list's copy, whose project may be renamed to the entry's.
        listCoordinatorKey: coordinatorRowKey(item.session),
        session: origin.session,
        capabilities: origin.capabilities,
        projectId: origin.session.projectId,
      };
    }
    if (item.type === 'PROJECT_HEADER' && item.isNoProject === true) {
      // The one No project entry names no computer (its rows carry theirs), and its New Chat starts on the list's
      // computer, not on the copy a chat last started in (gx-core merged.rs `is_one_no_project_entry`, Q313); only a
      // list whose computer has no No project of its own creates on the entry's first copy.
      const copy = merged.copies.get(item.projectId)?.[0];
      if (copy === undefined || (copy.machineId === listMachineId && copy.projectId === item.projectId)) return item;
      const theirs = summaryOf(copy.machineId);
      return {
        ...item,
        actionTarget: copy,
        agents: theirs?.agents ?? item.agents,
        quickActions: theirs?.quickActionsByProject[copy.projectId] ?? [],
      };
    }
    if (item.type === 'PROJECT_HEADER') {
      // While the list holds more than one computer every project names its computers with their icons after its
      // title, one on a single computer too (gx-core view.rs `MachineChip`, CDXC:RemoteMachines 2026-11-15 in
      // sidebar_view/merged.rs).
      const everyCopy = merged.copies.get(item.projectId) ?? [];
      const machineIds = [...new Set(everyCopy.map((copy) => copy.machineId))];
      const { leftOut } = merged;
      const computers = everyCopy
        .filter((copy) => leftOut?.machines.has(copy.machineId) !== true)
        .map((copy) => {
          const key = copyKey(copy.machineId, copy.projectId);
          return { ...copy, hidden: leftOut?.copies.has(key) === true, wait: leftOut?.copyWaits.get(key) ?? null };
        });
      const withMachines =
        machineIds.length > 1 || (machineIds.length > 0 && merged.computerCount > 1)
          ? { ...item, machineIds, everyCopy, computers }
          : item;
      const copy = creatingCopy(merged, item.projectId, answers);
      if (copy === null || (copy.machineId === listMachineId && copy.projectId === item.projectId)) return withMachines;
      const theirs = summaryOf(copy.machineId);
      return {
        ...withMachines,
        actionTarget: copy,
        closeTarget: computers[0] ?? everyCopy[0],
        agents: theirs?.agents ?? item.agents,
        quickActions: theirs?.quickActionsByProject[copy.projectId] ?? [],
      };
    }
    if (item.type === 'GROUP_HEADER') {
      const copy = merged.copies.get(item.projectId)?.[0];
      if (copy === undefined || (copy.machineId === listMachineId && copy.projectId === item.projectId)) return item;
      return { ...item, actionTarget: copy };
    }
    return item;
  });
}

/** The open session's id in the one list's summary, on whichever computer it runs; null when the list has it not. */
function focusedInMerged(merged: MergedComputers, focused: string | null): string | null {
  if (focused === null) return null;
  for (const [, origin] of merged.origins) {
    if (focused === `${origin.machineId}:${origin.session.sessionId}`) return origin.session.sessionId;
  }
  return null;
}

/** The one list's summary as the shown Space and the tag filter leave it. */
function shownOfMerged(
  merged: MergedComputers,
  shown: Pick<DrawerListInput, 'selectedSpaceId' | 'tagFilters'> & { nowMs: number; focusedSessionId: string | null },
): GhostexMobileSummary {
  const { nowMs, focusedSessionId } = shown;
  return withTagFilter(
    filterSummaryForSpace(merged.summary, shown.selectedSpaceId, { nowMs, focusedSessionId }),
    shown.tagFilters,
  );
}

/**
 * The sessions the one list of every computer holds in the shown Space under the tag filter, each as its own computer
 * lists it, for "Waiting for you" above that list (`mergedTriageWaits`). `null`: the list is the selected computer's
 * alone.
 */
export function everyComputerSessions(
  input: Parameters<typeof everyComputerList>[0] &
    Pick<DrawerListInput, 'nowMs' | 'selectedSessionKey' | 'tagFilters'>,
  selected: MachineRecord,
): SessionOrigin[] | null {
  const merged = everyComputerList(input, selected);
  if (merged === null) return null;
  const { sessions } = shownOfMerged(merged, {
    selectedSpaceId: input.selectedSpaceId,
    tagFilters: input.tagFilters,
    nowMs: input.nowMs ?? Date.now(),
    focusedSessionId: focusedInMerged(merged, input.selectedSessionKey ?? null),
  });
  // Nothing sent to another computer that can't be reached would arrive, so what waited there does not wait for the user.
  return sessions
    .flatMap((session) => merged.origins.get(session) ?? [])
    .filter(({ machineId }) => machineId === selected.id || input.inventoriesByMachineId[machineId]?.lastError === null);
}

/** The one list of every computer, drawn with the selected computer's folds. */
function mergedBlocks(input: DrawerListInput, selected: MachineRecord, merged: MergedComputers): DrawerBlock[] {
  const nowMs = input.nowMs ?? Date.now();
  const { collapse } = input;
  const focusedSessionId = focusedInMerged(merged, input.selectedSessionKey ?? null);
  const summary = shownOfMerged(merged, {
    selectedSpaceId: input.selectedSpaceId,
    tagFilters: input.tagFilters,
    nowMs,
    focusedSessionId,
  });
  const items = withoutSectionLabels(
    buildDrawerItems({
      machineId: selected.id,
      nowMs,
      activeSessionId: focusedSessionId,
      expandedDraftSessionKeys: new Set(collapse.expandedDraftSessionKeysByMachine?.[selected.id] ?? []),
      summary,
      expandedProjectKeys: new Set(collapse.expandedProjectsByMachine[selected.id] ?? []),
      expandedCollectionIds: new Set(collapse.expandedCollectionsByMachine[selected.id] ?? []),
      expandedGroupKeys: new Set(collapse.expandedGroupsByMachine[selected.id] ?? []),
      collapsedSessionKindKeys: new Set(collapse.collapsedSessionKindsByMachine[selected.id] ?? []),
      expandedParkedSessionKeys: new Set(collapse.expandedParkedSessionKeysByMachine?.[selected.id] ?? []),
      expandedCoordinatorKeys: new Set(collapse.expandedCoordinatorsByMachine?.[selected.id] ?? []),
      expandedCoordinatorOlderKeys: new Set(collapse.expandedCoordinatorOlderByMachine?.[selected.id] ?? []),
      autopilotRows: 'apart',
    }),
  );
  if (items.length === 0) {
    const unknown = unansweredBlock(selected, input.machines, input.inventoriesByMachineId);
    if (unknown !== null) return [unknown];
    if ((input.tagFilters?.length ?? 0) > 0) return [tagFilterEmptyBlock(selected.id, input.tagFilterLabel)];
    if ((merged.leftOut?.machines.size ?? 0) > 0) return [hiddenComputersBlock(selected.id, input)];
    const copy = input.selectedSpaceId === ACTIVE_SPACE_ID ? StateCardCopy.activeProjectsEmpty : StateCardCopy.empty;
    return [rowBlock(selected.id, stateCardItem('empty', copy.title, copy.body, 'actionHint' in copy ? copy.actionHint : ''))];
  }
  const restored = withOrigins(
    items,
    merged,
    selected.id,
    input.inventoriesByMachineId,
  );
  // Ghostex AI's row stays whatever is hidden; alone it says nothing of why no project is here.
  const onlyGhostexAi = restored.every((item) => item.type !== 'PROJECT_HEADER' || item.isHome === true);
  const note =
    onlyGhostexAi && (merged.leftOut?.machines.size ?? 0) > 0 && (input.tagFilters?.length ?? 0) === 0
      ? [hiddenComputersBlock(selected.id, input)]
      : [];
  const main = input.mainMachineId ?? null;
  const connected = main !== null && input.inventoriesByMachineId[main]?.lastError === null;
  const blocks = withOneChiefRow(blocksFromItems(selected.id, restored), {
    leadMachineId: selected.id,
    mainMachineId: connected ? main : null,
    summaryOf: (machineId) => input.inventoriesByMachineId[machineId]?.summary ?? null,
    statusOn: (machineId) => ghostexAiStatus(input.inventoriesByMachineId[machineId]),
    merged,
    nowMs,
  });
  return [...blocks, ...note];
}

/**
 * Ghostex AI as its one row: of the home card's Ghostex AI chats (one for each computer) the one of the computer the row
 * stands for goes on the header, and the others leave the list for Earlier Chats (contract/chief.ts, CDXC:Chief
 * 2026-12-28 there).
 */
function withOneChiefRow(
  blocks: DrawerBlock[],
  list: {
    leadMachineId: string;
    /** The main computer while it is connected; `null` where the row is the lead's. */
    mainMachineId: string | null;
    summaryOf: (machineId: string) => GhostexMobileSummary | null;
    /** What that computer's Ghostex AI wants. */
    statusOn: (machineId: string) => GhostexAiStatus | null;
    merged: MergedComputers | null;
    nowMs: number;
  },
): DrawerBlock[] {
  const rowOf = (header: ProjectHeaderItem, chiefs: readonly SessionItem[]): ProjectHeaderItem['chiefRow'] => {
    const { mainMachineId: main } = list;
    const chatOn = (machineId: string) => chiefs.find((item) => item.machineId === machineId);
    // The main computer counts while the list shows its home project, and not while the tag filter leaves its chat out.
    const usesMain =
      main !== null &&
      list.merged?.copies.get(header.projectId)?.some((copy) => copy.machineId === main) === true &&
      list.summaryOf(main) !== null &&
      (chatOn(main) !== undefined || chiefSessionIn(list.summaryOf(main)) === null);
    const machineId = chiefComputer({
      main: usesMain ? main : null,
      lead: list.leadMachineId,
      withChat: chiefs.map((item) => item.machineId),
    });
    const item = chatOn(machineId);
    // What the chats left out here want shows on the one that stays.
    const others = mostUrgent(
      chiefs.filter((chief) => chief.machineId !== machineId).map((chief) => list.statusOn(chief.machineId)),
    );
    if (item === undefined) return { machineId, item: null, elsewhere: others };
    const { session, capabilities } = item;
    // A thread on another computer is linked to it only in the merged list (contract/mergedComputers.ts).
    const threadsElsewhere = (list.merged?.summary.sessions ?? [])
      .filter(
        (thread) =>
          thread.coordinatorSessionId === session.sessionId && list.merged?.origins.get(thread)?.machineId !== machineId,
      )
      .map((thread) => ({ ...thread, coordinatorProjectId: session.projectId }));
    const crew = chiefCrew(
      session,
      visibleSessions([...(list.summaryOf(machineId)?.sessions ?? []), ...threadsElsewhere]),
      capabilities,
      list.nowMs,
    );
    const elsewhere = elsewhereDot(others, session, capabilities, crew.nesting?.teamStatus);
    return { machineId, item: { ...item, nesting: crew.nesting, coordinatorBadge: crew.badge }, elsewhere };
  };
  return blocks.map((block) => {
    if (block.kind !== 'project' || block.card.header.isHome !== true) return block;
    const { header, children } = block.card;
    const isChief = (item: DrawerItem): item is SessionItem => item.type === 'SESSION' && item.chiefRow === true;
    return {
      ...block,
      card: {
        header: { ...header, chiefRow: rowOf(header, children.filter(isChief)) },
        children: children.filter((item) => !isChief(item)),
      },
    };
  });
}

/**
 * The Autopilot list's per-computer rows (mirroring gx-core `sidebar_view/chief.rs` `order_machine_kind`): each
 * computer's Autopilot supervisor row reads its computer's name with the computer's icon, this computer's row first,
 * the others after it in list order, each with its threads under it.
 */
function nameHomeMachineRows(
  blocks: DrawerBlock[],
  leadMachineId: string,
  machines: readonly MachineRecord[],
  pickedShortNames: DrawerListInput['pickedShortNames'] = {},
): DrawerBlock[] {
  /*
   * CDXC:RemoteMachines 2026-12-05 SEE-ALSO: the user's decision in packages/gx-core/src/computer_short_names.rs
   * ("Short computer names for Ghostex AI threads too please and let the user pick those names please"): each row
   * reads its computer's short name, and its long-press menu's title keeps the full name.
   */
  const machineFold = (item: SessionItem): MachineFoldInfo => {
    // The computer's own name (`machineName`, without the Easy Connect mark the list's labels carry).
    const record = machines.find((entry) => entry.id === item.machineId);
    const full = record === undefined ? item.machineId : machineName(record);
    return {
      role: 'machine',
      machineLabel: computerShortName(full, pickedShortNames[item.machineId]),
      machineId: item.machineId,
      title: `${AUTOPILOT_SUPERVISOR_LABEL} on ${full}`,
    };
  };
  const subtreeEnd = (items: readonly DrawerItem[], rootIdx: number): number => {
    let sub = rootIdx + 1;
    while (sub < items.length) {
      const subItem = items[sub];
      const subDepth =
        subItem.type === 'SESSION'
          ? (subItem.nesting?.depth ?? 0)
          : subItem.type === 'COORDINATOR_OLDER'
            ? subItem.depth + 1
            : 0;
      if (subDepth <= 0) break;
      sub += 1;
    }
    return sub;
  };
  const nameCard = (card: ProjectCardBlock): ProjectCardBlock => {
    if (card.header.isHome !== true) return card;
    return { ...card, children: nameMachineRows(card.children, (item) => item.isAutopilotSupervisor === true) };
  };
  /*
   * CDXC:Chief 2026-11-29 DECISION:
   * User (from the phone, approved on a Live page): "Pls make auto pilot sessions show like ghostex ai sessions for
   * each machine". The Autopilot section lists one row per computer named by its computer with its icon, as the
   * Ghostex AI rows did until they became one row on 2026-12-28; the "Autopilot supervisor" parent row with its "+N" fold is gone, on the phone and the desktop.
   * Supersedes the 2026-11-24 fold that Autopilot kept after the Ghostex AI rows lost theirs.
   */
  function nameMachineRows(children: DrawerItem[], matches: (item: SessionItem) => boolean): DrawerItem[] {
    const indices: number[] = [];
    for (let i = 0; i < children.length; i++) {
      const item = children[i];
      if (item.type === 'SESSION' && (item.nesting?.depth ?? 0) === 0 && matches(item)) indices.push(i);
    }
    if (indices.length === 0) return children;
    const onLead = (idx: number): boolean => {
      const item = children[idx];
      return item.type === 'SESSION' && item.machineId === leadMachineId;
    };
    const named = namedPerMachine(children, indices);
    // This computer's rows first, then each other computer's in list order; a computer's named row leads its own.
    const byMachine = [...indices.filter(onLead), ...indices.filter((idx) => !onLead(idx))];
    const machineOf = (idx: number): string => {
      const item = children[idx];
      return item.type === 'SESSION' ? item.machineId : '';
    };
    const machineOrder = [...new Set(byMachine.map(machineOf))];
    const ordered = machineOrder.flatMap((machineId) => {
      const own = byMachine.filter((idx) => machineOf(idx) === machineId);
      return [...own.filter((idx) => named.has(idx)), ...own.filter((idx) => !named.has(idx))];
    });
    const moved = new Set<number>();
    const rows: DrawerItem[] = [];
    for (const idx of ordered) {
      const end = subtreeEnd(children, idx);
      for (let sub = idx; sub < end; sub++) {
        moved.add(sub);
        const item = children[sub];
        rows.push(
          sub === idx && item.type === 'SESSION' && named.has(idx) ? { ...item, machineFold: machineFold(item) } : item,
        );
      }
    }
    const anchor = indices[0];
    return [
      ...children.slice(0, anchor).filter((_, idx) => !moved.has(idx)),
      ...rows,
      ...children.slice(anchor).filter((_, idx) => !moved.has(anchor + idx)),
    ];
  }
  /*
   * One row per computer reads its computer's name: after a usage-limit switch Autopilot starts a new supervisor and
   * keeps the old one asleep in the same project (gxserver autopilot_judge.rs), so a computer can have two. The awake
   * one is named (else the newest); any other keeps its own title. Mirrors gx-core chief.rs `named_per_machine`.
   */
  function namedPerMachine(children: readonly DrawerItem[], indices: readonly number[]): Set<number> {
    const best = new Map<string, number>();
    const rank = (idx: number): [number, number] => {
      const item = children[idx];
      if (item.type !== 'SESSION') return [0, 0];
      const created = Date.parse(item.session.createdAt);
      return [item.session.isSleeping ? 0 : 1, Number.isNaN(created) ? 0 : created];
    };
    for (const idx of indices) {
      const item = children[idx];
      if (item.type !== 'SESSION') continue;
      const current = best.get(item.machineId);
      if (current === undefined) {
        best.set(item.machineId, idx);
        continue;
      }
      const [awake, created] = rank(idx);
      const [bestAwake, bestCreated] = rank(current);
      if (awake > bestAwake || (awake === bestAwake && created > bestCreated)) best.set(item.machineId, idx);
    }
    return new Set(best.values());
  }
  return blocks.map((block) => {
    if (block.kind === 'project') return { ...block, card: nameCard(block.card) };
    if (block.kind === 'collection') return { ...block, projects: block.projects.map(nameCard) };
    return block;
  });
}

/** What an Autopilot supervisor row is, in its menu's title once the row reads its computer's name (gx-core chief.rs). */
const AUTOPILOT_SUPERVISOR_LABEL = 'Autopilot supervisor';

/**
 * The computers the Autopilot list reads: the selected one, and every other one the one list of every computer reads
 * (`everyComputerList`).
 */
function autopilotComputers(
  input: Pick<DrawerListInput, 'machines' | 'inventoriesByMachineId'>,
  selectedId: string | null,
): GhostexMobileSummary[] {
  const listSummary = selectedId === null ? null : (input.inventoriesByMachineId[selectedId]?.summary ?? null);
  return input.machines.flatMap((machine) => {
    const inventory = input.inventoriesByMachineId[machine.id];
    const summary = inventory?.summary ?? null;
    if (summary === null || (machine.id !== selectedId && !givesRows(inventory, listSummary))) return [];
    return [summary];
  });
}

/**
 * The Autopilot entry above the list (SessionsScreen.tsx): `null` while no computer has an Autopilot row, which hides
 * it; else what its rows wait on the user for (a question, an approval, a red or a pink row), which its dot shows.
 * Working and background work are left out: the entry's dot only asks for the user.
 */
export function autopilotEntryStatus(
  input: Pick<DrawerListInput, 'machines' | 'inventoriesByMachineId'>,
  selectedId: string | null,
): TileStatusCounts | null {
  let total: TileStatusCounts | null = null;
  for (const summary of autopilotComputers(input, selectedId)) {
    const rows = visibleSessions(summary.sessions).filter(isAutopilotRowOf(summary));
    if (rows.length === 0) continue;
    const counts = countTileStatus(rows, summary.capabilities, workingCrews(summary));
    const sum: TileStatusCounts = total ?? { ...NO_TILE_STATUS };
    total = {
      ...sum,
      approvalCount: sum.approvalCount + counts.approvalCount,
      failedCount: sum.failedCount + counts.failedCount,
      questionCount: sum.questionCount + counts.questionCount,
      attentionCount: sum.attentionCount + counts.attentionCount,
    };
  }
  return total;
}

/**
 * The Autopilot list: only Autopilot's rows, one per computer named by its computer (`nameHomeMachineRows`), this
 * computer's first, each with the threads it started, and no header, Space, workspace's Spaces, tag filter or project
 * around them. Every connected computer's rows show.
 *
 * CDXC:Autopilot 2026-12-05 SEE-ALSO: the user's decision in packages/gx-core/src/sidebar_view/chief.rs
 * `split_autopilot_rows` ("i think we only show the autopilot rows when i click on autopilot new icon in the rail that
 * shows me sidebar of autopilot threads that i can click on and see basically (like we do for hermes bots now where
 * they have their own space"). The phone has no rail and no bots list of its own (its GBots are a section of Ghostex
 * AI's card), so its Autopilot entry is a tile at the start of the Space row, where a tap switches the list as a Space
 * tile does; a tap on it again, or on a Space, brings the Project list back. Ghostex AI's card keeps only its own rows
 * (`autopilotRows: 'apart'`). Supersedes the Autopilot section under Ghostex AI (CDXC:Chief 2026-11-29 above).
 */
function autopilotBlocks(input: DrawerListInput, selected: MachineRecord): DrawerBlock[] {
  const nowMs = input.nowMs ?? Date.now();
  const { collapse } = input;
  // Active projects' rule, which merges with no other computer connected too.
  const merged = everyComputerList({ ...input, selectedSpaceId: ACTIVE_SPACE_ID }, selected);
  const summary = merged?.summary ?? input.inventoriesByMachineId[selected.id]?.summary ?? null;
  if (summary === null) return [];
  const focused = input.selectedSessionKey ?? null;
  // The open session's id in the list's summary, on whichever computer it runs (as `mergedBlocks` finds it).
  const activeSessionId = (() => {
    if (focused === null) return null;
    if (merged === null) return focused.startsWith(`${selected.id}:`) ? focused.slice(selected.id.length + 1) : null;
    for (const [, origin] of merged.origins) {
      if (focused === `${origin.machineId}:${origin.session.sessionId}`) return origin.session.sessionId;
    }
    return null;
  })();
  const items = buildDrawerItems({
    machineId: selected.id,
    nowMs,
    activeSessionId,
    summary,
    expandedProjectKeys: new Set(),
    expandedCollectionIds: new Set(),
    expandedGroupKeys: new Set(),
    collapsedSessionKindKeys: new Set(),
    expandedCoordinatorKeys: new Set(collapse.expandedCoordinatorsByMachine?.[selected.id] ?? []),
    expandedCoordinatorOlderKeys: new Set(collapse.expandedCoordinatorOlderByMachine?.[selected.id] ?? []),
    autopilotRows: 'only',
  });
  const restored =
    merged === null
      ? items
      : withOrigins(
          items,
          merged,
          selected.id,
          input.inventoriesByMachineId,
        );
  const named = nameHomeMachineRows(
    blocksFromItems(selected.id, restored),
    selected.id,
    input.machines,
    input.pickedShortNames,
  );
  return named
    .flatMap((block) =>
      block.kind === 'project'
        ? block.card.children
        : block.kind === 'collection'
          ? block.projects.flatMap((card) => card.children)
          : [],
    )
    .map((item) => ({ kind: 'row', listKey: `${selected.id}:autopilot:${item.key}`, machineId: selected.id, item }));
}
