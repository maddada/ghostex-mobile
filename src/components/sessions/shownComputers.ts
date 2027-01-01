/**
 * Which computers the one list of every computer shows: Sort & Filter › Computers for the whole list, and Computers in
 * a project's menu for that project. Kept on this phone, as the tag filter is (./tagFilterStore.ts).
 *
 * CDXC:RemoteMachines 2027-01-01 SEE-ALSO: packages/gx-core/src/sidebar_view/computers.rs, the DECISION and the
 * desktop's twin of these rules. The hidden ones are what is kept, so a new computer shows. A project's choice counts
 * only while it is on several shown computers, and Ghostex AI's one row stays whatever is hidden.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

import { countTileStatus, workingCrews } from '../../contract/grouping';
import { homeChatsOf } from '../../contract/homeChats';
import { sameProjectKeys, type MergeComputer, type MergedComputers } from '../../contract/mergedComputers';
import { visibleSessions, type GhostexSession, type GhostexSummaryCapabilities } from '../../contract/mobileSummary';

const STORAGE_KEY = 'sessions.hiddenComputers';

export type ComputerWait = 'approval' | 'question' | 'attention';

export type HiddenComputers = {
  /** The computers left out of the whole list. */
  machines: readonly string[];
  /** The copies of projects left out of their project, as `copyKey` names them. */
  copies: readonly string[];
};

/** One row of a list of computers. */
export type ListedComputer = {
  machineId: string;
  hidden: boolean;
  /** The most urgent wait among the chats it hides. */
  wait: ComputerWait | null;
};

/** What hiding left out of a list, for its line and its dots. */
export type LeftOutComputers = {
  machines: ReadonlySet<string>;
  copies: ReadonlySet<string>;
  waits: ReadonlyMap<string, ComputerWait>;
  copyWaits: ReadonlyMap<string, ComputerWait>;
};

export const NOTHING_HIDDEN: HiddenComputers = { machines: [], copies: [] };

export const copyKey = (machineId: string, projectId: string): string => `${machineId}:${projectId}`;

const URGENCY: readonly (ComputerWait | null)[] = ['approval', 'question', 'attention'];

export function mostUrgentWait(waits: readonly (ComputerWait | null | undefined)[]): ComputerWait | null {
  return URGENCY.find((wait) => wait !== null && waits.includes(wait)) ?? null;
}

function waitOf(
  sessions: readonly GhostexSession[],
  capabilities: GhostexSummaryCapabilities,
  crews: ReadonlySet<string>,
): ComputerWait | null {
  const counts = countTileStatus(visibleSessions(sessions), capabilities, crews);
  if (counts.approvalCount + counts.failedCount > 0) return 'approval';
  if (counts.questionCount > 0) return 'question';
  return counts.attentionCount > 0 ? 'attention' : null;
}

/** The computers' summaries without the chats of the hidden ones, for the merge, and what that left out. */
export function leaveOutComputers(
  computers: readonly MergeComputer[],
  hidden: HiddenComputers,
): { computers: MergeComputer[]; leftOut: LeftOutComputers } {
  const machines = new Set(hidden.machines);
  const wanted = new Set(hidden.copies);
  // How many shown computers have each project: with one there is nothing to choose in it.
  const keys =
    wanted.size === 0
      ? new Map<string, string>()
      : sameProjectKeys(computers.map(({ machineId, summary }) => ({ machineId, projects: summary.projects })));
  const shownOn = new Map<string, Set<string>>();
  for (const { machineId, summary } of computers) {
    if (machines.has(machineId)) continue;
    for (const project of summary.projects) {
      const key = keys.get(copyKey(machineId, project.projectId));
      if (key !== undefined) shownOn.set(key, (shownOn.get(key) ?? new Set()).add(machineId));
    }
  }
  const copies = new Set(
    [...wanted].filter((copy) => (shownOn.get(keys.get(copy) ?? '')?.size ?? 0) > 1),
  );
  const waits = new Map<string, ComputerWait>();
  const copyWaits = new Map<string, ComputerWait>();
  const left = computers.map((computer): MergeComputer => {
    const { machineId, summary } = computer;
    const whole = machines.has(machineId);
    if (!whole && ![...copies].some((copy) => copy.startsWith(`${machineId}:`))) return computer;
    const home = summary.projects.find((project) => project.isHome === true)?.projectId;
    const { placeOf } = homeChatsOf(summary);
    const parentOf = new Map(summary.projects.map((project) => [project.projectId, project.worktreeParentProjectId]));
    // The copy a project belongs to: a worktree's is its parent's.
    const copyOf = (projectId: string): string => copyKey(machineId, parentOf.get(projectId) || projectId);
    const taken = new Map<string, GhostexSession[]>();
    const sessions = summary.sessions.filter((session) => {
      const place = placeOf(session);
      if (place === home) return true;
      const copy = copyOf(place);
      if (!whole && !copies.has(copy)) return true;
      const key = whole ? machineId : copy;
      taken.set(key, [...(taken.get(key) ?? []), session]);
      return false;
    });
    const crews = workingCrews(summary);
    for (const [key, chats] of taken) {
      const wait = waitOf(chats, summary.capabilities, crews);
      if (wait !== null) (whole ? waits : copyWaits).set(key, wait);
    }
    const projects = summary.projects.filter(
      (project) => project.worktreeParentProjectId.length === 0 || (!whole && !copies.has(copyOf(project.projectId))),
    );
    return { machineId, summary: { ...summary, homeChatProjectIds: [...homeChatsOf(summary).projectIds], projects, sessions } };
  });
  return { computers: left, leftOut: { machines, copies, waits, copyWaits } };
}

/** The merged list without the projects only hidden computers have. */
export function withoutUnshownProjects(merged: MergedComputers, leftOut: LeftOutComputers): MergedComputers {
  const projects = merged.summary.projects.filter(
    (project) =>
      project.isHome === true ||
      (merged.copies.get(project.projectId) ?? []).some((copy) => !leftOut.machines.has(copy.machineId)),
  );
  return { ...merged, leftOut, summary: { ...merged.summary, projects } };
}

/** What has to show again for an opened chat to stand in the list: its computer, and its copy of its project. */
export function hidingOpenedChat(
  { machineId, summary }: MergeComputer,
  sessionId: string,
  hidden: HiddenComputers,
): HiddenComputers {
  const session = summary.sessions.find((one) => one.sessionId === sessionId);
  if (session === undefined) return NOTHING_HIDDEN;
  const place = homeChatsOf(summary).placeOf(session);
  const project = summary.projects.find((one) => one.projectId === place);
  if (project?.isHome === true) return NOTHING_HIDDEN;
  const copy = copyKey(machineId, project?.worktreeParentProjectId || place);
  return {
    machines: hidden.machines.filter((id) => id === machineId),
    copies: hidden.copies.filter((key) => key === copy),
  };
}

/**
 * Where a new session asked for from a project starts: that copy, or while its computer is hidden the copy on one that
 * shows, its newest chat's first. A project no shown computer has keeps its own.
 */
export function shownCopyOf(
  computers: readonly MergeComputer[],
  own: { machineId: string; projectId: string },
  hidden: HiddenComputers,
): { machineId: string; projectId: string } {
  const { machines, copies } = leaveOutComputers(computers, hidden).leftOut;
  const hides = (machineId: string, projectId: string): boolean =>
    machines.has(machineId) || copies.has(copyKey(machineId, projectId));
  if (!hides(own.machineId, own.projectId)) return own;
  const keys = sameProjectKeys(computers.map(({ machineId, summary }) => ({ machineId, projects: summary.projects })));
  const key = keys.get(copyKey(own.machineId, own.projectId));
  if (key === undefined) return own;
  const shown = computers.flatMap(({ machineId, summary }) =>
    summary.projects
      .filter(({ projectId }) => keys.get(copyKey(machineId, projectId)) === key && !hides(machineId, projectId))
      .map(({ projectId }) => {
        const chats = summary.sessions.filter((session) => session.projectId === projectId);
        const newest = Math.max(0, ...chats.map((session) => Date.parse(session.createdAt ?? '') || 0));
        return { copy: { machineId, projectId }, newest };
      }),
  );
  return shown.sort((a, b) => b.newest - a.newest)[0]?.copy ?? own;
}

type ShownComputersState = {
  hidden: HiddenComputers;
  hydrate: () => Promise<void>;
  /** Hides `hide` and shows `show`, in the whole list or among the copies of a project. */
  change: (of: keyof HiddenComputers, hide: readonly string[], show: readonly string[]) => void;
};

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

export const useShownComputersStore = create<ShownComputersState>()((set, get) => ({
  hidden: NOTHING_HIDDEN,
  hydrate: async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      const parsed = raw === null ? null : (JSON.parse(raw) as Partial<Record<keyof HiddenComputers, unknown>> | null);
      if (parsed !== null) set({ hidden: { machines: strings(parsed.machines), copies: strings(parsed.copies) } });
    } catch {
      // No saved choice: every computer shows.
    }
  },
  change: (of, hide, show) => {
    const shown = new Set(show);
    const kept = get().hidden[of].filter((key) => !shown.has(key));
    const hidden = { ...get().hidden, [of]: [...new Set([...kept, ...hide])] };
    set({ hidden });
    void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(hidden)).catch(() => undefined);
  },
}));
