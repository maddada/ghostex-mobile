/**
 * Drawer disclosure state.
 * Matching the desktop gpui sidebar request: on first start EVERYTHING
 * (collections, projects, named groups) is collapsed, so the store tracks
 * EXPANDED sets — absence means collapsed. Projects, collections, and named
 * groups are persisted per machine (AsyncStorage, v2 key); the in-project
 * Browser / Pinned / Sessions kind disclosures keep desktop semantics (default
 * expanded, presence = collapsed), and the ones that start folded (Parked, Drafts,
 * Snoozed, Working, Autopilot) are saved once the user opens them. A saved
 * `collapsedSessionLists` entry from
 * the retired 6-row "Show more" collapse is ignored.
 * Machine-section collapse stays in-memory only.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

import { readStartupKey } from '../../app/startupStorage';

import type { SessionRevealPlan } from '../../contract/draftArrivals';

const DISCLOSURE_STORAGE_KEY = 'drawer.disclosure.v2';

type PersistedMachineDisclosure = {
  expandedProjects: string[];
  expandedCollections: string[];
  expandedGroups: string[];
  /** Collapsed in-project Browser/Pinned/Sessions labels (default expanded). */
  collapsedSessionKinds?: string[];
  /** Parked, Drafts, Snoozed, Working and Autopilot labels the user opened (default folded). */
  expandedSessionKinds?: string[];
  /** Coordinators whose older threads are listed (default tucked away). */
  expandedCoordinatorOlder?: string[];
  /** Projects whose folder rows are unfolded under the header (default folded; components/sessions/ProjectFolders.tsx). */
  expandedProjectFolders?: string[];
};

type PersistedDisclosure = Record<string, PersistedMachineDisclosure>;

const isDraftsKey = (kindCollapseKey: string): boolean => kindCollapseKey.endsWith('|drafts');

/** The labels that start folded (contract/grouping.ts `FOLDED_FIRST`, and Drafts). */
const startsFolded = (kindCollapseKey: string): boolean =>
  /\|(drafts|parked|working|snoozed|autopilot)$/u.test(kindCollapseKey);

function toggled(list: string[], key: string): string[] {
  return list.includes(key) ? list.filter((entry) => entry !== key) : [...list, key];
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}

type CollapseState = {
  hydrated: boolean;
  /** Persisted per machine: expanded PROJECT_HEADER projectKeys. */
  expandedProjectsByMachine: Record<string, string[]>;
  /** Persisted per machine: expanded COLLECTION_HEADER collectionIds. */
  expandedCollectionsByMachine: Record<string, string[]>;
  /** Persisted per machine: expanded named-group collapse keys. */
  expandedGroupsByMachine: Record<string, string[]>;
  /** Persisted per machine: collapsed in-project kind-disclosure keys. */
  collapsedSessionKindsByMachine: Record<string, string[]>;
  /**
   * In memory per machine: coordinators (coordinatorRowKey) the user unfolded during this run.
   * Every coordinator starts folded on each launch and when a computer connects (the user's
   * 2026-11-20 decision in gx-core `SidebarCollapseState::expanded_coordinators`).
   */
  expandedCoordinatorsByMachine: Record<string, string[]>;
  /**
   * Persisted per machine: coordinators whose older threads (idle two hours) the user listed with
   * their "N older threads" row (coordinatorTree.ts, the user's 2026-10-07 decision in gx-chat-core).
   */
  expandedCoordinatorOlderByMachine: Record<string, string[]>;
  /** Persisted per machine: projects (projectKey) whose folder rows the folder chip unfolded. */
  expandedProjectFoldersByMachine: Record<string, string[]>;
  /** Open now, per machine: Parked, Working, Snoozed and Autopilot labels, which start folded. */
  expandedParkedSessionKeysByMachine: Record<string, string[]>;
  /** Open now, per machine: Drafts labels, which start folded like Parked. */
  expandedDraftSessionKeysByMachine: Record<string, string[]>;
  /**
   * Persisted per machine: the labels of both lists above that the user opened with a tap. What the app opened by
   * itself (a draft that arrived, a chat it revealed) is folded again after a restart.
   *
   * CDXC:Sessions 2026-12-28 DECISION: The user picked that Parked, Drafts, Snoozed and Working start folded while Pinned
   * and Sessions are open, where the choice said that this is only the start and every section then stays as they left
   * it, also after the app was closed. Supersedes folding Parked and Drafts again at every start.
   */
  keptSessionKindsByMachine: Record<string, string[]>;
  /** In-memory: collapsed machine section ids (multi-machine drawer). */
  collapsedMachineIds: string[];

  hydrate: () => Promise<void>;
  toggleProject: (machineId: string, projectKey: string) => void;
  toggleCollection: (machineId: string, collectionId: string) => void;
  toggleGroup: (machineId: string, groupCollapseKey: string) => void;
  toggleSessionKind: (machineId: string, kindCollapseKey: string) => void;
  toggleCoordinator: (machineId: string, coordinatorKey: string) => void;
  toggleCoordinatorOlder: (machineId: string, coordinatorKey: string) => void;
  /** The project header's folder chip: folds or unfolds the project's folder rows. */
  toggleProjectFolders: (machineId: string, projectKey: string) => void;
  /** The folder chip on a closed project: opens the project with its folder rows unfolded. */
  openProjectFolders: (machineId: string, projectKey: string) => void;
  toggleMachine: (machineId: string) => void;
  /**
   * Opens a project and its Drafts heading for a session that just arrived in Drafts
   * (CDXC:Drafts 2026-11-02 in gx-core sidebar_view/draft_arrivals.rs).
   */
  openDrafts: (machineId: string, projectKey: string) => void;
  /**
   * Opens what hides a session the phone just opened: its collection, project, session group and
   * heading, leaving everything else as it is (CDXC:Sidebar 2026-11-14 in contract/draftArrivals.ts).
   */
  openSession: (machineId: string, plan: SessionRevealPlan) => void;
  /** Projects-section bulk disclosure (desktop Collapse All / Expand). */
  collapseAllProjects: (machineId: string) => void;
  expandAllProjects: (machineId: string, projectKeys: string[], collectionIds: string[]) => void;
};

export const useCollapseStore = create<CollapseState>()((set, get) => {
  const persist = (): void => {
    const {
      expandedProjectsByMachine,
      expandedCollectionsByMachine,
      expandedGroupsByMachine,
      collapsedSessionKindsByMachine,
      expandedCoordinatorOlderByMachine,
      expandedProjectFoldersByMachine,
      keptSessionKindsByMachine,
    } = get();
    const persisted: PersistedDisclosure = {};
    const machineIds = new Set([
      ...Object.keys(expandedProjectsByMachine),
      ...Object.keys(expandedCollectionsByMachine),
      ...Object.keys(expandedGroupsByMachine),
      ...Object.keys(collapsedSessionKindsByMachine),
      ...Object.keys(expandedCoordinatorOlderByMachine),
      ...Object.keys(expandedProjectFoldersByMachine),
      ...Object.keys(keptSessionKindsByMachine),
    ]);
    for (const machineId of machineIds) {
      persisted[machineId] = {
        expandedProjects: expandedProjectsByMachine[machineId] ?? [],
        expandedCollections: expandedCollectionsByMachine[machineId] ?? [],
        expandedGroups: expandedGroupsByMachine[machineId] ?? [],
        collapsedSessionKinds: collapsedSessionKindsByMachine[machineId] ?? [],
        expandedCoordinatorOlder: expandedCoordinatorOlderByMachine[machineId] ?? [],
        expandedProjectFolders: expandedProjectFoldersByMachine[machineId] ?? [],
        expandedSessionKinds: keptSessionKindsByMachine[machineId] ?? [],
      };
    }
    void AsyncStorage.setItem(DISCLOSURE_STORAGE_KEY, JSON.stringify(persisted));
  };

  const toggleIn = (
    field:
      | 'expandedProjectsByMachine'
      | 'expandedCollectionsByMachine'
      | 'expandedGroupsByMachine'
      | 'collapsedSessionKindsByMachine'
      | 'expandedCoordinatorOlderByMachine'
      | 'expandedProjectFoldersByMachine',
    machineId: string,
    key: string,
  ): void => {
    const byMachine = get()[field];
    set({
      [field]: {
        ...byMachine,
        [machineId]: toggled(byMachine[machineId] ?? [], key),
      },
    } as Partial<CollapseState>);
    persist();
  };

  return {
    hydrated: false,
    expandedProjectsByMachine: {},
    expandedCollectionsByMachine: {},
    expandedGroupsByMachine: {},
    collapsedSessionKindsByMachine: {},
    expandedCoordinatorsByMachine: {},
    expandedCoordinatorOlderByMachine: {},
    expandedProjectFoldersByMachine: {},
    expandedParkedSessionKeysByMachine: {},
    expandedDraftSessionKeysByMachine: {},
    keptSessionKindsByMachine: {},
    collapsedMachineIds: [],

    hydrate: async () => {
      if (get().hydrated) return;
      let expandedProjects: Record<string, string[]> = {};
      let expandedCollections: Record<string, string[]> = {};
      let expandedGroups: Record<string, string[]> = {};
      let collapsedSessionKinds: Record<string, string[]> = {};
      let expandedCoordinatorOlder: Record<string, string[]> = {};
      let expandedProjectFolders: Record<string, string[]> = {};
      const kept: Record<string, string[]> = {};
      try {
        const raw = await readStartupKey(DISCLOSURE_STORAGE_KEY);
        if (raw !== null) {
          const parsed: unknown = JSON.parse(raw);
          if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
            for (const [machineId, entry] of Object.entries(parsed)) {
              if (typeof entry !== 'object' || entry === null) continue;
              const record = entry as Partial<PersistedMachineDisclosure>;
              expandedProjects = {
                ...expandedProjects,
                [machineId]: stringArray(record.expandedProjects),
              };
              expandedCollections = {
                ...expandedCollections,
                [machineId]: stringArray(record.expandedCollections),
              };
              expandedGroups = { ...expandedGroups, [machineId]: stringArray(record.expandedGroups) };
              collapsedSessionKinds = {
                ...collapsedSessionKinds,
                [machineId]: stringArray(record.collapsedSessionKinds),
              };
              expandedCoordinatorOlder = {
                ...expandedCoordinatorOlder,
                [machineId]: stringArray(record.expandedCoordinatorOlder),
              };
              expandedProjectFolders = {
                ...expandedProjectFolders,
                [machineId]: stringArray(record.expandedProjectFolders),
              };
              kept[machineId] = stringArray(record.expandedSessionKinds);
            }
          }
        }
      } catch {
        // Corrupt disclosure state falls back to everything collapsed.
      }
      const keptWhere = (wanted: (key: string) => boolean): Record<string, string[]> =>
        Object.fromEntries(Object.entries(kept).map(([machineId, keys]) => [machineId, keys.filter(wanted)]));
      set({
        hydrated: true,
        expandedProjectsByMachine: expandedProjects,
        expandedCollectionsByMachine: expandedCollections,
        expandedGroupsByMachine: expandedGroups,
        collapsedSessionKindsByMachine: collapsedSessionKinds,
        expandedCoordinatorOlderByMachine: expandedCoordinatorOlder,
        expandedProjectFoldersByMachine: expandedProjectFolders,
        expandedDraftSessionKeysByMachine: keptWhere(isDraftsKey),
        expandedParkedSessionKeysByMachine: keptWhere((key) => !isDraftsKey(key)),
        keptSessionKindsByMachine: kept,
      });
    },

    toggleProject: (machineId, projectKey) => toggleIn('expandedProjectsByMachine', machineId, projectKey),

    toggleCollection: (machineId, collectionId) => toggleIn('expandedCollectionsByMachine', machineId, collectionId),

    toggleGroup: (machineId, groupCollapseKey) => toggleIn('expandedGroupsByMachine', machineId, groupCollapseKey),

    toggleSessionKind: (machineId, kindCollapseKey) => {
      if (!startsFolded(kindCollapseKey)) {
        toggleIn('collapsedSessionKindsByMachine', machineId, kindCollapseKey);
        return;
      }
      const field = isDraftsKey(kindCollapseKey)
        ? 'expandedDraftSessionKeysByMachine'
        : 'expandedParkedSessionKeysByMachine';
      const open = toggled(get()[field][machineId] ?? [], kindCollapseKey);
      const kept = (get().keptSessionKindsByMachine[machineId] ?? []).filter((key) => key !== kindCollapseKey);
      set({
        [field]: { ...get()[field], [machineId]: open },
        keptSessionKindsByMachine: {
          ...get().keptSessionKindsByMachine,
          [machineId]: open.includes(kindCollapseKey) ? [...kept, kindCollapseKey] : kept,
        },
      } as Partial<CollapseState>);
      persist();
    },

    // In memory only: every coordinator starts folded on each launch.
    toggleCoordinator: (machineId, coordinatorKey) => {
      const current = get().expandedCoordinatorsByMachine;
      // Folded and unfolded, it lists the first ten again (contract/workerOrder.ts).
      const older = get().expandedCoordinatorOlderByMachine;
      if ((older[machineId] ?? []).includes(coordinatorKey)) {
        toggleIn('expandedCoordinatorOlderByMachine', machineId, coordinatorKey);
      }
      set({
        expandedCoordinatorsByMachine: {
          ...current,
          [machineId]: toggled(current[machineId] ?? [], coordinatorKey),
        },
      });
    },

    toggleCoordinatorOlder: (machineId, coordinatorKey) =>
      toggleIn('expandedCoordinatorOlderByMachine', machineId, coordinatorKey),

    toggleProjectFolders: (machineId, projectKey) => toggleIn('expandedProjectFoldersByMachine', machineId, projectKey),

    openProjectFolders: (machineId, projectKey) => {
      const { expandedProjectsByMachine: projects, expandedProjectFoldersByMachine: folders } = get();
      const projectOpen = (projects[machineId] ?? []).includes(projectKey);
      const foldersOpen = (folders[machineId] ?? []).includes(projectKey);
      if (projectOpen && foldersOpen) return;
      set({
        expandedProjectsByMachine: projectOpen
          ? projects
          : { ...projects, [machineId]: [...(projects[machineId] ?? []), projectKey] },
        expandedProjectFoldersByMachine: foldersOpen
          ? folders
          : { ...folders, [machineId]: [...(folders[machineId] ?? []), projectKey] },
      });
      persist();
    },

    openDrafts: (machineId, projectKey) => {
      const draftsKey = `${projectKey}|drafts`;
      const drafts = get().expandedDraftSessionKeysByMachine;
      const projects = get().expandedProjectsByMachine;
      const draftsOpen = (drafts[machineId] ?? []).includes(draftsKey);
      const projectOpen = (projects[machineId] ?? []).includes(projectKey);
      if (draftsOpen && projectOpen) return;
      set({
        expandedDraftSessionKeysByMachine: draftsOpen
          ? drafts
          : { ...drafts, [machineId]: [...(drafts[machineId] ?? []), draftsKey] },
        expandedProjectsByMachine: projectOpen
          ? projects
          : { ...projects, [machineId]: [...(projects[machineId] ?? []), projectKey] },
      });
      if (!projectOpen) persist();
    },

    openSession: (machineId, plan) => {
      const state = get();
      const opened = (list: readonly string[] | undefined, key: string | null): string[] | null =>
        key === null || (list ?? []).includes(key) ? null : [...(list ?? []), key];
      const update: Partial<CollapseState> = {};
      let persisted = false;
      const project = opened(state.expandedProjectsByMachine[machineId], plan.projectKey);
      if (project !== null) {
        update.expandedProjectsByMachine = { ...state.expandedProjectsByMachine, [machineId]: project };
        persisted = true;
      }
      const collection = opened(state.expandedCollectionsByMachine[machineId], plan.collectionId);
      if (collection !== null) {
        update.expandedCollectionsByMachine = { ...state.expandedCollectionsByMachine, [machineId]: collection };
        persisted = true;
      }
      const group = opened(state.expandedGroupsByMachine[machineId], plan.groupCollapseKey);
      if (group !== null) {
        update.expandedGroupsByMachine = { ...state.expandedGroupsByMachine, [machineId]: group };
        persisted = true;
      }
      // The heading, with the same three lists `toggleSessionKind` keeps.
      const kind = plan.kindCollapseKey;
      if (isDraftsKey(kind)) {
        const drafts = opened(state.expandedDraftSessionKeysByMachine[machineId], kind);
        if (drafts !== null)
          update.expandedDraftSessionKeysByMachine = { ...state.expandedDraftSessionKeysByMachine, [machineId]: drafts };
      } else if (startsFolded(kind)) {
        const folded = opened(state.expandedParkedSessionKeysByMachine[machineId], kind);
        if (folded !== null)
          update.expandedParkedSessionKeysByMachine = { ...state.expandedParkedSessionKeysByMachine, [machineId]: folded };
      } else if ((state.collapsedSessionKindsByMachine[machineId] ?? []).includes(kind)) {
        update.collapsedSessionKindsByMachine = {
          ...state.collapsedSessionKindsByMachine,
          [machineId]: (state.collapsedSessionKindsByMachine[machineId] ?? []).filter((key) => key !== kind),
        };
        persisted = true;
      }
      if (Object.keys(update).length === 0) return;
      set(update);
      if (persisted) persist();
    },

    toggleMachine: (machineId) => {
      set({ collapsedMachineIds: toggled(get().collapsedMachineIds, machineId) });
    },

    collapseAllProjects: (machineId) => {
      set({
        expandedProjectsByMachine: { ...get().expandedProjectsByMachine, [machineId]: [] },
        expandedCollectionsByMachine: { ...get().expandedCollectionsByMachine, [machineId]: [] },
      });
      persist();
    },

    expandAllProjects: (machineId, projectKeys, collectionIds) => {
      set({
        expandedProjectsByMachine: {
          ...get().expandedProjectsByMachine,
          [machineId]: [...projectKeys],
        },
        expandedCollectionsByMachine: {
          ...get().expandedCollectionsByMachine,
          [machineId]: [...collectionIds],
        },
      });
      persist();
    },
  };
});
