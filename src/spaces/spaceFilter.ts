/**
 * Space filtering for the sessions drawer: which Space a machine is showing,
 * and the summary that Space's content is built from.
 *
 * The membership rule itself lives in ./otherSpace, mirrored verbatim from
 * packages/shared/sidebar-spaces-other.ts, so the phone and the desktop sidebar
 * can never disagree about what a Space — or the built-in Other — contains.
 */

import type {
  GhostexMobileSummary,
  GhostexProject,
  GhostexProjectIcon,
  GhostexSidebarSpace,
  GhostexSidebarSpaces,
} from '../contract/mobileSummary';
import { isAutopilotProject, withListedGbots } from '../contract/gbotsFilter';
import { countTileStatus, isAutopilotRowOf, workingCrews, type TileStatusCounts } from '../contract/grouping';
import { homeChatsOf } from '../contract/homeChats';
import { ACTIVE_SPACE_ID, filterSummaryForActiveProjects, type ActiveProjectsContext } from './activeProjects';
import {
  botStandsAtHome,
  HOME_SPACE_ICON,
  HOME_SPACE_ID,
  HOME_SPACE_LABEL,
  standsAtHome,
} from './homeSpace';
import { isSidebarSpaceProject, isUnassignedSidebarSpaceProject, OTHER_SIDEBAR_SPACE_ID } from './otherSpace';

/** The Space row as rendered: the machine's Spaces in order, then Other last. */
export type SpaceRowItem = {
  /** Hidden on the computer, and here only while Show Hidden is on. */
  hidden?: boolean;
  muted?: boolean;
  spaceId: string;
  name: string;
  /** COMMAND_ICONS glyph name. */
  icon: string;
  color: string;
  /** The Space's uploaded logo, or its ref (GhostexSidebarSpace), drawn in place of the icon. */
  logo?: string;
  logoRef?: string;
  /** The first project's icon, drawn before the logo and the icon (./firstProjectIcon.ts). */
  projectIcon?: GhostexProjectIcon;
  /** Another workspace's Space this workspace shows (`showSpacesFrom`): that workspace's name. */
  joinedWorkspaceName?: string;
};

/** Home as the Space row and the Spaces sheet show it, in every client's grey. */
export const HOME_ROW_ITEM: SpaceRowItem = {
  spaceId: HOME_SPACE_ID,
  name: HOME_SPACE_LABEL,
  icon: HOME_SPACE_ICON,
  color: '#4f5663',
};

/** Spaces in `order`, ignoring ids the daemon no longer knows. */
export function orderedSpaces(spaces: GhostexSidebarSpaces): GhostexSidebarSpace[] {
  return spaces.order.flatMap((spaceId) => {
    const space = spaces.spaces[spaceId];
    return space === undefined ? [] : [space];
  });
}

/**
 * The default selection rule, mirroring `resolveSelectedSidebarSpace` in
 * packages/core-ui/sidebar-app/space-filtering.ts: nothing stored — and a
 * stored Space the daemon no longer has — shows the FIRST Space in order, or
 * Other when the machine has no Spaces. Never a ghost Space, and never an
 * "unfiltered" view.
 */
export function resolveSelectedSpaceId(
  spaces: GhostexSidebarSpaces,
  storedSpaceId: string | undefined,
  activeProjects = false,
  showHidden = false,
): string {
  if (storedSpaceId === OTHER_SIDEBAR_SPACE_ID) return OTHER_SIDEBAR_SPACE_ID;
  // The Active projects star (./activeProjects.ts) resolves while the computer shows it; off, it falls back.
  if (activeProjects && storedSpaceId === ACTIVE_SPACE_ID) return ACTIVE_SPACE_ID;
  if (storedSpaceId === HOME_SPACE_ID) return HOME_SPACE_ID;
  // A Space the row leaves out for holding only what Home has (homeSpace.ts `rowSpaces`).
  if (storedSpaceId !== undefined && storedSpaceId in spaces.spaces && !spaces.order.includes(storedSpaceId)) {
    return HOME_SPACE_ID;
  }
  // A hidden Space is the selection only while Show Hidden is on (spaceRowItems).
  const shown = (spaceId: string): boolean => {
    const space = spaces.spaces[spaceId];
    return space !== undefined && (showHidden || space.hidden !== true);
  };
  if (storedSpaceId !== undefined && shown(storedSpaceId)) {
    return storedSpaceId;
  }
  return spaces.order.find(shown) ?? OTHER_SIDEBAR_SPACE_ID;
}

/**
 * Collection ("group") each project resolves to, including one level of
 * worktree inheritance — mirroring `createProjectCollectionIdByProjectId` in
 * packages/core-ui/sidebar-app/drag-drop-geometry.ts.
 */
export function collectionIdByProjectId(summary: GhostexMobileSummary): Map<string, string> {
  const result = new Map<string, string>();
  for (const collection of summary.projectCollections) {
    for (const projectId of collection.projectIds) result.set(projectId, collection.collectionId);
  }
  for (const project of summary.projects) {
    const parentProjectId = project.worktreeParentProjectId;
    if (parentProjectId.length === 0) continue;
    const inherited = result.get(parentProjectId);
    if (inherited !== undefined) result.set(project.projectId, inherited);
  }
  return result;
}

/**
 * The summary the drawer renders for one Space. Collections are left verbatim because
 * `buildDrawerItems` already drops a collection whose member projects are gone.
 *
 * Returns the input unchanged when the machine has no Spaces at all — Other
 * alone would then be every project, and the row is hidden.
 */
export function filterSummaryForSpace(
  whole: GhostexMobileSummary,
  selectedSpaceId: string,
  active?: ActiveProjectsContext,
): GhostexMobileSummary {
  if (selectedSpaceId === ACTIVE_SPACE_ID) {
    const collections = collectionIdByProjectId(withListedGbots(whole));
    return filterSummaryForActiveProjects(whole, active ?? { nowMs: Date.now(), focusedSessionId: null }, (projectId) =>
      collections.get(projectId),
    );
  }
  // Autopilot's supervisor sessions follow Main Hub, so carry them along whenever Main Hub stays.
  const autopilotProjects = whole.projects.filter(isAutopilotProject);
  const autopilotIds = new Set(autopilotProjects.map((project) => project.projectId));
  const autopilotSessions =
    autopilotIds.size > 0 ? whole.sessions.filter((session) => autopilotIds.has(session.projectId)) : [];
  const summary = withListedGbots(whole);
  const spaces = orderedSpaces(summary.sidebarSpaces);
  if (spaces.length === 0) {
    if (autopilotProjects.length > 0 && summary.projects.some((project) => project.isHome === true)) {
      return {
        ...summary,
        projects: [...summary.projects, ...autopilotProjects],
        sessions: [...summary.sessions, ...autopilotSessions],
      };
    }
    return summary;
  }
  const isHome = selectedSpaceId === HOME_SPACE_ID;
  const selectedSpace =
    isHome || selectedSpaceId === OTHER_SIDEBAR_SPACE_ID
      ? null
      : (summary.sidebarSpaces.spaces[selectedSpaceId] ?? null);
  const collectionByProjectId = collectionIdByProjectId(summary);

  const keepProject = (project: GhostexProject): boolean => {
    const { projectId, worktreeParentProjectId } = project;
    const membership = {
      collectionId: collectionByProjectId.get(projectId),
      parentProjectId: worktreeParentProjectId.length > 0 ? worktreeParentProjectId : undefined,
      projectId,
    };
    const atHome =
      standsAtHome(project) ||
      (project.gbotsBot !== undefined && botStandsAtHome(spaces, projectId, membership.collectionId));
    if (isHome || atHome) return isHome && atHome;
    return selectedSpace === null
      ? isUnassignedSidebarSpaceProject({ ...membership, spaces })
      : isSidebarSpaceProject({ ...membership, space: selectedSpace });
  };

  const knownProjectIds = new Set(summary.projects.map((project) => project.projectId));
  /*
   * CDXC:Chief 2026-11-08 SEE-ALSO: the DECISIONs in packages/gx-core/src/sidebar_view/home_space.rs and assemble.rs.
   * Ghostex AI's project is at Home; with Show on all Spaces it is in every Space too.
   */
  const projects = summary.projects.filter(
    (project) =>
      (project.isHome === true && summary.chiefShowOnAllSpaces === true) ||
      keepProject(project),
  );
  const keptProjectIds = new Set(projects.map((project) => project.projectId));
  const homeChats = homeChatsOf(summary);
  /*
   * A session whose project the inventory does not list cannot be resolved to a
   * collection or a parent, so no Space claims it and Other is the only view
   * left that can show it — the same call the desktop row predicate makes for
   * an unresolvable project id.
   */
  // A chat is where it is listed (contract/homeChats.ts): Ghostex AI's with its row, the home project's others with Chats.
  const homeKept = projects.some((project) => project.isHome === true);
  const homeChatProjectIds = [...homeChats.projectIds];
  const sessions = summary.sessions.filter((session) => {
    const place = homeChats.placeOf(session);
    return knownProjectIds.has(place) ? keptProjectIds.has(place) : selectedSpace === null && !isHome;
  });
  if (homeKept && autopilotProjects.length > 0) {
    return {
      ...summary,
      homeChatProjectIds,
      projects: [...projects, ...autopilotProjects],
      sessions: [...sessions, ...autopilotSessions],
    };
  }

  if (projects.length === summary.projects.length && sessions.length === summary.sessions.length) {
    return summary;
  }
  return { ...summary, homeChatProjectIds, projects, sessions };
}

/**
 * The machine's own Spaces as row items, in order. The built-in Other button is
 * appended by the row component, which owns its reserved id, label, and glyph.
 *
 * CDXC:Spaces 2026-11-21 SEE-ALSO: the DECISION at `Space::shown` in packages/gx-core/src/sidebar_view/spaces.rs.
 * A Space hidden on the desktop is left off the phone's row too, until Show Hidden in the Spaces sheet brings it back dimmed.
 * Its projects stay its members, so they do not move to Other (`filterSummaryForSpace` still reads every Space).
 */
export function spaceRowItems(
  spaces: GhostexSidebarSpaces,
  projectIcons: Readonly<Record<string, GhostexProjectIcon>> = {},
  showHidden = false,
): SpaceRowItem[] {
  return orderedSpaces(spaces).filter((space) => showHidden || space.hidden !== true).map((space) => ({
    spaceId: space.spaceId,
    name: space.name,
    icon: space.icon,
    color: space.color,
    ...(space.muted === true ? { muted: true } : {}),
    ...(space.hidden === true ? { hidden: true } : {}),
    ...(space.logo === undefined ? {} : { logo: space.logo }),
    ...(space.logoRef === undefined ? {} : { logoRef: space.logoRef }),
    ...(projectIcons[space.spaceId] === undefined ? {} : { projectIcon: projectIcons[space.spaceId] }),
    ...(space.joinedWorkspaceName === undefined ? {} : { joinedWorkspaceName: space.joinedWorkspaceName }),
  }));
}

/**
 * The counts each Space button's status dot draws: the sessions that Space
 * shows, each under its most urgent state (packages/gx-core/src/sidebar_view/
 * assemble.rs, the Space rows), for every Space plus Other.
 */
export function spaceSessionCounts(
  summary: GhostexMobileSummary | null,
  spaceIds: readonly string[],
  active?: ActiveProjectsContext,
): Record<string, TileStatusCounts> {
  const counts: Record<string, TileStatusCounts> = {};
  if (summary === null) return counts;
  // Autopilot's rows show in the Autopilot list, whose tile counts them (components/sessions/drawerModel.ts).
  const isAutopilotRow = isAutopilotRowOf(summary);
  const crews = workingCrews(summary);
  for (const spaceId of [HOME_SPACE_ID, ...spaceIds, OTHER_SIDEBAR_SPACE_ID]) {
    const sessions = filterSummaryForSpace(summary, spaceId, active).sessions.filter(
      (session) => !isAutopilotRow(session),
    );
    counts[spaceId] = countTileStatus(sessions, summary.capabilities, crews);
  }
  return counts;
}
