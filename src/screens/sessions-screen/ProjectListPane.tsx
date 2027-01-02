/**
 * The Sessions page's project list with its own folds.
 *
 * CDXC:Sessions 2027-01-02 WHY: The page itself listened to what is open and closed, so every tap on a heading drew the
 * whole page anew, its header, bars, menus and every row, before the first row moved. Only this part listens now, and
 * of its rows only those that changed are drawn.
 */

import { useMemo, useRef, type ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';

import { useCollapseStore } from '../../components/sessions/collapseStore';
import {
  hideProjectsWithoutSessions,
  type DrawerBlock,
  type DrawerCollapseInput,
} from '../../components/sessions/drawerModel';
import { FoldCell, FoldStageContext, LIST_END } from '../../components/sessions/listFold/FoldCell';
import { useListFolds } from '../../components/sessions/listFold/useListFolds';
import {
  DrawRowContext,
  projectListKey,
  renderProjectListRow,
  useDrawRow,
  withFillers,
  type ProjectListActions,
  type ProjectListEntry,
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
const keyOf = (row: ProjectListRow): string => projectListKey(row);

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
    SessionListProps<ProjectListEntry>,
    'data' | 'keyExtractor' | 'renderItem' | 'ListFooterComponent' | 'CellRendererComponent'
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

  const { shown, closing, foldNext, stage, frame } = useListFolds(rows, keyOf);
  const data = useMemo(() => withFillers(shown), [shown]);

  const folds = useMemo((): Pick<ProjectListActions, FoldAction> => {
    /** Everything that opens or closes by a tap in the list moves. */
    const fold = (change: (store: ReturnType<typeof useCollapseStore.getState>) => void): void => {
      foldNext();
      change(useCollapseStore.getState());
    };
    return {
      toggleProject: (machineId, header) => fold((store) => store.toggleProject(machineId, header.projectKey)),
      toggleCollection: (machineId, header) => fold((store) => store.toggleCollection(machineId, header.collectionId)),
      toggleGroup: (machineId, item) => fold((store) => store.toggleGroup(machineId, item.groupCollapseKey)),
      toggleSessionKind: (machineId, item) => fold((store) => store.toggleSessionKind(machineId, item.kindCollapseKey)),
      toggleCoordinator: (machineId, item) =>
        fold((store) => store.toggleCoordinator(machineId, sessionItemCoordinatorKey(item))),
      toggleCoordinatorOlder: (machineId, coordinatorKey) =>
        fold((store) => store.toggleCoordinatorOlder(machineId, coordinatorKey)),
      toggleFolders: (machineId, header) =>
        fold((store) =>
          header.collapsed
            ? store.openProjectFolders(machineId, header.projectKey)
            : store.toggleProjectFolders(machineId, header.projectKey),
        ),
    };
  }, [foldNext]);
  const input = useMemo((): ProjectListInput => ({ ...page, actions: { ...page.actions, ...folds } }), [folds, page]);
  const drawRow = useDrawRow(input);

  return (
    <FoldStageContext.Provider value={stage}>
      <DrawRowContext.Provider value={drawRow}>
        <View ref={frame} style={styles.frame}>
          <SessionList<U, ProjectListEntry>
            unified={unified}
            classicShows={classicShows}
            closing={closing}
            classic={{
              ...classic,
              data,
              keyExtractor: projectListKey,
              renderItem: renderProjectListRow,
              CellRendererComponent: FoldCell,
              ListFooterComponent: <FoldCell cellKey={LIST_END}>{footer(visible.emptyProjects)}</FoldCell>,
              // Android takes rows off the screen by their own place in the list, also while they are moved into view.
              removeClippedSubviews: false,
            }}
          />
        </View>
      </DrawRowContext.Provider>
    </FoldStageContext.Provider>
  );
}

const styles = StyleSheet.create({ frame: { flex: 1 } });
