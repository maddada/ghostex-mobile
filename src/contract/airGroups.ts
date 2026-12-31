/**
 * The groups of the phone's Gx Air list: GBots first, then every Space with its projects, then the projects in none.
 * Free of React Native.
 *
 * CDXC:GxAir 2026-12-30 SEE-ALSO: packages/gx-air-core/src/list.rs in the main repo, the desktop's same groups, where the
 * user's words are ("each space to be a group", GBots "the top of those groups always", Ghostex AI "top one in gbots").
 */

import type { AirDot, AirList, AirProject, AirSource } from './airList';
import { mostUrgent } from './airList';
import { gbotsSpace, type GbotRowModel, type GbotsFoldState } from './gbots';
import { mergeComputers } from './mergedComputers';
import { collectionIdByProjectId, orderedSpaces } from '../spaces/spaceFilter';
import { isSidebarSpaceProject } from '../spaces/otherSpace';

export const GBOTS_GROUP = 'gbots';
export const OTHER_GROUP = 'other';
/** The one group while there are no Spaces. */
export const PROJECTS_GROUP = 'projects';

export type AirGroup = {
  /** What its fold is kept under. */
  key: string;
  /** A Space's; the other groups have names of their own. */
  name: string | null;
  projects: AirProject[];
  /** How many of its projects are under Archived. */
  archived: number;
  dot: AirDot | null;
};

/** Without a Space, or with Spaces off (settingsSync/sidebarOrganization.ts empties them), one group has them all. */
export function airGroups(sources: readonly AirSource[], list: AirList): AirGroup[] {
  const whole = (key: string): AirGroup => ({
    key,
    name: null,
    projects: list.projects,
    archived: list.archived.length,
    dot: mostUrgent(list.projects.map((project) => project.dot)),
  });
  if (sources.length === 0) return [whole(PROJECTS_GROUP)];
  // The Spaces of every computer as the one list joins them: by id, else by name.
  const { summary, copies } = mergeComputers(sources);
  const spaces = orderedSpaces(summary.sidebarSpaces);
  if (spaces.length === 0) return [whole(PROJECTS_GROUP)];
  const collections = collectionIdByProjectId(summary);
  const entryOf = new Map<string, string>();
  for (const [entry, origins] of copies) {
    for (const origin of origins) entryOf.set(`${origin.machineId}:${origin.projectId}`, entry);
  }
  const spaceOf = (project: AirProject): string => {
    const projectId = entryOf.get(project.key) ?? project.header.projectId;
    const place = { collectionId: collections.get(projectId), parentProjectId: undefined, projectId };
    return spaces.find((space) => isSidebarSpaceProject({ ...place, space }))?.spaceId ?? '';
  };
  const placed = new Map<string, AirProject[]>();
  for (const project of list.projects) {
    const spaceId = spaceOf(project);
    const known = placed.get(spaceId);
    if (known === undefined) placed.set(spaceId, [project]);
    else known.push(project);
  }
  const archivedIn = list.archived.map(spaceOf);
  const group = (key: string, name: string | null, spaceId: string): AirGroup => {
    const projects = placed.get(spaceId) ?? [];
    return {
      key,
      name,
      projects,
      archived: archivedIn.filter((id) => id === spaceId).length,
      dot: mostUrgent(projects.map((project) => project.dot)),
    };
  };
  const other = group(OTHER_GROUP, null, '');
  // By its name, as the computers' Spaces are joined: each computer can have an id of its own for the same Space, and
  // the first computer's is the one in `spaces`, so a fold kept by id came undone when another computer was picked.
  const taken = new Set<string>();
  const keyOf = (space: (typeof spaces)[number]): string => {
    const named = `space:${space.name.trim().toLowerCase()}`;
    const key = taken.has(named) ? `${named}:${space.spaceId}` : named;
    taken.add(key);
    return key;
  };
  return [
    // A hidden Space's projects stay its own, as in the Spaces row (../spaces/spaceFilter.ts `spaceRowItems`).
    ...spaces.filter((space) => space.hidden !== true).map((space) => group(keyOf(space), space.name, space.spaceId)),
    ...(other.projects.length > 0 ? [other] : []),
  ];
}

export type AirBot = { machineId: string; row: GbotRowModel };

/** Every computer's GBots in the order of the GBots list: pinned, those in no department, then each department's. */
export function airBots(
  sources: readonly AirSource[],
  foldOf: (machineId: string) => GbotsFoldState,
  selectedSessionKey: string | null,
  nowMs: number,
): AirBot[] {
  const spaces = sources.flatMap(({ machineId, summary }) => {
    const activeSessionId = selectedSessionKey?.startsWith(`${machineId}:`)
      ? selectedSessionKey.slice(machineId.length + 1)
      : null;
    const space = gbotsSpace({ machineId, summary, fold: foldOf(machineId), activeSessionId, nowMs });
    return space === null ? [] : [{ machineId, space }];
  });
  const rows = (pick: (space: (typeof spaces)[number]['space']) => GbotRowModel[]): AirBot[] =>
    spaces.flatMap(({ machineId, space }) => pick(space).map((row) => ({ machineId, row })));
  return [
    ...rows((space) => space.pinned),
    ...rows((space) => space.loose),
    ...rows((space) => space.departments.flatMap((department) => department.bots)),
  ];
}

/** What a folded GBots group says for its rows; work going on has no mark, as on the rows. */
export function botsDot(ai: AirDot | null, bots: readonly AirBot[]): AirDot | null {
  return mostUrgent([
    ai,
    ...bots.map(({ row }): AirDot | null => {
      if (row.status.questionCount + row.status.approvalCount > 0) return 'needsYou';
      return row.status.attentionCount > 0 ? 'new' : null;
    }),
  ]);
}
