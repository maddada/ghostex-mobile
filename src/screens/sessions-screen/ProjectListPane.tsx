/**
 * The Sessions page's project list with its own folds.
 *
 * CDXC:Sessions 2027-01-02 WHY: The page itself listened to what is open and closed, so every tap on a heading drew the
 * whole page anew, its header, bars, menus and every row, before the first row moved. Only this part listens now, and
 * of its rows only those that changed are drawn.
 */

import { useMemo, useRef, type ReactElement } from 'react';

import { useCollapseStore } from '../../components/sessions/collapseStore';
import {
  hideProjectsWithoutSessions,
  type DrawerBlock,
  type DrawerCollapseInput,
} from '../../components/sessions/drawerModel';
import {
  DrawRowContext,
  projectListKey,
  renderProjectListRow,
  useDrawRow,
  type ProjectListActions,
  type ProjectListInput,
} from '../../components/sessions/ProjectList';
import { projectListRows, reuseRows, type ProjectListRow } from '../../components/sessions/projectListRows';
import { sessionItemCoordinatorKey } from '../../contract/grouping';
import { SessionList, type SessionListProps } from './session-list';

type FoldAction =
  | 'toggleProject'
  | 'toggleCollection'
  | 'toggleGroup'
  | 'toggleSessionKind'
  | 'toggleCoordinator'
  | 'toggleCoordinatorOlder'
  | 'toggleFolders';

/** What the page does for the list; opening and closing is the list's own. */
export type ProjectListPageActions = Omit<ProjectListActions, FoldAction>;

const NO_BLOCKS: DrawerBlock[] = [];

export function ProjectListPane<U>({
  blocksWith,
  hideProjects,
  showAllProjects,
  page,
  classic,
  classicShows,
  footer,
  unified,
}: {
  /** The list's blocks by what is open; stable while nothing it reads changes. */
  blocksWith: (collapse: DrawerCollapseInput) => DrawerBlock[];
  hideProjects: boolean;
  showAllProjects: boolean;
  /** A new one with every drawing of the page, which draws every row anew. */
  page: Omit<ProjectListInput, 'actions'> & { actions: ProjectListPageActions };
  classic: Omit<
    SessionListProps<ProjectListRow>,
    'data' | 'keyExtractor' | 'renderItem' | 'ListFooterComponent'
  >;
  classicShows: string;
  /** `emptyProjects`: how many projects have no chats. */
  footer: (emptyProjects: number) => ReactElement;
  /** The Unified list's props while it is on, else null. */
  unified: SessionListProps<U> | null;
}): ReactElement {
  const collapse = useCollapseStore();
  const on = unified === null;
  const { tileColumns } = page;
  const visible = useMemo(
    () =>
      hideProjectsWithoutSessions(
        on ? blocksWith(useCollapseStore.getState()) : NO_BLOCKS,
        hideProjects,
        showAllProjects,
      ),
    // What the blocks read of the store.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      on,
      blocksWith,
      hideProjects,
      showAllProjects,
      collapse.expandedProjectsByMachine,
      collapse.expandedCollectionsByMachine,
      collapse.expandedGroupsByMachine,
      collapse.collapsedSessionKindsByMachine,
      collapse.expandedCoordinatorsByMachine,
      collapse.expandedCoordinatorOlderByMachine,
      collapse.expandedParkedSessionKeysByMachine,
      collapse.expandedDraftSessionKeysByMachine,
    ],
  );
  const openFolders = collapse.expandedProjectFoldersByMachine;
  const lastRows = useRef<readonly ProjectListRow[]>([]);
  const rows = useMemo(
    () =>
      (lastRows.current = reuseRows(
        lastRows.current,
        projectListRows(visible.blocks, tileColumns, (machineId, projectKey) =>
          (openFolders[machineId] ?? []).includes(projectKey),
        ),
      )),
    [openFolders, tileColumns, visible],
  );

  const folds = useMemo((): Pick<ProjectListActions, FoldAction> => {
    const store = useCollapseStore.getState;
    return {
      toggleProject: (machineId, header) => store().toggleProject(machineId, header.projectKey),
      toggleCollection: (machineId, header) => store().toggleCollection(machineId, header.collectionId),
      toggleGroup: (machineId, item) => store().toggleGroup(machineId, item.groupCollapseKey),
      toggleSessionKind: (machineId, item) => store().toggleSessionKind(machineId, item.kindCollapseKey),
      toggleCoordinator: (machineId, item) => store().toggleCoordinator(machineId, sessionItemCoordinatorKey(item)),
      toggleCoordinatorOlder: (machineId, coordinatorKey) => store().toggleCoordinatorOlder(machineId, coordinatorKey),
      toggleFolders: (machineId, header) =>
        header.collapsed
          ? store().openProjectFolders(machineId, header.projectKey)
          : store().toggleProjectFolders(machineId, header.projectKey),
    };
  }, []);
  const input = useMemo((): ProjectListInput => ({ ...page, actions: { ...page.actions, ...folds } }), [folds, page]);
  const drawRow = useDrawRow(input);

  return (
    <DrawRowContext.Provider value={drawRow}>
      <SessionList<U, ProjectListRow>
        unified={unified}
        classicShows={classicShows}
        classic={{
          ...classic,
          data: rows,
          keyExtractor: projectListKey,
          renderItem: renderProjectListRow,
          ListFooterComponent: footer(visible.emptyProjects),
        }}
      />
    </DrawRowContext.Provider>
  );
}
