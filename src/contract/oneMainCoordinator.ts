/**
 * The one main coordinator of a project that is on several computers: the row with the gold crown. A port of
 * packages/gx-core/src/main_coordinators.rs, so keep the two in step.
 *
 * CDXC:Coordinators 2026-12-29 SEE-ALSO: the DECISION and its reasons are written down there. Each computer names its
 * own main coordinator; the one the user made main last leads, one Ghostex filled in never beats it, and between those
 * the oldest leads. A computer that is away counts with its last seen rows.
 *
 * CDXC:Coordinators 2026-12-29 WHY: A phone can be updated before its computers. Where none of the computers that name a
 * main one for a project says when it was picked (`capabilities.oneMainCoordinator`), each keeps its own crown, as on
 * those computers: the oldest would lead whatever the user picks, and Make Main could not move the crown.
 */

import type { GhostexMobileSummary, GhostexProject, GhostexSession } from './mobileSummary';
import { folderInRepository, ownerRepo, projectRepoKey, repoIdentity } from './unified/repo';

/** What the rule reads of one computer. */
export type ComputerList = { summary: GhostexMobileSummary | null; hasLoaded: boolean; lastError: string | null };

type Main = { machineId: string; session: GhostexSession; group: string; away: boolean };

const timeOf = (iso: string | undefined): number | null => {
  const at = Date.parse(iso ?? '');
  return Number.isNaN(at) ? null : at;
};

/** Whether a session is what its own computer calls its project's main coordinator. */
export function isComputersMain(session: GhostexSession): boolean {
  return session.isCoordinator && (session.isComputersMain ?? session.isMainCoordinator);
}

/** The first one leads. Nothing here depends on which device looks. */
function byLead(left: Main, right: Main): number {
  const pickedLeft = timeOf(left.session.mainCoordinatorPickedAt);
  const pickedRight = timeOf(right.session.mainCoordinatorPickedAt);
  if (pickedLeft !== pickedRight) {
    if (pickedLeft === null) return 1;
    if (pickedRight === null) return -1;
    return pickedRight - pickedLeft;
  }
  const made = (main: Main): number => timeOf(main.session.createdAt) ?? Number.MAX_SAFE_INTEGER;
  if (made(left) !== made(right)) return made(left) - made(right);
  const ids = (main: Main): string[] => [main.session.projectId, main.session.sessionId];
  const [projectLeft, sessionLeft] = ids(left) as [string, string];
  const [projectRight, sessionRight] = ids(right) as [string, string];
  if (projectLeft !== projectRight) return projectLeft < projectRight ? -1 : 1;
  return sessionLeft < sessionRight ? -1 : sessionLeft > sessionRight ? 1 : 0;
}

/** The repository and the folder in it, however each computer spells the host; `null` without an origin. */
function repositoryFolder(project: GhostexProject): string | null {
  const identity = repoIdentity(project.gitRemoteOriginUrl, project.path ?? '', null, project.projectId);
  if (identity.key.startsWith('dir:')) return null;
  return projectRepoKey(
    ownerRepo(identity.key),
    folderInRepository(project.path ?? '', project.gitRepositoryRootPath),
  );
}

const folderName = (path: string | undefined): string => (path ?? '').split(/[\\/]/).filter(Boolean).pop() ?? '';

/** Which entry of its repository each copy is in while one computer's copies are entries of their own. */
function entriesOf(computers: readonly [string, GhostexMobileSummary][]): Map<string, number> {
  const entries = new Map<string, { machines: Set<string>; names: Set<string> }[]>();
  const found = new Map<string, number>();
  for (const [machineId, summary] of computers) {
    for (const project of summary.projects) {
      const folder = repositoryFolder(project);
      if (folder === null) continue;
      const list = entries.get(folder) ?? [];
      entries.set(folder, list);
      const name = folderName(project.path);
      const isOpen = (entry: { machines: Set<string> }): boolean => !entry.machines.has(machineId);
      let at = list.findIndex((entry) => isOpen(entry) && entry.names.has(name));
      if (at < 0) at = list.findIndex(isOpen);
      if (at < 0) at = list.push({ machines: new Set(), names: new Set() }) - 1;
      list[at]!.machines.add(machineId);
      list[at]!.names.add(name);
      found.set(`${machineId}:${project.projectId}`, at);
    }
  }
  return found;
}

function mainsOf(lists: Readonly<Record<string, ComputerList>>): Main[] {
  const computers = Object.entries(lists)
    .flatMap(([id, list]): [string, GhostexMobileSummary][] => (list.summary === null ? [] : [[id, list.summary]]))
    .sort(([left], [right]) => (left < right ? -1 : 1));
  // Settings are the same on every computer.
  const settings = computers[0]?.[1];
  const entries = settings?.mergeRepositoryCopies === false ? entriesOf(computers) : null;
  const mains: Main[] = [];
  for (const [machineId, summary] of computers) {
    const list = lists[machineId]!;
    let projects: Map<string, GhostexProject> | null = null;
    for (const session of summary.sessions) {
      if (!isComputersMain(session)) continue;
      projects ??= new Map(summary.projects.map((project) => [project.projectId, project]));
      const own = projects.get(session.projectId);
      const parent =
        settings?.worktreeSessionsInProject === false ? undefined : projects.get(own?.worktreeParentProjectId ?? '');
      const project = parent ?? own;
      const folder = project === undefined ? null : repositoryFolder(project);
      const id = `${machineId}:${project?.projectId ?? session.projectId}`;
      mains.push({
        machineId,
        session,
        group: folder === null ? id : `${folder}\n${entries?.get(id) ?? 0}`,
        away: !list.hasLoaded || list.lastError !== null,
      });
    }
  }
  const knowsPicks = ({ machineId }: Main): boolean => lists[machineId]!.summary!.capabilities.oneMainCoordinator;
  const joined = new Set(mains.filter(knowsPicks).map((main) => main.group));
  for (const main of mains) {
    if (!joined.has(main.group)) main.group = `${main.machineId}:${main.session.projectId}`;
  }
  if (settings?.hideDisconnectedMachines !== true) return mains;
  // A computer that isn't in the lists leads only a project no other one has.
  const shown = new Set(mains.filter((main) => !main.away).map((main) => main.group));
  return mains.map((main) => (main.away && shown.has(main.group) ? { ...main, group: '' } : main));
}

/**
 * The lists with `isMainCoordinator` on the one main coordinator of each project only. A computer's list that needs no
 * change is the same object, and so is the whole when none does.
 */
export function withOneMainCoordinator<T extends ComputerList>(lists: Readonly<Record<string, T>>): Record<string, T> {
  const leaders = new Map<string, Main>();
  const mains = mainsOf(lists);
  for (const main of mains) {
    const lead = leaders.get(main.group);
    if (main.group !== '' && (lead === undefined || byLead(main, lead) < 0)) leaders.set(main.group, main);
  }
  const moved = new Map<string, Map<GhostexSession, GhostexSession>>();
  for (const main of mains) {
    const { session, machineId } = main;
    const leads = leaders.get(main.group) === main;
    if (session.isMainCoordinator === leads) continue;
    const changes = moved.get(machineId) ?? new Map<GhostexSession, GhostexSession>();
    changes.set(session, { ...session, isMainCoordinator: leads, isComputersMain: true });
    moved.set(machineId, changes);
  }
  if (moved.size === 0) return lists as Record<string, T>;
  const next: Record<string, T> = { ...lists };
  for (const [machineId, changes] of moved) {
    const list = lists[machineId]!;
    const sessions = list.summary!.sessions.map((session) => changes.get(session) ?? session);
    next[machineId] = { ...list, summary: { ...list.summary!, sessions } };
  }
  return next;
}

/** The session to write to for the project a session of `machineId` belongs to: its one main coordinator, or while
 * that one's computer is away the one of `machineId`. `null` when no computer names one. */
export function mainCoordinatorToWriteTo(
  lists: Readonly<Record<string, ComputerList>>,
  machineId: string,
  projectId: string,
): { machineId: string; session: GhostexSession } | null {
  const mains = mainsOf(lists);
  const summary = lists[machineId]?.summary;
  const project = summary?.projects.find((candidate) => candidate.projectId === projectId);
  const parentId = summary?.worktreeSessionsInProject === false ? '' : (project?.worktreeParentProjectId ?? '');
  const here = mains.find(
    (main) => main.machineId === machineId && [projectId, parentId].includes(main.session.projectId),
  );
  const home = summary?.projects.find((candidate) => candidate.projectId === parentId) ?? project;
  const folder = home === undefined ? null : repositoryFolder(home);
  // While one computer's copies are entries of their own, only a main one here says which entry this is.
  const isOneEntry = summary?.mergeRepositoryCopies !== false;
  const group = here?.group ?? (folder === null || !isOneEntry ? null : `${folder}\n0`);
  const lead = mains.filter((main) => main.group === group && main.group !== '').sort(byLead);
  const found = lead[0]?.away === false ? lead[0] : (here ?? lead.find((main) => !main.away));
  return found === undefined ? null : { machineId: found.machineId, session: found.session };
}
