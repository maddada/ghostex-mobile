/**
 * Home: the first Space of the row, which is always there while Spaces are on and holds Ghostex AI and the chats
 * without a project.
 *
 * CDXC:Spaces 2026-12-24 SEE-ALSO: the user's decision in packages/gx-core/src/sidebar_view/home_space.rs, whose rules
 * this mirrors: those two are in no other Space (Show Ghostex AI on all Spaces still puts Ghostex AI in each), and a
 * Space that holds nothing else is not drawn beside Home. A computer from before it sends no `chatPlaces.home` and
 * keeps the row it had.
 */

import type { GhostexMobileSummary, GhostexProject, GhostexSidebarSpaces } from '../contract/mobileSummary';
import { isHiddenProject } from '../contract/gbotsFilter';

/** The reserved Space id, the desktop's `HOME_SPACE_ID`. */
export const HOME_SPACE_ID = 'home';
export const HOME_SPACE_LABEL = 'Home';
export const HOME_SPACE_ICON = 'home';

export function hasHomeSpace(summary: GhostexMobileSummary | null | undefined): boolean {
  return summary?.chatPlaces?.home === true;
}

/** Ghostex AI, the folder of its help chats, and the chats without a project. */
export function standsAtHome(summary: Pick<GhostexMobileSummary, 'chatPlaces'>, project: GhostexProject): boolean {
  return (
    project.isHome === true ||
    project.isNoProject === true ||
    summary.chatPlaces?.helpHomes.includes(project.projectId) === true
  );
}

/** The Spaces the row draws beside Home: every one that holds something Home doesn't show. */
export function spacesBesideHome(summary: GhostexMobileSummary): GhostexSidebarSpaces {
  const spaces = summary.sidebarSpaces;
  if (!hasHomeSpace(summary)) return spaces;
  const atHome = new Set<string>();
  const open = new Set<string>();
  for (const project of summary.projects) {
    if (standsAtHome(summary, project)) atHome.add(project.projectId);
    else if (!isHiddenProject(project) && project.ownLine === undefined) {
      open.add(project.worktreeParentProjectId.length > 0 ? project.worktreeParentProjectId : project.projectId);
    }
  }
  const homeOnly = (spaceId: string): boolean => {
    const space = spaces.spaces[spaceId];
    if (space === undefined || !space.memberProjectIds.some((id) => atHome.has(id))) return false;
    const grouped = summary.projectCollections.filter((group) => space.memberCollectionIds.includes(group.collectionId));
    return ![...space.memberProjectIds, ...grouped.flatMap((group) => group.projectIds)].some((id) => open.has(id));
  };
  const order = spaces.order.filter((spaceId) => !homeOnly(spaceId));
  return order.length === spaces.order.length ? spaces : { ...spaces, order };
}
