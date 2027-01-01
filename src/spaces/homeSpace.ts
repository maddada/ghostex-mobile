/**
 * Home: the Space that is always there, after the star and before the user's own. It has Ghostex AI, the GBots nobody
 * filed anywhere and Chats, and a computer's GBots stand in the same places here as in its sidebar.
 *
 * CDXC:Spaces 2026-12-30 DECISION:
 * User: "in the phone i want the gbots to show there also this way we can take away gbots from the rail and we need to show those gbots in the same place we placed them on desktop sidebar in the mobile app". So the phone has the desktop's Home too, and a bot is a row of the list like a project. Supersedes contract/gbots.ts's 2026-12-10 "a place of their own" as the only place; that list stays, as All GBots.
 * SEE-ALSO: packages/gx-core/src/sidebar_view/home_space.rs and gbots.rs, whose rules these are.
 */

import type {
  GhostexMobileSummary,
  GhostexProject,
  GhostexSidebarSpace,
  GhostexSidebarSpaces,
} from '../contract/mobileSummary';
import { isSidebarSpaceProject } from './otherSpace';

/** The reserved id of Home (gx-core `HOME_SPACE_ID`). */
export const HOME_SPACE_ID = 'home';
export const HOME_SPACE_LABEL = 'Home';
export const HOME_SPACE_ICON = 'home';

/** gx-core `stands_at_home`: what is always at Home, whatever Space an older version filed it in. */
export function standsAtHome(project: Pick<GhostexProject, 'isHome' | 'isHelpHome' | 'isNoProject'>): boolean {
  return project.isHome === true || project.isHelpHome === true || project.isNoProject === true;
}

/** gx-core `bot_stands_at_home`: no Space names the bot's project or the collection it is in. */
export function botStandsAtHome(
  spaces: readonly GhostexSidebarSpace[],
  projectId: string,
  collectionId: string | undefined,
): boolean {
  return !spaces.some((space) => isSidebarSpaceProject({ collectionId, parentProjectId: undefined, projectId, space }));
}

/**
 * gx-core `without_home_only`: the Spaces the row draws. One that holds nothing but what Home has would be an empty tile
 * beside it, so its id leaves `order`; the Space itself stays, and whoever had it open is at Home.
 */
export function rowSpaces(summary: GhostexMobileSummary): GhostexSidebarSpaces {
  const { sidebarSpaces } = summary;
  const atHome = new Set(summary.projects.filter(standsAtHome).map((project) => project.projectId));
  const open = new Set(
    summary.projects
      .filter(
        (project) =>
          !atHome.has(project.projectId) &&
          project.autopilotSupervisorProject !== true &&
          (project.gbotsBot !== undefined || project.gbotsProject !== true),
      )
      .map((project) => project.worktreeParentProjectId || project.projectId),
  );
  const collections = new Map(summary.projectCollections.map((entry) => [entry.collectionId, entry.projectIds]));
  const order = sidebarSpaces.order.filter((spaceId) => {
    const space = sidebarSpaces.spaces[spaceId];
    if (space === undefined || !space.memberProjectIds.some((id) => atHome.has(id))) return true;
    return (
      space.memberProjectIds.some((id) => open.has(id)) ||
      space.memberCollectionIds.some((id) => collections.get(id)?.some((projectId) => open.has(projectId)))
    );
  });
  return order.length === sidebarSpaces.order.length ? sidebarSpaces : { ...sidebarSpaces, order };
}

/** How the saved project order names a bot the user put somewhere (gx-core gbots.rs `PLACED_BOT`, which says why). */
const PLACED_BOT = 'gbot:';

/** How the saved order names a project (gx-core `place_name`). */
export function placeName(
  project: Pick<GhostexProject, 'projectId' | 'gbotsBot'>,
  projectId = project.projectId,
): string {
  return project.gbotsBot === undefined ? projectId : `${PLACED_BOT}${projectId}`;
}

/** The places of a saved order, by project id. A bot's plain id in it says nothing. */
export function placesOf(
  order: readonly string[] | undefined,
  projects: readonly GhostexProject[],
): ReadonlyMap<string, number> {
  const at = new Map((order ?? []).map((name, index) => [name, index]));
  const places = new Map<string, number>();
  for (const project of projects) {
    const place = at.get(placeName(project));
    if (place !== undefined) places.set(project.projectId, place);
  }
  return places;
}

/**
 * gx-core `among_projects`: `projects`, in order, with the bots among them, each where the user dropped it. One that
 * nobody dropped anywhere leads, the pinned ones first and then the newest. Nothing goes in front of a worktree.
 */
export function amongProjects(
  projects: readonly GhostexProject[],
  bots: readonly GhostexProject[],
  places: ReadonlyMap<string, number>,
): GhostexProject[] {
  const placed = bots.filter((bot) => places.has(bot.projectId));
  placed.sort((left, right) => places.get(left.projectId)! - places.get(right.projectId)!);
  const order = bots
    .filter((bot) => !places.has(bot.projectId))
    .sort(
      (left, right) =>
        Number(right.gbotsBot?.pinned === true) - Number(left.gbotsBot?.pinned === true) ||
        (right.createdAt ?? '').localeCompare(left.createdAt ?? '') ||
        left.projectId.localeCompare(right.projectId),
    );
  for (const project of projects) {
    if (project.worktreeParentProjectId.length === 0) {
      const at = places.get(project.projectId) ?? Infinity;
      while (placed.length > 0 && places.get(placed[0]!.projectId)! < at) order.push(placed.shift()!);
    }
    order.push(project);
  }
  return [...order, ...placed];
}
