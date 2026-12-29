/**
 * Where the chats of a computer's home project are listed: Ghostex AI's own chat is its one row, an earlier Ghostex AI
 * chat waits in Earlier Chats while it sleeps, and every other one stands in the No project group ("Chats"), with
 * Ghostex Help's chats. Every list, count and filter that asks which project a chat stands in asks here.
 *
 * CDXC:Chief 2026-12-28 DECISION:
 * User (Q84, 2026-12-24: "Ghostex AI is always exactly one row"; Q3448 B and Q3449 "Chats", 2026-12-28): nothing is listed under Ghostex AI. The home project's other chats are in the No project group, whose heading reads "Chats". A computer from before No project has no such group, so its home chats stay listed under the row and none is lost.
 * SEE-ALSO: packages/gx-core/src/sidebar_view/chief.rs (the desktop's same rule), server/src/chief/presentation.rs (`chiefEarlier`).
 */

import type { GhostexMobileSummary, GhostexSession } from './mobileSummary';

export type HomeChats = {
  /** The projects whose chats go to the No project group: the home project's and Ghostex Help's. */
  projectIds: ReadonlySet<string>;
  /** The id of the project `session` is listed in. */
  placeOf: (session: Pick<GhostexSession, 'projectId' | 'isChief'>) => string;
  /** An earlier Ghostex AI chat only Earlier Chats lists. Awake, it is in the list too, so a running chat always shows. */
  onlyInEarlierChats: (session: Pick<GhostexSession, 'chiefEarlier' | 'isSleeping'>) => boolean;
};

export function homeChatsOf(summary: Pick<GhostexMobileSummary, 'projects' | 'homeChatProjectIds'>): HomeChats {
  const home = summary.projects.find((project) => project.isHome === true)?.projectId;
  const noProject = summary.projects.find((project) => project.isNoProject === true)?.projectId;
  const projectIds = new Set(
    summary.homeChatProjectIds ??
      summary.projects
        .filter((project) => project.isHome === true || project.isHelpHome === true)
        .map((project) => project.projectId),
  );
  return {
    projectIds,
    placeOf: (session) => {
      if (session.isChief && home !== undefined) return home;
      return noProject !== undefined && projectIds.has(session.projectId) ? noProject : session.projectId;
    },
    onlyInEarlierChats: (session) =>
      noProject !== undefined && session.chiefEarlier === true && session.isSleeping,
  };
}
