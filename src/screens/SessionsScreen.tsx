/**
 * Sessions drawer as the app's home page (docs/specs/sessions-drawer.md §§1-6):
 * header + status line + flat drawer list built from
 * buildDrawerItems, with session/project context menus, creation flows,
 * recovery sheet, and focus-scoped 5s inventory polling. The sessions that wait
 * for the user stand on the Inbox card above the bottom bar (`triage/`).
 */

import { isCoordinatorDraft } from '../chat/native/coordinatorDrafts';
import { SpaceEditorCopy } from '../copy/spaceEditor';
import { showToast } from '../components/common/appToast';
import { muteSpace, orderSpaces } from '../spaces/spacesClient';
import {
  Children,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from 'react';
import { CountBadge } from '../components/common/CountBadge';
import { setNewChatOpener } from './sessions-screen/newChatOpener';
import { setAgentMenuOpener, setNewSessionOpener, type AgentMenuPlace } from './sessions-screen/newSessionOpener';
import { prefetchCoordinatorDetails } from '../coordinators/coordinatorCache';
import { SessionsScreenOverlays, tileCountsLine } from './sessions-screen/SessionsScreenOverlays';
import {
  agentSpaceOfProject,
  newSessionComputersNow,
  summaryOfProjectWorkspace,
} from './sessions-screen/new-session-place';
import { NewSessionButton, newSessionEmptyList } from './sessions-screen/new-session-button';
import { UpdateButton } from './sessions-screen/UpdateButton';
import { useAgentDefaultsRefresh } from '../agents/agentDefaults';
import { isGithubRemote } from '../agents/agentFallback';
import { ComputerLoadNotices } from '../components/sessions/ComputerLoadNotices';
import {
  AppState,
  BackHandler,
  Platform,
  Pressable,
  Text,
  View,
  type ViewInstance,
} from 'react-native';
import { RefreshControl } from 'react-native-gesture-handler';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GhostexNative } from '../../modules/ghostex-native/src';
import { reportMissingAgentError } from '../agents/missingAgent';
import { logAppEvent } from '../app/appLog';
import ConfirmDialog from '../components/common/ConfirmDialog';
import { alertState, subscribeAlerts } from '../components/common/dialog/alert';
import { ToastPlace } from '../components/common/appToast';
import NoticeToast, { type Notice } from '../components/common/NoticeToast';
import ProgressOverlay from '../components/common/ProgressOverlay';
import { measureInWindow } from '../components/common/measureInWindow';
import { bandRowFrame } from '../components/common/verticalBar/layout';
import {
  useBandOverflow,
  useContentTop,
  useFoldDivisions,
  useHeaderPlacement,
  useLiveMenuAnchor,
  useRailButtons,
  useReportedWidth,
  useScrollToBarEdges,
  useVerticalBarSpace,
  type RailButtons,
  type RailEntry,
} from '../components/common/verticalBar/VerticalBarArea';
import { useCollapseStore } from '../components/sessions/collapseStore';
import { useOpenProjectDraftsOnArrival, useShowOpenedComputer } from '../components/sessions/useDraftArrivals';
import { useSessionListClock } from '../components/sessions/useSessionListClock';
import { holdWorkerOrder } from '../contract/workerOrder';
import ContextMenu, { type ContextMenuItem } from '../components/sessions/ContextMenu';
import {
  autopilotEntryStatus,
  buildDrawerList,
  hideProjectsWithoutSessions,
  hidesProjectsWithoutSessions,
  type DrawerBlock,
  everyComputerList,
  everyComputerSessions,
  listMachine,
  withTagFilter,
} from '../components/sessions/drawerModel';
import { ComputersLine, type ComputerRow } from '../components/sessions/ComputersMenu';
import { NOTHING_HIDDEN, useShownComputersStore } from '../components/sessions/shownComputers';
import { useTagFilterStore } from '../components/sessions/tagFilterStore';
import { enabledVisibleTagFilters, UNTAGGED_TAG_FILTER } from '../contract/sessionTagList';
import { SESSION_TAG_SECTIONS } from '../contract/sessionTags';
import { drawerStatusLine } from '../components/sessions/drawerStatusLine';
import {
  GaugeGlyph,
  ListGlyph,
  MachinesGlyph,
  SettingsGlyph,
  MenuGlyph,
  PlusGlyph,
  SearchGlyph,
  TilesGlyph,
  WorldGlyph,
} from '../components/sessions/icons';
import { EditGlyph } from '../components/sessions/unified/glyphs';
import { BellGlyph, BellOffGlyph } from '../notifications/icons';
import { setAskAfterPairingCanPresent } from '../notifications/askAfterPairing';
import { bellLabel, BellWithCount, useNeedsYouCount } from '../notifications/NotificationsBell';
import { VoiceButton } from '../voice/VoiceButton';
import { useVoiceStore, voiceActive, VOICE_SUPPORTED } from '../voice/conversation';
import MachineTabs, {
  MACHINE_TAB_ADD,
  type MachineTabItem,
  type MachineTabStripItem,
} from '../components/sessions/MachineTabs';
import SpaceSwipe from '../components/sessions/SpaceSwipe';
import SpaceSwipeLine, { useSpaceSwipeTarget } from '../components/sessions/SpaceSwipeLine';
import SpaceTabs, { SPACE_CHIP_HEIGHT, spaceMenuIcon, spaceRowOrder } from '../components/sessions/SpaceTabs';
import { useExtensionPanels } from '../extensions/useExtensionPanels';
import ChiefRow, { CHIEF_LABEL, CHIEF_NAME } from '../components/sessions/ChiefRow';
import ChiefEarlierChatsSheet from '../components/sessions/ChiefEarlierChatsSheet';
import { CoordinatorsV2AnnounceSheet } from '../components/sessions/CoordinatorsV2AnnounceSheet';
import { NativeModeAnnounceSheet } from '../components/sessions/NativeModeAnnounceSheet';
import { PairingLevelSheet } from '../components/permissions/PairingLevelSheet';
import { PermissionsCopy } from '../copy/permissions';
import { runGhostexCli } from '../components/sessions/cli';
import {
  chiefRowOf,
  hasHomeProject,
  HOME_LABEL,
  homeProjectIdIn,
  MAIN_HUB_EXPLANATION,
  CHIEF_CHANGE_AGENT_BODY,
  CHIEF_SET_AGENT_TIMEOUT_MS,
  CHIEF_WORKING_BODY,
  CHIEF_WORKING_CONFIRM,
  CHIEF_WORKING_TITLE,
  chiefChangesAgentInPlace,
  chiefSetAgentAsks,
  CHIEF_CHANGE_AGENT_TITLE,
  parseChiefAgents,
  parseChiefDefaultAgent,
  parseChiefEarlierChats,
  type ChiefEarlierChat,
  type ChiefEarlierRow,
  type ChiefRowModel,
} from '../contract/chief';
import { sessionMenuIcon } from '../session-menu/glyphs';
import {
  chiefNewChatCommand,
  chiefOpenCommand,
  chiefSetAgentCommand,
  chiefStatusCommand,
  chiefStopAskingCommand,
} from '../commands/ghostexCli';
import WorkspaceTile, { workspaceMenuItems } from '../components/sessions/WorkspaceTile';
import { agentChoicePlace, parseAgentChoiceScope, type AgentChoiceContext } from '../components/sessions/agentChoice';
import { useLauncherStore } from '../components/sessions/launcherStore';
import { expandedGroupBackground, inkWash, sidebarInk } from '../components/sessions/rows';
import SessionSearchSheet, { type ProjectHistoryScope } from '../components/sessions/SessionSearchSheet';
import { useProjectList, type ProjectListActions } from '../components/sessions/ProjectList';
import { useLongPressHint } from '../components/sessions/longPressHint';
import SpacesTitle from '../components/sessions/SpacesTitle';
import { useGbots } from './sessions-screen/use-gbots';
import { useSearchTargets } from './sessions-screen/use-search-targets';
import { gbotsOnIn, gbotsSpace, openedByChief, type GbotChatItem } from '../contract/gbots';
import GbotsList from '../components/sessions/GbotsList';
import { GbotsMainCard, GbotsMainPill, useGbotsMain, useMachineOfServer } from '../components/sessions/GbotsMainCard';
import SessionRow from '../components/sessions/SessionRow';
import { airBots, airGroups, GBOTS_GROUP } from '../contract/airGroups';
import { airArchiveAfterDays, airOpens, buildAirList, earlierAiChats, type AirSource } from '../contract/airList';
import { GxAirCopy } from '../copy/gxAir';
import { AirList, type AirAi, type AirListActions } from '../gxAir/AirList';
import { useGxAirShown } from '../gxAir/store';
import { DemoCopy } from '../demo/copy';
import { isDemoMachine } from '../demo/identity';
import { createSessionInGroupCommand } from '../commands/ghostexCli';
import {
  countTileStatus,
  workingCrews,
  isAutopilotRowOf,
  machineSessionCounts,
  sessionItemCoordinatorKey,
} from '../contract/grouping';
import {
  EMPTY_SIDEBAR_SPACES,
  NO_SUMMARY_CAPABILITIES,
  type GhostexMobileSummary,
  type GhostexSession,
} from '../contract/mobileSummary';
import {
  ContextMenuCopy,
  DuoChromeCopy,
  NewSessionCopy,
  PanesCopy,
  ProgressCopy,
  SessionSearchCopy,
  StripCopy,
  WebPreviewCopy,
  WallCopy,
} from '../copy';
import { SessionsPageCopy } from '../copy/sessionsPage';
import JustPairedLine from './sessions-screen/JustPairedLine';
import StoreUpdateCard from './sessions-screen/StoreUpdateCard';
import { usePairingLanding } from './sessions-screen/use-pairing-landing';
import { AwayCard } from './sessions-screen/AwayCard';
import { MachineNoticeLine, useShownNotices } from './sessions-screen/MachineNotice';
import { useConnectionEntries } from '../components/sessions/useConnectionEntries';
import { useComputersOnce } from '../machines/computersInUse';
import { useConnectionHealth } from '../machines/connectionHealth';
import { useJustPairedStore } from '../machines/justPaired';
import { inventoryConnectionState } from '../machines/linkStatus';
import { listsOfOneComputer } from '../machines/sameServer';
import { machineNotice, machineShortName } from '../components/sessions/machineNotice';
import { useAwayComputersStore } from '../machines/awayComputers';
import { useInventoryStore } from '../inventory/store';
import { machineDisplayLabel, selectedMachine, useMachinesStore, type MachineRecord } from '../machines/store';
import {
  computerLook,
  forgetComputerIcon,
  readComputerIcon,
  restoreComputerIcons,
  setConnectedComputers,
  useComputerIconsStore,
} from '../machines/computerIcons';
import type { RootStackParamList } from '../navigation/types';
import {
  collectionIdByProjectId,
  filterSummaryForSpace,
  resolveSelectedSpaceId,
  spaceRowItems,
  spaceSessionCounts,
  type SpaceRowItem,
} from '../spaces/spaceFilter';
import { firstProjectIcons, followsFirstProject } from '../spaces/firstProjectIcon';
import { HOME_SPACE_ID, rowSpaces } from '../spaces/homeSpace';
import { OTHER_SIDEBAR_SPACE_ID } from '../spaces/otherSpace';
import { spaceEditorTarget } from '../spaces/spaceEditorTarget';
import { withOrder } from '../spaces/spaceOrder';
import { ACTIVE_SPACE_ID, activeProjectsOn, filterSummaryForActiveProjects, ghostexAiRefs } from '../spaces/activeProjects';
import { removeActiveProjects } from '../spaces/removeActiveProjects';
import { useSpacesStore } from '../spaces/store';
import { useActiveProjectsClock } from '../spaces/useActiveProjectsClock';
import { revealSessionWorkspace, useWorkspacesStore } from '../workspaces/store';
import { restoreClosedSession } from '../sessions/closedSessions';
import { filterSummaryForWorkspace, resolveWorkspaceId, workspaceSwitchTarget } from '../workspaces/workspaceFilter';
import { useSettingsStore, type SessionListView } from '../settings/store';
import { attachSessionKey, useTerminalStore } from '../terminal/sessions';
import { GhostexPalette } from '../theme/palette';
import { useStatusBarStyle } from '../theme/statusBar';
import { useAppearance } from '../theme/useAppearance';
import { HeaderBackdrop } from '../theme/HeaderBackdrop';
import { ScreenArtBackdrop, useHasScreenArtBackdrop } from '../theme/ScreenArtBackdrop';
import { clearDialBackoff } from '../remote/dialBackoff';
import { NONE, type Overlay } from './sessions-screen/session-actions';
import { SessionList } from './sessions-screen/session-list';
import {
  BOTTOM_BAR_OVER_LIST,
  SessionsBottomBar,
  useAboveBottomBar,
  useSessionsListEnd,
} from './sessions-screen/BottomBar';
import {
  BAND_ROW_PADDING,
  HEADER_BAND_BUTTONS,
  HEADER_GAP,
  SESSIONS_HEADER_HEIGHT,
  styles,
} from './sessions-screen/styles';
import { useSessionsScreenActions } from './sessions-screen/use-sessions-screen-actions';
import { useSessionsScreenMenus } from './sessions-screen/use-sessions-screen-menus';
import { makeSnoozeSession, useUnifiedList } from './sessions-screen/use-unified-list';
import { machineTabsVisible } from './sessions-screen/machineStripPolicy';
import { useListInventories, withoutSessions } from '../cloudBoxes/listInventories';
import { usePrimaryComputer } from '../settingsSync/primary';
import { useSidebarOrganization } from '../settingsSync/sidebarOrganization';
import { useCloudWhere } from '../cloudBoxes/whereMenu';
import type { PhoneBoxStart } from '../cloudBoxes/phoneStartFlow';
import { wallColumns } from './wall/layout';
import { wallTargets } from './wall/previews';
import { useWallPreviews } from './wall/useWallPreviews';
import WallSwitch, { WALL_SWITCH_WIDTH } from './wall/WallSwitch';
import { mergedTriageWaits, triageSessions, unifiedTriageWaits, type TriageWait } from './triage/model';
import { changeInboxRun, startInboxRun } from '../inbox/runStore';
import InboxLine from './triage/InboxLine';
import { sessionTagsOnIn } from '../sessions/sessionTagsSwitch';

const NO_ENTRIES: DrawerBlock[] = [];
type Props = NativeStackScreenProps<RootStackParamList, 'Sessions'>;

const NO_SPACES: readonly string[] = [];

/** What Main Hub is, at the top of its menus (the desktop's hover card). */
const MAIN_HUB_NOTES: ContextMenuItem[] = [
  ...MAIN_HUB_EXPLANATION.map((line, index): ContextMenuItem => ({
    kind: 'note',
    key: `main-hub-note-${index}`,
    label: line,
  })),
  { kind: 'separator', key: 'main-hub-note-end' },
];

/**
 * How long a session menu closed by a row that waits for it (`afterSessionMenu`) may take to report its dismissal
 * before the row's work is dropped: a working value, well over the menu's fade.
 */
const SESSION_MENU_DISMISS_LIMIT_MS = 1500;

/** A Space the user made, which can be edited and muted; Home and Other are always there. */
const isOwnSpace = (spaceId: string): boolean => spaceId !== HOME_SPACE_ID && spaceId !== OTHER_SIDEBAR_SPACE_ID;

/** No worker moves under a finger on the list (contract/workerOrder.ts). */
const HOLDS_WORKER_ORDER = {
  onTouchStart: () => holdWorkerOrder('finger', true),
  onTouchEnd: () => holdWorkerOrder('finger', false),
  onTouchCancel: () => holdWorkerOrder('finger', false),
};

export default function SessionsScreen({ navigation }: Props) {
  const headerPlacement = useHeaderPlacement();
  const isFocused = useIsFocused();
  // Only machines the user keeps visible reach the tab strip, the drawer, and
  // the polling loop; hidden ones stay in Machines and are never connected to.
  const machines = useComputersOnce();
  const selectedEntry = useMachinesStore((state) => selectedMachine(state));
  // A computer saved twice shows once (machines/sameServer.ts), so the selected entry can be the other one.
  const selectedComputer = useInventoryStore((state) => {
    if (selectedEntry === null || machines.some(({ id }) => id === selectedEntry.id)) return selectedEntry;
    const listOf = (id: string) => state.inventoriesByMachineId[id]?.summary;
    return machines.find(({ id }) => listsOfOneComputer(listOf(id), listOf(selectedEntry.id))) ?? selectedEntry;
  });
  const selectMachine = useMachinesStore((state) => state.selectMachine);
  // Cloud Box sessions are listed inside their home project (cloudBoxes/listInventories.ts).
  const inventoriesByMachineId = useListInventories();
  // The computer the list is drawn for: the selected one, or another with a list while it has none (drawerModel.ts).
  const machine = useMemo(
    () => listMachine(selectedComputer, machines, inventoriesByMachineId),
    [selectedComputer, machines, inventoriesByMachineId],
  );
  const computerIconFacts = useComputerIconsStore((state) => state.facts);
  const connectionHealth = useConnectionHealth((state) => state.byId);
  const refreshMachine = useInventoryStore((state) => state.refreshMachine);
  const refreshMachineFresh = useInventoryStore((state) => state.refreshMachineFresh);
  const retryMachine = useInventoryStore((state) => state.retryMachine);
  const refreshAll = useInventoryStore((state) => state.refreshAll);
  const needsYou = useNeedsYouCount();
  const selectedSpaceIdByMachine = useSpacesStore((state) => state.selectedSpaceIdByMachine);
  const selectSpace = useSpacesStore((state) => state.selectSpace);
  const autopilotShown = useSpacesStore((state) => state.autopilotShown);
  const showAutopilot = useSpacesStore((state) => state.showAutopilot);
  const hiddenShown = useSpacesStore((state) => state.hiddenShown);
  const showHidden = useSpacesStore((state) => state.showHidden);
  const selectedWorkspaceIdByMachine = useWorkspacesStore((state) => state.selectedWorkspaceIdByMachine);
  const selectWorkspace = useWorkspacesStore((state) => state.selectWorkspace);
  const recentWorkspaceIdsByMachine = useWorkspacesStore((state) => state.recentWorkspaceIdsByMachine);

  const collapse = useCollapseStore();
  /**
   * The GBots list shows in the Sessions list's place (contract/gbots.ts), reached from the ☰ menu; it shows only while
   * the drawn computer has GBots on.
   */
  const gxAir = useGxAirShown();
  const [gbotsView, setGbotsView] = useState(false);
  const gbotsSummary = machine === null ? null : (inventoriesByMachineId[machine.id]?.summary ?? null);
  const gbotsAvailable = machine !== null && gbotsOnIn(gbotsSummary);
  const gbotsShown = gbotsView && gbotsAvailable && !gxAir;
  const primaryAgentId = useLauncherStore((state) => state.primaryAgentId);
  const agentByProject = useLauncherStore((state) => state.agentByProject);
  const agentBySpace = useLauncherStore((state) => state.agentBySpace);
  const agentPickedOver = useLauncherStore((state) => state.agentPickedOver);
  const agentChoices = useMemo(
    () => ({
      last: primaryAgentId,
      byProject: agentByProject,
      bySpace: agentBySpace,
      pickedOver: agentPickedOver,
    }),
    [primaryAgentId, agentByProject, agentBySpace, agentPickedOver],
  );
  const lastActionByProject = useLauncherStore((state) => state.lastActionByProject);
  const selectedSessionKey = useTerminalStore((state) => state.selectedSessionKey);
  const sidebarGroupsOpacityPercent = useSettingsStore((state) => state.settings.sidebarGroupsOpacityPercent);
  const setSetting = useSettingsStore((state) => state.setSetting);
  const sidebarAppearance = useAppearance();
  useStatusBarStyle(sidebarAppearance.light);
  // The list's ink (rows.tsx): on a light appearance the screen's own captions take the desktop's dark text.
  const listInk = sidebarInk(sidebarAppearance.light);
  const neutralExpandedGroupSurface = useMemo(
    () => expandedGroupBackground(sidebarAppearance.background),
    [sidebarAppearance.background],
  );

  const [overlay, setOverlayState] = useState<Overlay>(NONE);
  /** What a pick in the agent menu's project list opens once the sheet has gone. */
  const afterProjectSheet = useRef<(() => void) | null>(null);
  /**
   * What a session menu row starts once the menu has gone (iOS), and that menu, drawn hidden until its dismissal
   * reports back. Such a row presents a modal of its own (Make Main Coordinator's progress), and a presentation
   * started while the menu's modal is still dismissing can throw or never settle (ContextMenu `onDismissed`).
   * Unmounted at once, as every other row still has it, the menu never reports its dismissal. Android has no
   * `onDismiss`, so the work runs at once.
   *
   * While such a menu is going, a long press opens no session menu: a menu opened over the dismissing one would
   * take its place, and its dismissal would no longer say which menu had gone. If the dismissal is not reported
   * within `SESSION_MENU_DISMISS_LIMIT_MS`, the work is dropped, never started, and the notice says so.
   */
  const afterSessionMenu = useRef<(() => void) | null>(null);
  const sessionMenuDismissLimit = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [closingSessionMenu, setClosingSessionMenu] = useState<Extract<Overlay, { kind: 'sessionMenu' }> | null>(
    null,
  );
  const setOverlay = useCallback((next: Overlay): void => {
    if (next.kind === 'sessionMenu' && afterSessionMenu.current !== null) return;
    holdWorkerOrder('menu', next.kind !== NONE.kind);
    setOverlayState(next);
  }, []);
  const closeSessionMenuThen = (work: () => void): void => {
    const shown = overlay.kind === 'sessionMenu' ? overlay : null;
    setOverlay(NONE);
    if (Platform.OS !== 'ios' || shown === null) {
      work();
      return;
    }
    afterSessionMenu.current = work;
    setClosingSessionMenu(shown);
    sessionMenuDismissLimit.current = setTimeout(() => {
      sessionMenuDismissLimit.current = null;
      afterSessionMenu.current = null;
      setClosingSessionMenu(null);
      setTransientStatus(ContextMenuCopy.notStarted);
    }, SESSION_MENU_DISMISS_LIMIT_MS);
  };
  const onSessionMenuDismissed = (): void => {
    if (sessionMenuDismissLimit.current !== null) clearTimeout(sessionMenuDismissLimit.current);
    sessionMenuDismissLimit.current = null;
    const work = afterSessionMenu.current;
    afterSessionMenu.current = null;
    setClosingSessionMenu(null);
    work?.();
  };
  useEffect(
    () => () => {
      if (sessionMenuDismissLimit.current !== null) clearTimeout(sessionMenuDismissLimit.current);
    },
    [],
  );
  const sessionMenu = overlay.kind === 'sessionMenu' ? overlay : closingSessionMenu;
  /** New session › Cloud Box with the computer off: the first message the phone starts the box with. */
  const [phoneBoxStart, setPhoneBoxStart] = useState<PhoneBoxStart | null>(null);
  // New session › Where (This computer or Cloud Box) for the project whose agent menu is open.
  useCloudWhere(
    overlay.kind === 'agentMenu' ? overlay.ctx.machine.id : null,
    overlay.kind === 'agentMenu' ? overlay.ctx.header.projectId : null,
  );
  const [sessionSearch, setSessionSearch] = useState<
    { kind: 'all' } | { kind: 'projectHistory'; scope: ProjectHistoryScope } | null
  >(null);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  // The level sheet after pairing goes first; the notifications ask and one-time sheets wait for it to settle and close.
  const [levelSheetOpen, setLevelSheetOpen] = useState(false);
  const [levelSheetSettledId, setLevelSheetSettledId] = useState<string | null>(null);
  const alertOpen = useSyncExternalStore(subscribeAlerts, () => alertState().queue.length > 0);
  const justPairedId = useJustPairedStore((state) => state.levelMachineId);
  const justPairedMachine = useMemo(
    () => (justPairedId === null ? null : machines.find((entry) => entry.id === justPairedId) ?? null),
    [justPairedId, machines],
  );
  const levelSheetPending =
    justPairedMachine !== null &&
    !isDemoMachine(justPairedMachine) &&
    levelSheetSettledId !== justPairedMachine.id;
  const levelSheetBlocking = levelSheetOpen || levelSheetPending;
  const [progress, setProgress] = useState<string | null>(null);
  /*
   * Pull-to-refresh replaces the old header Refresh button, and owns its own
   * spinner state: the 5s poll flips the inventory's `refreshing` flag on every
   * tick, so driving the control from that would blink it forever.
   */
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeCounter = useRef(0);
  const [tailscaleConnected, setTailscaleConnected] = useState<boolean | null>(null);
  /** Last logged Tailscale state, so the 5s probe logs only transitions. */
  const tailscaleLogged = useRef<boolean | null>(null);

  const machineById = useCallback(
    (id: string): MachineRecord | null => machines.find((entry) => entry.id === id) ?? null,
    [machines],
  );

  const setTransientStatus = useCallback(
    (message: string | null, options: Partial<Pick<Notice, 'title' | 'error' | 'announce'>> = {}): void => {
      if (message === null) {
        setNotice(null);
        return;
      }
      logAppEvent(options.title === undefined ? message : `${options.title}: ${message}`);
      noticeCounter.current += 1;
      setNotice({ id: noticeCounter.current, message, error: false, durationMs: 6000, ...options });
    },
    [],
  );

  // The summary poll is the app's own (src/app/lifecycle.ts): it runs on every screen while
  // the app is in the foreground and a machine is selected, so this screen only hydrates its own stores.
  useFocusEffect(
    useCallback(() => {
      void useCollapseStore.getState().hydrate();
      void useLauncherStore.getState().hydrate();
      void useSpacesStore.getState().hydrate();
      void useWorkspacesStore.getState().hydrate();
    }, []),
  );

  useFocusEffect(
    useCallback(() => {
      let active = true;
      const applyTailscaleState = (connected: boolean): void => {
        if (!active) return;
        setTailscaleConnected(connected);
        if (tailscaleLogged.current !== connected) {
          tailscaleLogged.current = connected;
          logAppEvent(connected ? 'Tailscale: connected' : 'Tailscale: not connected');
        }
      };
      const refreshTailscaleStatus = (): void => {
        void GhostexNative.isTailscaleConnected()
          .then(applyTailscaleState)
          .catch(() => applyTailscaleState(false));
      };

      refreshTailscaleStatus();
      const interval = setInterval(refreshTailscaleStatus, 5000);
      const appStateSubscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') refreshTailscaleStatus();
      });
      return () => {
        active = false;
        clearInterval(interval);
        appStateSubscription.remove();
      };
    }, []),
  );

  // Android Back alternates between sessions and the selected warm terminal.
  // When no terminal is open, consume Back so exiting remains an explicit action.
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return undefined;
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        const terminal = useTerminalStore.getState();
        const selectedTab =
          terminal.tabs.find((tab) => tab.sessionKey === terminal.selectedSessionKey) ??
          terminal.tabs[terminal.tabs.length - 1];
        if (selectedTab !== undefined) {
          terminal.selectTab(selectedTab.sessionKey);
          navigation.navigate('Terminal', {
            sessionKey: selectedTab.sessionKey,
            machineId: selectedTab.machineId,
            title: selectedTab.title,
          });
        }
        return true;
      });
      return () => subscription.remove();
    }, [navigation]),
  );

  const selectedInventory = machine === null ? undefined : inventoriesByMachineId[machine.id];
  const machineWorkspaces = selectedInventory?.summary?.workspaces ?? null;
  /*
   * The workspace the machine's list shows (null while it has no workspaces, which is also every
   * computer with the Workspaces extension off): the stored pick, or the default workspace.
   */
  const selectedWorkspaceId =
    machineWorkspaces === null
      ? null
      : resolveWorkspaceId(machineWorkspaces, machine === null ? undefined : selectedWorkspaceIdByMachine[machine.id]);
  const selectedWorkspace =
    machineWorkspaces === null || selectedWorkspaceId === null
      ? null
      : (machineWorkspaces.workspaces[selectedWorkspaceId] ?? null);
  /** The machine's summary as the shown workspace sees it: its projects, sessions and Spaces. */
  const selectedSummary = useMemo(() => {
    const summary = selectedInventory?.summary ?? null;
    return summary === null || selectedWorkspaceId === null
      ? summary
      : filterSummaryForWorkspace(summary, selectedWorkspaceId);
  }, [selectedInventory?.summary, selectedWorkspaceId]);
  /** Each other computer's shown workspace, for the one list of every computer. */
  const workspaceIdOf = useCallback(
    (machineId: string): string | null => {
      const workspaces = inventoriesByMachineId[machineId]?.summary?.workspaces ?? null;
      return workspaces === null ? null : resolveWorkspaceId(workspaces, selectedWorkspaceIdByMachine[machineId]);
    },
    [inventoriesByMachineId, selectedWorkspaceIdByMachine],
  );
  /*
   * The one list of every computer while Separate by machine is off (components/sessions/drawerModel.ts): its Space
   * row is every computer's Spaces added together, and its dots count every computer's sessions.
   */
  // Under the Unified list only the computers' Spaces are read from it, which no session decides.
  const unifiedShown = useSidebarOrganization(selectedInventory?.summary ?? null).sidebarView === 'unified';
  const spaceInventories = useMemo(
    () => (unifiedShown ? withoutSessions(inventoriesByMachineId) : inventoriesByMachineId),
    [unifiedShown, inventoriesByMachineId],
  );
  const hiddenComputers = useShownComputersStore((state) => state.hidden);
  const everyComputer = useMemo(
    () =>
      machine === null
        ? null
        : everyComputerList(
            {
              machines,
              inventoriesByMachineId: spaceInventories,
              selectedWorkspaceId,
              workspaceIdOf,
              selectedSpaceId: '',
              hiddenComputers,
            },
            machine,
          ),
    [machine, machines, spaceInventories, selectedWorkspaceId, workspaceIdOf, hiddenComputers],
  );
  const listSummary = everyComputer?.summary ?? selectedSummary;
  /** What Sort & Filter › Computers offers, while the list is one of several computers (./shownComputers.ts). */
  const computerRows = useMemo(
    (): ComputerRow[] =>
      everyComputer === null || machines.length < 2
        ? []
        : machines.map((entry) => {
            const inventory = inventoriesByMachineId[entry.id];
            return {
              machineId: entry.id,
              label: machineDisplayLabel(entry),
              connected: inventory !== undefined && inventory.summary !== null && inventory.lastError === null,
              hidden: hiddenComputers.machines.includes(entry.id),
              wait: everyComputer.leftOut?.waits.get(entry.id) ?? null,
            };
          }),
    [everyComputer, machines, inventoriesByMachineId, hiddenComputers],
  );
  const showEveryComputer = useCallback(
    () => useShownComputersStore.getState().change('machines', [], useShownComputersStore.getState().hidden.machines),
    [],
  );
  const machineSpaces = useMemo(
    () =>
      listSummary === null ? EMPTY_SIDEBAR_SPACES : hiddenShown ? listSummary.sidebarSpaces : rowSpaces(listSummary),
    [listSummary, hiddenShown],
  );
  /*
   * The workspace tile leads the Space row only while the computer has more than one workspace
   * (desktop `gx_store_workspace_tile`); the row is not drawn over the Unified list or an extension
   * panel, whose own headers stand where it does. A tap goes where `workspaceSwitchTarget` says.
   */
  const showWorkspaceTile =
    selectedWorkspace !== null &&
    machineWorkspaces !== null &&
    machineWorkspaces.order.length > 1;
  const workspaceSwitchTo =
    machineWorkspaces === null || selectedWorkspaceId === null
      ? null
      : workspaceSwitchTarget(
          machineWorkspaces,
          selectedWorkspaceId,
          machine === null ? [] : (recentWorkspaceIdsByMachine[machine.id] ?? []),
        );
  /*
   * A Space id is only ever resolved against the machine that owns it, so a
   * stored id from another machine — or one this daemon has since deleted —
   * falls back to the first Space, then to the built-in Other.
   */
  // The Active projects star (spaces/activeProjects.ts) shows while the computer's switch is on.
  const activeProjects = activeProjectsOn(selectedSummary);
  const selectedSpaceId = resolveSelectedSpaceId(
    machineSpaces,
    machine === null ? undefined : selectedSpaceIdByMachine[machine.id],
    activeProjects,
    hiddenShown,
  );
  /**
   * The tiles that follow their first project (spaces/firstProjectIcon.ts). They read the list as it is with every
   * computer connected, so a computer that goes offline leaves a tile on the icon it last had.
   */
  const spaceProjectIcons = useMemo(() => {
    if (machine === null || !machineSpaces.order.some((spaceId) => followsFirstProject(listSummary, spaceId))) return {};
    const connected = Object.fromEntries(
      Object.entries(spaceInventories).map(([id, inventory]) => [id, { ...inventory, lastError: null }]),
    );
    const every = everyComputerList(
      { machines, inventoriesByMachineId: connected, selectedWorkspaceId, workspaceIdOf, selectedSpaceId: '' },
      machine,
    );
    return firstProjectIcons(every?.summary ?? selectedSummary);
  }, [machine, machines, machineSpaces, listSummary, selectedSummary, spaceInventories, selectedWorkspaceId, workspaceIdOf]);
  /** The order the user just dragged the Spaces into, until the computer has it. */
  const [draggedSpaceOrder, setDraggedSpaceOrder] = useState<readonly string[] | null>(null);
  /** The computer has Spaces, so Home and Other stand in the row even while every one of them is left out of it. */
  const spacesOn = (listSummary?.sidebarSpaces.order.length ?? 0) > 0;
  const spaceItems = useMemo(() => {
    const order = draggedSpaceOrder === null ? machineSpaces.order : withOrder(machineSpaces.order, draggedSpaceOrder);
    return spaceRowItems({ ...machineSpaces, order }, spaceProjectIcons, hiddenShown);
  }, [machineSpaces, draggedSpaceOrder, spaceProjectIcons, hiddenShown]);
  /** Whether the row leaves out a Space the computer has: a hidden one, or one with only what Home has. */
  const leavesOutSpaces = useMemo(
    () =>
      listSummary !== null &&
      spaceRowItems(listSummary.sidebarSpaces, {}, true).length > spaceRowItems(rowSpaces(listSummary)).length,
    [listSummary],
  );
  const hideProjectIcons = followsFirstProject(listSummary, selectedSpaceId);
  /** The Space row in its order, for the list's swipe between Spaces. */
  const spaceRow = useMemo(() => spaceRowOrder(spaceItems, activeProjects), [spaceItems, activeProjects]);
  const spaceSwipeOrder = useMemo(() => spaceRow.map((item) => item.spaceId), [spaceRow]);
  /**
   * Where a project's agent pick is remembered and which pick it starts (./agentChoice.ts): the
   * computer's "Remember the agent you pick", the project (a worktree counts as its parent) and the
   * Space that shows it: the drawer's selected Space when it lists the project, else the project's
   * own (`agentSpaceOfProject`), so a pick is never looked up or remembered in another Space.
   */
  const agentChoiceContext = useCallback(
    (machineId: string, projectId: string): AgentChoiceContext => {
      const whole = inventoriesByMachineId[machineId]?.summary ?? null;
      // The shown workspace while it lists the project, else the project's own (the shown one can have no Spaces).
      const own =
        whole === null ? null : summaryOfProjectWorkspace(whole, projectId, selectedWorkspaceIdByMachine[machineId]);
      const spaces = own?.sidebarSpaces ?? EMPTY_SIDEBAR_SPACES;
      const drawerSpaceId =
        machineId === machine?.id
          ? selectedSpaceId
          : resolveSelectedSpaceId(spaces, selectedSpaceIdByMachine[machineId]);
      // The project's own Space: a start from New session, a Unified group or the filter can be in another one.
      const spaceId =
        own === null || spaces.order.length === 0
          ? null
          : agentSpaceOfProject(own, machineId, projectId, drawerSpaceId);
      const project = whole?.projects.find((candidate) => candidate.projectId === projectId);
      const worktreeParent = project?.worktreeParentProjectId ?? '';
      return {
        scope: parseAgentChoiceScope(whole?.newSessionAgentScope),
        place: agentChoicePlace(machineId, projectId, worktreeParent, spaceId),
        defaultAgentId: whole?.defaultAgentId ?? '',
        onGithub: isGithubRemote(project?.gitRemoteOriginUrl),
      };
    },
    [machine?.id, inventoriesByMachineId, selectedSpaceId, selectedSpaceIdByMachine, selectedWorkspaceIdByMachine],
  );
  // The Project list's clocks and the Space row's counts: neither shows over the Unified list.
  const everySession = useMemo(
    () => Object.values(spaceInventories).flatMap((inventory) => inventory.summary?.sessions ?? []),
    [spaceInventories],
  );
  const spaceCountsNowMs = useActiveProjectsClock(everySession, activeProjects);
  const spaceCounts = useMemo(() => {
    const counts = spaceSessionCounts(
      listSummary,
      spaceItems.map((item) => item.spaceId),
    );
    if (!activeProjects) return counts;
    // The star's dots count every connected computer's active projects, as its list does.
    const crews = new Set(
      Object.values(spaceInventories).flatMap(({ summary }) => (summary == null ? [] : [...workingCrews(summary)])),
    );
    const askedRefs = ghostexAiRefs(
      everySession.map((session) => ({ isChief: session.isChief, threads: session.coordinatorRemoteThreads })),
    );
    const sessions = Object.values(spaceInventories).flatMap((inventory) => {
      const summary = inventory.summary;
      if (summary == null) return [];
      const collections = collectionIdByProjectId(summary);
      const isAutopilotRow = isAutopilotRowOf(summary);
      return filterSummaryForActiveProjects(summary, { nowMs: spaceCountsNowMs, focusedSessionId: null, askedRefs }, (projectId) =>
        collections.get(projectId),
      ).sessions.filter((session) => !isAutopilotRow(session));
    });
    return {
      ...counts,
      [ACTIVE_SPACE_ID]: countTileStatus(sessions, selectedSummary?.capabilities ?? NO_SUMMARY_CAPABILITIES, crews),
    };
  }, [selectedSummary, listSummary, spaceItems, activeProjects, spaceInventories, spaceCountsNowMs, everySession]);
  /** The star's long-press menu: Remove Active projects, which turns the computer's switch off. */
  const [activeProjectsMenuOpen, setActiveProjectsMenuOpen] = useState(false);
  /**
   * A Space tile's long-press menu (the tiles carry no names, so its header names the Space): Show, Edit and New
   * Space. The desktop's Sleep Inactive is computer-side, so the menu says where that is.
   */
  const [spaceMenu, setSpaceMenu] = useState<SpaceRowItem | null>(null);
  const openSpaceMenu = useCallback((item: SpaceRowItem) => {
    if (item.spaceId === ACTIVE_SPACE_ID) setActiveProjectsMenuOpen(true);
    else setSpaceMenu(item);
  }, []);
  /** The Space form for a Space, or for a new one; null where no computer can take it (spaces/spaceEditorTarget.ts). */
  const spaceEditorFor = (spaceId: string | null) =>
    machine === null
      ? null
      : spaceEditorTarget(
          spaceId,
          machine.id,
          selectedWorkspaceId,
          (id) => inventoriesByMachineId[id]?.summary ?? null,
          machines.map((entry) => entry.id),
        );
  /** The computer whose Spaces the sheet can put in order; another computer's Spaces in the list stay put. */
  const spaceOrderMachineId = spaceItems
    .map((space) => (space.joinedWorkspaceName === undefined ? spaceEditorFor(space.spaceId)?.machineId : undefined))
    .find((id) => id !== undefined);
  const canMoveSpace = (space: SpaceRowItem): boolean =>
    spaceOrderMachineId !== undefined &&
    space.joinedWorkspaceName === undefined &&
    spaceItems.some((item) => item.spaceId === space.spaceId) &&
    spaceEditorFor(space.spaceId)?.machineId === spaceOrderMachineId;
  const orderSpacesAs = (spaceIds: readonly string[]): void => {
    const target = machines.find((entry) => entry.id === spaceOrderMachineId);
    if (target === undefined) return;
    setDraggedSpaceOrder(spaceIds);
    const settled = () => setDraggedSpaceOrder((held) => (held === spaceIds ? null : held));
    void orderSpaces(target, spaceIds)
      .then(() => refreshMachine(target))
      .then(settled, (error: unknown) => {
        settled();
        showToast(error instanceof Error ? error.message : SpaceEditorCopy.noAnswer);
      });
  };
  /** The computer a Space is muted on, as it is edited there; null where none knows muting. */
  const spaceMuteTarget = (() => {
    if (spaceMenu === null || !isOwnSpace(spaceMenu.spaceId)) return null;
    const machineId = spaceEditorFor(spaceMenu.spaceId)?.machineId;
    if (inventoriesByMachineId[machineId ?? '']?.summary?.capabilities.mutes !== true) return null;
    return machines.find((entry) => entry.id === machineId) ?? null;
  })();
  const spaceMenuRow = (key: string, label: string, icon: ReactElement, spaceId: string | null): ContextMenuItem[] => {
    const params = spaceEditorFor(spaceId);
    if (params === null) return [];
    const onPress = () => {
      setSpaceMenu(null);
      navigation.navigate('SpaceEditor', params);
    };
    return [{ kind: 'item', key, label, icon, onPress }];
  };

  const sessionListNowMs = useSessionListClock(everySession, gxAir || !unifiedShown);
  /*
   * The tag filter (Sort & Filter › Show only tagged), pruned to the tags the synced Session Tags list
   * offers, as the desktop prunes it (gx-core sidebar_ui/store.rs `retain_tag_filters`). The Project list's only.
   */
  const storedTagFilters = useTagFilterStore((state) => state.filters);
  useEffect(() => void useTagFilterStore.getState().hydrate(), []);
  useEffect(() => void useShownComputersStore.getState().hydrate(), []);
  // Session Tags off on the computer (`sessions/sessionTagsSwitch.ts`): no tag rows, and a stored filter filters
  // nothing until it is turned back on.
  const sessionTagsOn = sessionTagsOnIn(selectedSummary);
  const offeredTagFilters = useMemo(
    () =>
      sessionTagsOn
        ? enabledVisibleTagFilters(selectedSummary?.sessionTagListItems, selectedSummary?.customSessionTags ?? null)
        : [],
    [sessionTagsOn, selectedSummary?.sessionTagListItems, selectedSummary?.customSessionTags],
  );
  const tagFilters = useMemo(
    () => storedTagFilters.filter((filter) => offeredTagFilters.includes(filter)),
    [storedTagFilters, offeredTagFilters],
  );
  const tagLabel = useCallback(
    (tag: string): string =>
      tag === UNTAGGED_TAG_FILTER
        ? 'No tag'
        : (SESSION_TAG_SECTIONS.flatMap((section) => section.options).find((option) => option.value === tag)?.label ??
          selectedSummary?.customSessionTags.tags[tag]?.name ??
          tag),
    [selectedSummary?.customSessionTags],
  );
  /*
   * The Space row's Autopilot tile (drawerModel.ts `autopilotBlocks`, CDXC:Autopilot 2026-12-05 there): `null` hides it
   * while no computer has an Autopilot row, and the list is the Project list again.
   */
  const autopilotStatus = useMemo(
    () => (machine === null ? null : autopilotEntryStatus({ machines, inventoriesByMachineId }, machine.id)),
    [machine, machines, inventoriesByMachineId],
  );
  const autopilotOn = autopilotShown && autopilotStatus !== null;
  /*
   * CDXC:Autopilot 2026-12-31 DECISION:
   * User, of Autopilot leading the phone's Spaces: "Autopilot is hidden on my PC, so I need to hide it." So the Spaces have it only while the computer's rail keeps its icon in view (not off, not only in ⋯, not behind the arrow), while its list is on screen, and while Show Hidden is on, the last row of the Spaces sheet. That row has its dot meanwhile, as the rail's arrow does. Where the page has no such sheet the top menu opens it.
   */
  const autopilotHidden = selectedSummary?.sidebarAutopilotInView !== true;
  const pageTop = useSettingsStore((state) => state.settings.sessionsPageTop);
  /** The page's top can be the open Space's name, whose sheet lists the Spaces. */
  const titleFits = pageTop === 'title' && spacesOn && headerPlacement.kind !== 'band';
  /** Each computer's picked short name, which its Autopilot row reads (machines/computerShortNames.ts). */
  const pickedShortNames = useMemo(
    () => Object.fromEntries(Object.entries(computerIconFacts).map(([id, facts]) => [id, facts.shortName ?? null])),
    [computerIconFacts],
  );
  /** The main computer, whose Ghostex AI is the list's one row (contract/chief.ts). */
  const mainMachineId = useMachineOfServer(usePrimaryComputer()?.serverId ?? null);
  const buildEntries = useMemo(() => {
    let built: DrawerBlock[] | null = null;
    return (): DrawerBlock[] =>
      (built ??= buildDrawerList({
        // Active projects moves on its own clock too (a project's hours running out).
        nowMs: unifiedShown ? Date.now() : Math.max(sessionListNowMs, spaceCountsNowMs),
        selectedSessionKey,
        machines,
        selectedMachineId: machine === null ? null : machine.id,
        mainMachineId,
        inventoriesByMachineId,
        selectedSpaceId,
        selectedWorkspaceId,
        workspaceIdOf,
        tagFilters,
        tagFilterLabel: tagFilters.map(tagLabel).join(' or '),
        hiddenComputers,
        autopilot: autopilotOn,
        pickedShortNames,
        collapse: {
          expandedProjectsByMachine: collapse.expandedProjectsByMachine,
          expandedCollectionsByMachine: collapse.expandedCollectionsByMachine,
          expandedGroupsByMachine: collapse.expandedGroupsByMachine,
          collapsedSessionKindsByMachine: collapse.collapsedSessionKindsByMachine,
          expandedCoordinatorsByMachine: collapse.expandedCoordinatorsByMachine,
          expandedCoordinatorOlderByMachine: collapse.expandedCoordinatorOlderByMachine,
          expandedParkedSessionKeysByMachine: collapse.expandedParkedSessionKeysByMachine,
          expandedDraftSessionKeysByMachine: collapse.expandedDraftSessionKeysByMachine,
        },
      }));
  }, [
      unifiedShown,
      machines,
      machine,
      inventoriesByMachineId,
      selectedSpaceId,
      selectedWorkspaceId,
      workspaceIdOf,
      hiddenComputers,
      tagFilters,
      tagLabel,
      collapse.expandedProjectsByMachine,
      collapse.expandedCollectionsByMachine,
      collapse.expandedGroupsByMachine,
      collapse.collapsedSessionKindsByMachine,
      collapse.expandedCoordinatorsByMachine,
      collapse.expandedCoordinatorOlderByMachine,
      collapse.expandedParkedSessionKeysByMachine,
      collapse.expandedDraftSessionKeysByMachine,
      sessionListNowMs,
      spaceCountsNowMs,
      selectedSessionKey,
      autopilotOn,
      pickedShortNames,
      mainMachineId,
    ]);
  // Built for the Unified list only when a menu asks where a project or session stands in it.
  const entries = unifiedShown ? NO_ENTRIES : buildEntries();

  /*
   * The session wall: where the window has the fold's divisions (the iPhone Duo's inner display, flat or half
   * folded; the panes' rule in TerminalScreen) the list switches between rows and tiles. Folded, on other iPhones
   * and on Android it is the list, and the stored choice waits. The classic list draws its tiles in `ProjectList`,
   * the Unified list in `useUnifiedList` (`wall`). The tiles' thumbnails are read only while the tiles are shown on
   * this screen in front (`useWallPreviews` adds the app being in the foreground), for the list that draws them.
   */
  const foldDivisions = useFoldDivisions();
  const wallOffered = Platform.OS === 'ios' && (foldDivisions?.length ?? 0) > 0 && !gxAir;
  const sessionListView = useSettingsStore((state) => state.settings.sessionListView);
  const chooseListView = useCallback(
    (view: SessionListView): void => setSetting('sessionListView', view),
    [setSetting],
  );
  const tilesShown = wallOffered && sessionListView === 'tiles';
  const [listWidth, setListWidth] = useState(0);
  const barSpace = useVerticalBarSpace();
  const tileColumns = tilesShown ? wallColumns(listWidth - barSpace.left - barSpace.right) : null;
  const classicWallTargets = useMemo(() => (tilesShown ? wallTargets(entries) : []), [tilesShown, entries]);

  /*
   * Glyph / failed-card retry. The store flips `retrying` synchronously before
   * its first await, so the tab spins for as long as the attempt really takes;
   * the status line says the same thing in words for the same span, then goes
   * back to the truthful connection line the moment the attempt settles.
   */
  const retryMachineWithStatus = useCallback(
    (target: MachineRecord): void => {
      setTransientStatus(StripCopy.retryingStatus(machineDisplayLabel(target)));
      void retryMachine(target.id).finally(() => setTransientStatus(null));
    },
    [retryMachine, setTransientStatus],
  );

  /*
   * Project layout has one tab per visible machine, in saved order, then the "+" tab.
   * The glyph's retry goes through the inventory store by id and never touches
   * the selection, so retrying an unselected machine leaves the drawer in place.
   */
  const machineTabs = useMemo((): MachineTabStripItem[] => {
    const tabs = machines.map((entry): MachineTabItem => {
      const inventory = inventoriesByMachineId[entry.id];
      const connectionState = inventoryConnectionState(inventory);
      const counts = machineSessionCounts(inventory?.summary ?? null);
      const iconFacts = computerIconFacts[entry.id];
      const slow = connectionState === 'connected' && connectionHealth[entry.id]?.slowSince != null;
      const explained = connectionState === 'failed' || connectionState === 'disconnected' || slow;
      return {
        id: entry.id,
        label: machineDisplayLabel(entry),
        connectionState,
        connectionLabel:
          connectionState === 'failed' && inventory?.lastError
            ? inventory.lastError
            : StripCopy.connection[connectionState],
        slow,
        onConnect: explained ? () => setOverlay({ kind: 'connections' }) : undefined,
        counts,
        icon: iconFacts !== undefined ? computerLook(iconFacts) : undefined,
      };
    });
    return [...tabs, MACHINE_TAB_ADD];
  }, [machines, inventoriesByMachineId, computerIconFacts, connectionHealth]);

  /*
   * Each computer's icon (machines/computerIcons.ts): asked once a connected computer's sessions have loaded, asked
   * again after it was away; the connected ones decide whether session rows show it (more than one).
   */
  useEffect(() => void restoreComputerIcons(), []);
  useEffect(() => {
    const isConnected = (machineId: string): boolean => {
      const inventory = inventoriesByMachineId[machineId];
      return inventory?.summary != null && inventory.lastError === null;
    };
    for (const entry of machines) {
      if (isConnected(entry.id)) void readComputerIcon(entry);
      else forgetComputerIcon(entry.id);
    }
    // The computers the list shows: one, with Separate by machine on in the Project list (not Active projects, which
    // lists every computer), so its rows carry no computer icon, as on the desktop (native_sidebar/computer_mark.rs).
    const oneComputer =
      selectedSummary?.separateByMachine === true &&
      selectedSummary.sidebarView !== 'unified' &&
      selectedSpaceId !== ACTIVE_SPACE_ID;
    setConnectedComputers(
      machines
        .filter((entry) => isConnected(entry.id) && (!oneComputer || entry.id === machine?.id))
        .map((entry) => entry.id),
    );
  }, [machines, inventoriesByMachineId, selectedSummary, selectedSpaceId, machine]);

  /** The tab's connection line (the failure reason when failed): the long-press menu subtitle. */
  const machineConnectionLine = useCallback(
    (machineId: string): string | undefined => {
      const tab = machineTabs.find((item): item is MachineTabItem => !('kind' in item) && item.id === machineId);
      return tab?.connectionLabel;
    },
    [machineTabs],
  );

  // -------------------------------------------------------------------------
  // Actions.
  // -------------------------------------------------------------------------

  const actions = useSessionsScreenActions({
    navigation,
    setOverlay,
    setProgress,
    setTransientStatus,
    refreshMachine,
    retryMachine,
  });
  const {
    attach,
    attachCreated,
    runSessionCommand,
    workChipActions,
    runBulkSessionActions,
    runCreationFlow,
    openNewChat,
    reconnectMachine,
    runQuickAction,
    closeProject,
    sessionsForProject,
  } = actions;

  // -------------------------------------------------------------------------
  // Menus.
  // -------------------------------------------------------------------------

  const openSessionTerminal = useCallback(
    (target: MachineRecord, session: GhostexSession): Promise<void> => attach(target, session, { terminal: true }),
    [attach],
  );
  // The Unified list's Snooze and Unsnooze (./sessions-screen/use-unified-list.tsx).
  const snoozeSession = useMemo(
    () => makeSnoozeSession({ runBulkSessionActions, refreshMachine, setTransientStatus }),
    [runBulkSessionActions, refreshMachine, setTransientStatus],
  );
  const [showAllProjects, setShowAllProjects] = useState(false);
  const hideProjects = hidesProjectsWithoutSessions(
    machine === null ? null : (inventoriesByMachineId[machine.id]?.summary ?? null),
  );
  const visibleEntries = useMemo(
    () => hideProjectsWithoutSessions(entries, hideProjects, showAllProjects),
    [entries, hideProjects, showAllProjects],
  );
  const openAddProject = (machineId: string): void =>
    machines.length > 1
      ? setOverlay({ kind: 'machinePicker', purpose: 'addProject' })
      : navigation.navigate('AddProjectSource', { machineId });
  const unified = useUnifiedList({
    machines,
    selectedMachine: machine,
    inventoriesByMachineId,
    selectedWorkspaceIdByMachine,
    selectedSessionKey,
    sidebarBackground: sidebarAppearance.background,
    focused: isFocused,
    setOverlay,
    openChiefMenu: (target, session, more) =>
      void openChiefMenu(
        target,
        { machineId: target.id, machineLabel: machineDisplayLabel(target), session },
        more,
      ),
    attach: (target, session) => attach(target, session),
    runBulkSessionActions,
    snoozeSession,
    closeProject,
    openAddProject,
    openNewSession: () => openNewSessionSheet(),
    notify: (notice) => setTransientStatus(notice.message, { title: notice.title }),
    workChipActions,
    wall: tileColumns === null ? null : { columns: tileColumns, appearance: sidebarAppearance },
  });
  useOpenProjectDraftsOnArrival(inventoriesByMachineId, !unified.on);
  useShowOpenedComputer(inventoriesByMachineId);
  const pullRefresh = useCallback((): void => {
    if (machine === null) return;
    setPullRefreshing(true);
    const done = (): void => setPullRefreshing(false);
    // A pull is the person asking: computers waiting after unanswered dials are dialled now (dialBackoff.ts).
    const everyComputer = unified.on || gxAir;
    for (const entry of everyComputer ? machines : [machine]) clearDialBackoff(entry.id, 'pull to refresh');
    // Fresh on every computer: `refreshAll` would join a poll already under way and settle on
    // what it read before the pull.
    const refreshed = everyComputer
      ? Promise.all(machines.map((entry) => refreshMachineFresh(entry)))
      : refreshMachineFresh(machine);
    void refreshed.then(done, done);
  }, [machine, machines, unified.on, gxAir, refreshMachineFresh]);
  const notices = machines.flatMap((entry) => {
    const tab = machineTabs.find((item): item is MachineTabItem => !('kind' in item) && item.id === entry.id);
    const notice = machineNotice(
      machineShortName(entry),
      inventoriesByMachineId[entry.id],
      tab?.connectionState ?? 'disconnected',
      tab?.slow === true,
    );
    return notice === null ? [] : [{ machineId: entry.id, notice }];
  });
  // The line speaks for every computer, merged list or computer tabs, and is the only thing about computers above the
  // tabs (CDXC:RemoteMachines 2026-12-06 in sessions-screen/MachineNotice.tsx); one that can't be reached only dims its
  // chats.
  const shownNotices = useShownNotices(notices);
  const phoneOffline = useAwayComputersStore((state) => state.phoneOffline);
  const statusLine = drawerStatusLine(machine === null ? null : machineDisplayLabel(machine));
  const tabsShown =
    !gxAir && machineTabsVisible(unified.on, machines.length, selectedSummary?.separateByMachine === true);
  const noticeShown = shownNotices.length > 0 || phoneOffline;
  const sortedConnectionEntries = useConnectionEntries(machines, tailscaleConnected, true);
  useWallPreviews(tilesShown && isFocused, unified.on ? unified.wallTargets : classicWallTargets);

  /*
   * The sessions that wait for the user, for the Inbox line above the bottom bar (`triage/InboxLine.tsx`), from the list's
   * own scope: the shown workspace and Space as the Project list's tag filter leaves them (the Autopilot list has no tag
   * filter), of every computer while it is one list and of the selected one with a tab each, or every computer of the
   * Unified list as its filter and search leave them (`triage/model.ts`).
   */
  const triageWaits = useMemo((): TriageWait<MachineRecord>[] | null => {
    if (machine === null || selectedSummary === null) return null;
    if (unified.on) {
      return unifiedTriageWaits(
        unified.view,
        machines,
        (machineId) => inventoriesByMachineId[machineId]?.summary ?? null,
      );
    }
    const shownTagFilters = autopilotOn ? undefined : tagFilters;
    const everyComputers = everyComputerSessions(
      {
        machines,
        inventoriesByMachineId,
        selectedWorkspaceId,
        workspaceIdOf,
        selectedSpaceId,
        selectedSessionKey,
        nowMs: Math.max(sessionListNowMs, spaceCountsNowMs),
        tagFilters: shownTagFilters,
        hiddenComputers: autopilotOn ? undefined : hiddenComputers,
      },
      machine,
    );
    if (everyComputers !== null) return mergedTriageWaits(everyComputers, machines);
    const scoped = withTagFilter(filterSummaryForSpace(selectedSummary, selectedSpaceId), shownTagFilters);
    return triageSessions(scoped).map((session) => ({ machine, session, capabilities: scoped.capabilities }));
  }, [
    machine,
    selectedSummary,
    selectedSpaceId,
    selectedWorkspaceId,
    workspaceIdOf,
    selectedSessionKey,
    sessionListNowMs,
    spaceCountsNowMs,
    autopilotOn,
    tagFilters,
    hiddenComputers,
    unified.on,
    unified.view,
    machines,
    inventoriesByMachineId,
  ]);

  /** Gx Air's list; null in Gx Max, and until a computer has answered, whose cards the list below shows. */
  const airList = useMemo(() => {
    if (!gxAir || machine === null) return null;
    const sources = [machine, ...machines.filter((entry) => entry.id !== machine.id)].flatMap((entry): AirSource[] => {
      const inventory = inventoriesByMachineId[entry.id];
      return inventory?.summary == null
        ? []
        : [
            {
              machineId: entry.id,
              machineName: machineDisplayLabel(entry),
              connected: inventory.lastError === null,
              summary: inventory.summary,
            },
          ];
    });
    if (sources.length === 0) return null;
    const list = buildAirList(sources, {
      nowMs: sessionListNowMs,
      selectedSessionKey,
      archiveAfterDays: airArchiveAfterDays(sources[0]?.summary.gxAirArchiveAfter),
    });
    const withBots = sources.filter(({ summary }) => gbotsOnIn(summary));
    return {
      list,
      groups: airGroups(sources, list),
      bots:
        withBots.length === 0
          ? null
          : airBots(
              withBots,
              (machineId) => ({
                expandedProjectKeys: new Set(collapse.expandedProjectsByMachine[machineId] ?? []),
                collapsedSessionKindKeys: new Set(),
              }),
              selectedSessionKey,
              sessionListNowMs,
            ),
    };
  }, [
    gxAir,
    machine,
    machines,
    inventoriesByMachineId,
    sessionListNowMs,
    selectedSessionKey,
    collapse.expandedProjectsByMachine,
  ]);

  const airGroupKeys = useMemo(
    () => [...(airList?.bots == null ? [] : [GBOTS_GROUP]), ...(airList?.groups ?? []).map((group) => group.key)],
    [airList],
  );

  const showNotice = useCallback((next: Omit<Notice, 'id'>): void => {
    noticeCounter.current += 1;
    setNotice({ ...next, id: noticeCounter.current });
  }, []);

  const menus = useSessionsScreenMenus({
    snoozeSession,
    entriesOf: buildEntries,
    collapse,
    lastActionByProject,
    navigation,
    openSessionTerminal,
    agentChoices,
    agentChoiceContext,
    setProgress,
    openAddProject: unified.on ? null : openAddProject,
    openSearch: () => setSessionSearch({ kind: 'all' }),
    reconnectMachine,
    refreshAll,
    refreshMachine,
    attachCreated,
    runBulkSessionActions,
    runCreationFlow,
    openNewChat,
    runQuickAction,
    runSessionCommand,
    sessionsForProject,
    closeProject,
    setOverlay,
    closeSessionMenuThen,
    setTransientStatus,
    workChipActions,
    gbotsSpace: {
      available: gbotsAvailable,
      shown: gbotsShown,
      show: setGbotsView,
      add: (machineId) => gbots.newGbot(machineId),
    },
    openAutopilot:
      autopilotHidden && autopilotStatus !== null && !autopilotOn && !titleFits && !unifiedShown && !gxAir && !gbotsShown
        ? () => showAutopilot(true)
        : null,
    airGroupKeys,
  });
  const { resolvePrimaryAgent, launchAgent, startCoordinator, createProjectTerminal, openNewSessionMenu, forgetAgentMenuWork } = menus;
  // Wait for PairingLevelSheet to settle and close before asking for notifications, so they never stack.
  useEffect(() => {
    setAskAfterPairingCanPresent(isFocused && overlay.kind === 'none' && !levelSheetBlocking);
  }, [isFocused, levelSheetBlocking, overlay.kind]);
  useEffect(() => () => setAskAfterPairingCanPresent(false), []);
  // A newly paired computer: on to its newest chat, or an empty chat on it (./sessions-screen/use-pairing-landing.ts).
  usePairingLanding({
    focused: isFocused,
    paused: levelSheetBlocking || alertOpen,
    inventoriesByMachineId,
    openSession: (target, session) => void attach(target, session),
    openNewChat: menus.openPairingChat,
  });
  // The new-chat fallback's default agent and installed CLIs, per connected computer (src/agents/agentDefaults.ts).
  useAgentDefaultsRefresh(inventoriesByMachineId);
  // A pick in an agent menu that never reported its dismissal (iOS) must not run when this one closes.
  const agentMenuOpen = overlay.kind === 'agentMenu';
  useEffect(() => {
    if (agentMenuOpen) forgetAgentMenuWork();
  }, [agentMenuOpen, forgetAgentMenuWork]);

  /** Sidebar extensions: their modes, their sections in the list and what their items do (src/extensions/). */
  const extensionPanels = useExtensionPanels({
    machine,
    machineById,
    inventoriesByMachineId,
    attach: (target, session) => attach(target, session),
    launchAgent,
    resolvePrimaryAgent,
    runCreationFlow: (target, command, message, beforeOpen) =>
      runCreationFlow(target, command, message, undefined, beforeOpen === undefined ? undefined : { beforeOpen }),
    openSessionMenu: (target, item) => {
      if (item.session.isCoordinator || item.session.isChief) {
        prefetchCoordinatorDetails(target, {
          projectId: item.session.projectId,
          sessionId: item.session.sessionId,
          globalRef: item.session.globalRef,
        });
      }
      setOverlay({ kind: 'sessionMenu', ctx: { machine: target, item }, menuPath: [] });
    },
    openProjectMenu: (target, header) =>
      setOverlay({ kind: 'projectMenu', ctx: { machine: target, header }, menuPath: [] }),
    notify: (title, message) => setTransientStatus(message, { title }),
    refreshMachineFresh,
  });

  /**
   * The header's New session (./sessions-screen/new-session-button.tsx): the agent menu on the
   * project a new session aims at, or, with no project to list, Add computer, Add project, or why
   * the list is empty.
   */
  const openNewSessionSheet = (menu = false): void => {
    const currentMachineId = machine?.id ?? '';
    const opened = openNewSessionMenu({
      currentMachineId,
      selectedSessionKey,
      unifiedOn: unified.on,
      hidden: unified.on || computerRows.length === 0 ? NOTHING_HIDDEN : hiddenComputers,
      menu,
    });
    if (opened) return;
    const empty = newSessionEmptyList(newSessionComputersNow());
    if (empty.kind === 'addComputer') navigation.navigate('ConnectChoose');
    else if (empty.kind === 'addProject') openAddProject(currentMachineId);
    else setTransientStatus(empty.notice.message, { title: empty.notice.title });
  };

  // -------------------------------------------------------------------------
  // Rendering.
  // -------------------------------------------------------------------------

  /** A long press or a button on a list row: haptics, then the overlay, for a machine that is still saved. */
  const withMachine = useCallback(
    (machineId: string, open: (target: MachineRecord) => void, haptic = false): void => {
      const target = machineById(machineId);
      if (target === null) return;
      if (haptic) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      open(target);
    },
    [machineById],
  );

  /** Ghostex AI's one row where the project list draws none (contract/chief.ts), and Gx Air's. */
  const chiefRowModel = useMemo(
    () =>
      machine === null
        ? null
        : chiefRowOf(
            machines.map((entry) => ({
              id: entry.id,
              label: machineDisplayLabel(entry),
              summary: inventoriesByMachineId[entry.id]?.summary ?? null,
              connected: inventoriesByMachineId[entry.id]?.lastError === null,
            })),
            machine.id,
            mainMachineId,
          ),
    [machine, machines, inventoriesByMachineId, mainMachineId],
  );
  /** The menu Chief's row opens: its first-open agent picker, or New Chat, Earlier Chats and Change Agent. */
  const [chiefMenu, setChiefMenu] = useState<{ title: string; items: ContextMenuItem[] } | null>(null);
  /** Earlier Ask Ghostex AI chats sheet (desktop commit f76c9a478 `show_native_sidebar_chief_earlier`). */
  const [chiefEarlierSheet, setChiefEarlierSheet] = useState<{
    target: MachineRecord;
    machineLabel: string;
    initialChats: ChiefEarlierChat[] | null;
  } | null>(null);

  /** Runs `ghostex chief open|new-chat|set-agent` on `target` and opens the chat it answers with. */
  const runChief = useCallback(
    async (target: MachineRecord, command: string): Promise<void> => {
      setChiefMenu(null);
      setProgress(`Starting ${CHIEF_NAME}…`);
      try {
        const result = await runGhostexCli(target, command, { timeoutMs: CHIEF_SET_AGENT_TIMEOUT_MS });
        setProgress(null);
        const chief = (result.json as { chief?: { sessionId?: unknown } } | null)?.chief;
        if (typeof chief?.sessionId === 'string') await attachCreated(target, chief.sessionId);
        void refreshMachine(target);
      } catch (error) {
        setProgress(null);
        if (reportMissingAgentError(target.id, error)) return;
        setTransientStatus(error instanceof Error ? error.message : String(error));
      }
    },
    [attachCreated, refreshMachine, setTransientStatus],
  );

  /**
   * New Chat and Change Agent ask first while the computer's "Ask before New Chat" is on (CDXC:Chief 2026-11-08 in
   * server/src/chief/session.rs, Q1910); the dialog's Don't ask again turns it off on that computer.
   */
  const [chiefConfirm, setChiefConfirm] = useState<{
    target: MachineRecord;
    command: string;
    changeAgent: boolean;
    dontAskAgain: boolean;
    /** The agent works: the question is whether to stop it. */
    working?: boolean;
  } | null>(null);
  const runChiefAsking = useCallback(
    (target: MachineRecord, command: string, changeAgent: boolean): void => {
      setChiefMenu(null);
      if (inventoriesByMachineId[target.id]?.summary?.chiefConfirmNewChat === false) {
        void runChief(target, command);
        return;
      }
      setChiefConfirm({ target, command, changeAgent, dontAskAgain: false });
    },
    [inventoriesByMachineId, runChief],
  );
  /** Change Agent on a computer that keeps the chat: asks only when the computer says to. */
  const changeChiefAgent = useCallback(
    async (target: MachineRecord, agentId: string): Promise<void> => {
      setChiefMenu(null);
      setProgress('Changing the agent…');
      try {
        const result = await runGhostexCli(target, chiefSetAgentCommand(agentId, undefined, {}), {
          timeoutMs: CHIEF_SET_AGENT_TIMEOUT_MS,
        });
        setProgress(null);
        const asks = chiefSetAgentAsks(result.json);
        if (asks !== null) {
          setChiefConfirm({
            target,
            command: chiefSetAgentCommand(
              agentId,
              undefined,
              asks === 'working' ? { stopWorking: true } : { stopWorking: true, newChat: true },
            ),
            changeAgent: true,
            dontAskAgain: false,
            working: asks === 'working',
          });
          return;
        }
        const chief = (result.json as { chief?: { sessionId?: unknown } } | null)?.chief;
        if (typeof chief?.sessionId === 'string') await attachCreated(target, chief.sessionId);
        void refreshMachine(target);
      } catch (error) {
        setProgress(null);
        if (reportMissingAgentError(target.id, error)) return;
        setTransientStatus(error instanceof Error ? error.message : String(error));
      }
    },
    [attachCreated, refreshMachine, setTransientStatus],
  );
  const answerChiefConfirm = useCallback(
    (start: boolean): void => {
      const pending = chiefConfirm;
      setChiefConfirm(null);
      if (pending === null || !start) return;
      if (pending.dontAskAgain) {
        void runGhostexCli(pending.target, chiefStopAskingCommand())
          .then(() => refreshMachine(pending.target))
          .catch(() => {});
      }
      void runChief(pending.target, pending.command);
    },
    [chiefConfirm, refreshMachine, runChief],
  );

  /** The agents Chief can run on, as menu rows that run `command(agentId)`. */
  const chiefAgentItems = useCallback(
    async (
      target: MachineRecord,
      command: (agentId: string) => string,
      current: string,
    ): Promise<ContextMenuItem[]> => {
      const status = await runGhostexCli(target, chiefStatusCommand());
      return parseChiefAgents(status.json).map((agent): ContextMenuItem => ({
        kind: 'item',
        key: `chief-agent-${agent.agentId}`,
        label: agent.name,
        selected: agent.agentId === current,
        onPress: () => void runChief(target, command(agent.agentId)),
      }));
    },
    [runChief],
  );

  /**
   * First open. CDXC:Chief 2026-11-21 DECISION: Chief of Staff starts on the computer's default agent with no
   * question (server/src/chief/model.rs); a computer whose Ghostex predates that still asks which agent (Q1740).
   */
  const openChiefPicker = useCallback(
    async (target: MachineRecord): Promise<void> => {
      try {
        const defaultAgent = parseChiefDefaultAgent((await runGhostexCli(target, chiefStatusCommand())).json);
        if (defaultAgent !== null) {
          void runChief(target, chiefOpenCommand(defaultAgent));
          return;
        }
        const items = await chiefAgentItems(target, chiefOpenCommand, '');
        if (items.length === 0) {
          setTransientStatus(
            `No agent can run ${CHIEF_NAME} yet. Set up Claude, Codex or another coordinator agent first.`,
          );
          return;
        }
        setChiefMenu({ title: `Which agent runs ${CHIEF_NAME}?`, items: [...MAIN_HUB_NOTES, ...items] });
      } catch (error) {
        setTransientStatus(error instanceof Error ? error.message : String(error));
      }
    },
    [chiefAgentItems, runChief, setTransientStatus],
  );

  /** `openChiefMenu`, for its own Try again row. */
  const openChiefMenuAgain = useRef<
    ((target: MachineRecord, row: ChiefRowModel, more?: () => void) => Promise<void>) | null
  >(null);
  /** Chief of Staff's long press: New Chat, Earlier Chats, Change Agent's agents, then (`more`) session options. */
  const openChiefMenu = useCallback(
    async (target: MachineRecord, row: ChiefRowModel, more?: () => void): Promise<void> => {
      let agents: ContextMenuItem[] = [];
      let earlierChats: ChiefEarlierChat[] | null = null;
      try {
        const status = await runGhostexCli(target, chiefStatusCommand());
        earlierChats = parseChiefEarlierChats(status.json);
        if (row.session !== null) {
          const current = row.session.agent;
          const inPlace = chiefChangesAgentInPlace(status.json);
          agents = parseChiefAgents(status.json).map(
            (agent): ContextMenuItem => ({
              kind: 'item',
              key: `chief-agent-${agent.agentId}`,
              label: agent.name,
              selected: agent.agentId === current,
              onPress: () =>
                inPlace
                  ? void changeChiefAgent(target, agent.agentId)
                  : runChiefAsking(target, chiefSetAgentCommand(agent.agentId), true),
            }),
          );
        }
      } catch {
        // New Chat and Earlier Chats still open (Earlier Chats retries on open when initialChats is null).
        if (row.session !== null) {
          agents = [
            {
              kind: 'item',
              key: 'chief-agents-retry',
              label: "The agents didn't load. Try again",
              onPress: () => {
                setChiefMenu(null);
                void openChiefMenuAgain.current?.(target, row, more);
              },
            },
          ];
        }
      }
      const heading: ContextMenuItem = { kind: 'heading', key: 'chief-agent-heading', label: 'Change Agent' };
      const historyIcon = sessionMenuIcon('history', { size: 14, color: sidebarAppearance.foreground });
      const openEarlierChats = (): void => {
        setChiefMenu(null);
        setChiefEarlierSheet({ target, machineLabel: row.machineLabel, initialChats: earlierChats });
      };
      const earlierItem: ContextMenuItem =
        historyIcon !== undefined
          ? {
              kind: 'item',
              key: 'chief-earlier-chats',
              label: 'Earlier Chats…',
              icon: historyIcon,
              submenu: true,
              onPress: openEarlierChats,
            }
          : {
              kind: 'item',
              key: 'chief-earlier-chats',
              label: 'Earlier Chats…',
              submenu: true,
              onPress: openEarlierChats,
            };
      setChiefMenu({
        title: row.machineId === machine?.id ? CHIEF_LABEL : `${CHIEF_LABEL} · ${row.machineLabel}`,
        items: [
          ...(row.session !== null
            ? [
                {
                  kind: 'item',
                  key: 'chief-new-chat',
                  label: 'New Chat',
                  onPress: () => runChiefAsking(target, chiefNewChatCommand(), false),
                } as ContextMenuItem,
              ]
            : []),
          earlierItem,
          ...(agents.length > 0 ? [heading, ...agents] : []),
          ...(more !== undefined
            ? [
                { kind: 'separator', key: 'chief-more-separator' } as ContextMenuItem,
                {
                  kind: 'item',
                  key: 'chief-more',
                  label: 'Session options…',
                  onPress: () => {
                    setChiefMenu(null);
                    more();
                  },
                } as ContextMenuItem,
              ]
            : []),
        ],
      });
    },
    [changeChiefAgent, machine?.id, runChiefAsking, sidebarAppearance.foreground],
  );

  openChiefMenuAgain.current = openChiefMenu;

  /** Opens a past Ghostex AI chat from the Earlier Chats sheet; a closed one comes back as a new session. */
  const openChiefEarlierChat = useCallback(
    (target: MachineRecord, { chat }: ChiefEarlierRow): void => {
      setChiefEarlierSheet(null);
      // The one list of every computer holds that computer already; with one computer shown, the list goes to it.
      const apart = machine !== null && inventoriesByMachineId[machine.id]?.summary?.separateByMachine === true;
      if (apart && machine.id !== target.id) selectMachine(target.id);
      if (chat.closed) {
        setProgress('Opening the chat…');
        void restoreClosedSession(target, chat)
          .then(async ({ sessionId }) => {
            // The list has to hold the new session before its workspace can be found.
            await refreshMachine(target);
            revealSessionWorkspace(target.id, sessionId);
            return attachCreated(target, sessionId);
          })
          .catch((error: unknown) => setTransientStatus(error instanceof Error ? error.message : String(error)))
          .finally(() => setProgress(null));
        return;
      }
      const existing = inventoriesByMachineId[target.id]?.summary?.sessions.find(
        (session) => session.sessionId === chat.sessionId,
      );
      revealSessionWorkspace(target.id, chat.sessionId);
      if (existing !== undefined) {
        void attach(target, existing);
        return;
      }
      void attachCreated(target, chat.sessionId).catch((error: unknown) => {
        setTransientStatus(error instanceof Error ? error.message : String(error));
      });
    },
    [
      attach,
      attachCreated,
      inventoriesByMachineId,
      machine,
      refreshMachine,
      revealSessionWorkspace,
      selectMachine,
      setTransientStatus,
    ],
  );

  /** Opens Main Hub's closed sessions (History) in the phone's session search sheet. */
  const openMainHubHistory = useCallback(
    (target: MachineRecord): void => {
      setChiefEarlierSheet(null);
      const homeProjectId = homeProjectIdIn(inventoriesByMachineId[target.id]?.summary);
      if (homeProjectId === null) return;
      setSessionSearch({
        kind: 'projectHistory',
        scope: { machineId: target.id, projectId: homeProjectId, title: HOME_LABEL },
      });
    },
    [inventoriesByMachineId],
  );

  /** The GBots list's actions: opening a bot, its menus, the confirms, GBot Settings and New GBot (use-gbots.tsx). */
  const showVoice = useCallback(() => navigation.navigate('Voice'), [navigation]);
  /** The GBots list's main computer: its pill beside the title and its card above the list (GbotsMainCard.tsx). */
  const gbotsMain = useGbotsMain(machine, gbotsShown, (title, message) =>
    setTransientStatus(message, { title, error: true }),
  );
  const gbots = useGbots({
    machineById,
    attachCreated,
    openSession: attach,
    refreshMachine,
    setProgress,
    setTransientStatus,
    showVoice,
  });
  /** What a row of the search opens when it is no chat. */
  const { openTarget: openSearchTarget, onSearchDismissed } = useSearchTargets({
    navigation,
    machineById,
    shownMachineId: machine?.id ?? null,
    selectMachine,
    selectWorkspace,
    selectSpace,
    setOverlay,
    restoreRecentProject: actions.restoreRecentProject,
    openBot: gbots.openFoundBot,
    showNotice,
    clearLastingNotice: () => setNotice((current) => (current?.lasting === true ? null : current)),
    closeSearch: () => setSessionSearch(null),
  });
  const gbotsModel = useMemo(
    () =>
      machine === null || gbotsSummary === null || !gbotsShown
        ? null
        : gbotsSpace({
            machineId: machine.id,
            summary: gbotsSummary,
            fold: {
              expandedProjectKeys: new Set(collapse.expandedProjectsByMachine[machine.id] ?? []),
              collapsedSessionKindKeys: new Set(collapse.collapsedSessionKindsByMachine[machine.id] ?? []),
            },
            activeSessionId: selectedSessionKey?.startsWith(`${machine.id}:`)
              ? selectedSessionKey.slice(machine.id.length + 1)
              : null,
          }),
    [
      machine,
      gbotsSummary,
      gbotsShown,
      collapse.expandedProjectsByMachine,
      collapse.collapsedSessionKindsByMachine,
      selectedSessionKey,
    ],
  );

  /** The session a voice call on the phone is about, as an attachSessionKey (the row's green headset). */
  const voiceCallSessionKey = useVoiceStore((state) =>
    voiceActive(state.phase) && state.machineId !== null && (state.focus ?? state.requestedFocus) !== null
      ? attachSessionKey(state.machineId, (state.focus ?? state.requestedFocus)!.sessionId)
      : null,
  );

  const blockActions: ProjectListActions = {
    toggleProject: (machineId, header) => collapse.toggleProject(machineId, header.projectKey),
    toggleCollection: (machineId, header) => collapse.toggleCollection(machineId, header.collectionId),
    toggleGroup: (machineId, item) => collapse.toggleGroup(machineId, item.groupCollapseKey),
    toggleSessionKind: (machineId, item) => collapse.toggleSessionKind(machineId, item.kindCollapseKey),
    toggleCoordinator: (machineId, item) => collapse.toggleCoordinator(machineId, sessionItemCoordinatorKey(item)),
    toggleCoordinatorOlder: (machineId, coordinatorKey) => collapse.toggleCoordinatorOlder(machineId, coordinatorKey),
    openSession: (machineId, item) => withMachine(machineId, (target) => void attach(target, item.session)),
    sessionMenu: (machineId, item) =>
      withMachine(
        machineId,
        (target) => {
          if (item.session.isCoordinator || item.session.isChief) {
            prefetchCoordinatorDetails(target, {
              projectId: item.session.projectId,
              sessionId: item.session.sessionId,
              globalRef: item.session.globalRef,
            });
          }
          const sessionOptions = () =>
            setOverlay({ kind: 'sessionMenu', ctx: { machine: target, item }, menuPath: [] });
          // Chief of Staff's row starts with its own New Chat and Change Agent (CDXC:Chief 2026-11-08 in contract/chief.ts).
          if (item.session.isChief) {
            const label = machines.find((entry) => entry.id === machineId);
            void openChiefMenu(
              target,
              {
                machineId,
                machineLabel: label === undefined ? machineId : machineDisplayLabel(label),
                session: item.session,
              },
              sessionOptions,
            );
            return;
          }
          sessionOptions();
        },
        true,
      ),
    openGbot: (machineId, header) => gbots.openBotOf(machineId, header.projectId),
    newGbotChat: (machineId, header) => gbots.newChatWith(machineId, header.projectId),
    projectMenu: (machineId, header) =>
      header.gbot !== undefined
        ? gbots.openMenuOf(machineId, header.projectId, selectedSpaceId === ACTIVE_SPACE_ID)
        : withMachine(machineId, (target) =>
            setOverlay({ kind: 'projectMenu', ctx: { machine: target, header }, menuPath: [] }),
          ),
    projectComputers: (machineId, header) =>
      withMachine(machineId, (target) => setOverlay({ kind: 'projectComputers', ctx: { machine: target, header } })),
    collectionMenu: (machineId, header) =>
      withMachine(machineId, (target) =>
        setOverlay({ kind: 'collectionMenu', ctx: { machine: target, header }, view: 'root' }),
      ),
    groupMenu: (machineId, item) =>
      withMachine(machineId, (target) => setOverlay({ kind: 'groupMenu', ctx: { machine: target, item } })),
    parkedMenu: (machineId, item) =>
      withMachine(machineId, (target) => setOverlay({ kind: 'parkedMenu', ctx: { machine: target, item } }), true),
    launchPrimary: (machineId, header, agent) =>
      withMachine(machineId, (target) => launchAgent(target, header, agent, true)),
    createProjectTerminal: (machineId, header) =>
      withMachine(machineId, (target) => createProjectTerminal({ machine: target, header })),
    createGroupTerminal: (machineId, item) =>
      withMachine(machineId, (target) => {
        if (item.projectId.length === 0) return;
        void runCreationFlow(
          target,
          createSessionInGroupCommand(item.projectId, item.groupId),
          ProgressCopy.creatingTerminal(item.title),
        );
      }),
    folderMenu: (machineId, header, folder) =>
      withMachine(
        machineId,
        (target) => setOverlay({ kind: 'projectFolderMenu', ctx: { machine: target, header }, folder }),
        true,
      ),
    folderMark: (machineId, header) =>
      withMachine(machineId, (target) =>
        setOverlay({ kind: 'folderProblem', ctx: { machine: target, header }, busy: false }),
      ),
    agentMenu: (machineId, header) =>
      withMachine(machineId, (target) => setOverlay({ kind: 'agentMenu', ctx: { machine: target, header } })),
    openHomeChief: (machineId) => withMachine(machineId, (target) => void openChiefPicker(target)),
    openHomeChiefMenu: (machineId) =>
      withMachine(
        machineId,
        (target) => {
          const label = machines.find((entry) => entry.id === machineId);
          void openChiefMenu(target, {
            machineId,
            machineLabel: label === undefined ? machineId : machineDisplayLabel(label),
            session: null,
          });
        },
        true,
      ),
    stateCard: (machineId, item) => {
      // The card's main button: the tag filter's empty card clears the filter, an empty list starts a session,
      // no computer adds one, and a connection that needs attention opens the computer's recovery menu.
      if (item.hiddenComputers === true) showEveryComputer();
      else if (tagFilters.length > 0 && item.variant === 'empty') useTagFilterStore.getState().clear();
      else if (item.variant === 'empty') openNewSessionSheet();
      else if (item.variant === 'noMachines') navigation.navigate('ConnectChoose');
      else setOverlay({ kind: 'recovery', machine: machineById(machineId) });
    },
    stateCardRetry: (machineId) => {
      const target = machineById(machineId);
      if (target !== null) void refreshMachine(target);
    },
    workChipActions: (machineId, item) => workChipActions(machineById(machineId), item.session),
  };

  const airActions: AirListActions = {
    openInbox: () => navigation.navigate('Inbox'),
    openGxAi: () => {
      const ai = chiefRowModel;
      if (ai === null) return;
      const { session } = ai;
      withMachine(
        ai.machineId,
        (target) => void (session === null ? openChiefPicker(target) : attach(target, session)),
      );
    },
    gxAiMenu: () => {
      const ai = chiefRowModel;
      if (ai !== null) withMachine(ai.machineId, (target) => void openChiefMenu(target, ai), true);
    },
    openProject: (project) => {
      const chat = airOpens(project);
      if (chat !== null) {
        airActions.openChat(chat);
        return;
      }
      // A coordinator already begun here and not sent yet opens again, instead of another one each time.
      const begun = inventoriesByMachineId[project.machineId]?.summary?.sessions.find(
        (session) =>
          session.projectId === project.header.projectId &&
          session.isDraft === true &&
          isCoordinatorDraft(attachSessionKey(project.machineId, session.sessionId)),
      );
      if (begun === undefined) airActions.addCoordinator(project);
      else withMachine(project.machineId, (target) => void attach(target, begun));
    },
    projectMenu: (project) => blockActions.projectMenu(project.machineId, project.header),
    openChat: (chat) => blockActions.openSession(chat.item.machineId, chat.item),
    chatMenu: (chat, anchor) => blockActions.sessionMenu(chat.item.machineId, chat.item, anchor),
    addCoordinator: (project) =>
      withMachine(project.machineId, (target) =>
        startCoordinator({ machine: target, header: project.header }),
      ),
    openBot: ({ machineId, row }) => gbots.openBot(machineId, row),
    botMenu: ({ machineId, row }, anchor) => gbots.openBotMenu(machineId, row, anchor),
    foldBot: ({ machineId, row }) => collapse.toggleProject(machineId, row.projectKey),
    botsMenu: () => {
      // The selected computer, or with its GBots off one that shows its own here.
      const on = [machine, ...machines].find(
        (entry) => entry !== null && gbotsOnIn(inventoriesByMachineId[entry.id]?.summary),
      );
      if (on != null) gbots.openHeadingMenu(on.id);
    },
  };
  const airAiSummary = chiefRowModel === null ? null : (inventoriesByMachineId[chiefRowModel.machineId]?.summary ?? null);
  const airAi: AirAi = {
    session: chiefRowModel?.session ?? null,
    capabilities: airAiSummary?.capabilities ?? null,
    earlier:
      chiefRowModel === null || airAiSummary === null
        ? []
        : earlierAiChats({ machineId: chiefRowModel.machineId, summary: airAiSummary }),
  };

  const listRefreshControl = (
    <RefreshControl
      colors={[GhostexPalette.ACCENT]}
      tintColor={sidebarAppearance.mutedGlyph}
      progressBackgroundColor={sidebarAppearance.background}
      refreshing={pullRefreshing}
      onRefresh={pullRefresh}
    />
  );
  // Dark draws the hint in its light grey at 72%; light takes the text ink, since the muted ink at 72% fades into the page.
  // A computer short of disk or memory gets its notice at the bottom of the list, above the hint
  // (CDXC:Resources 2026-12-16 in src/machines/computerLoad.ts).
  const longPressHint = useLongPressHint(isFocused);
  const listFooter = (
    <>
      <ComputerLoadNotices active={isFocused} />
      {longPressHint ? (
        <Text style={[styles.longPressHint, listInk.light ? { color: listInk.text } : null]} numberOfLines={1}>
          Long-press any item for more options.
        </Text>
      ) : null}
    </>
  );
  // The Inbox line above the bar: the last row scrolls clear of it, and the toasts stand above it.
  const [inboxLineHeight, setInboxLineHeight] = useState(0);
  // Over the classic and the Unified list alike, not over the GBots list or an extension's own mode; a waiting session
  // opens through the row's own `attach`.
  const inboxLine =
    triageWaits !== null && !gbotsShown && !gxAir && !extensionPanels.active ? (
      <InboxLine
        waiting={triageWaits}
        appearance={sidebarAppearance}
        divisions={foldDivisions}
        onCatchUp={() => {
          if (!startInboxRun()) return;
          changeInboxRun((run) => {
            if (run.phase === 'start') run.begin(null);
          });
          navigation.navigate('InboxCatchUp');
        }}
        onInbox={() => navigation.navigate('Inbox')}
        onFinished={() => {
          if (startInboxRun('finished')) navigation.navigate('InboxCatchUp');
        }}
        onOpen={(target, session) => withMachine(target.id, (saved) => void attach(saved, session))}
        onWaiting={() => navigation.navigate('AttentionList')}
        onHeight={setInboxLineHeight}
      />
    ) : null;

  /*
   * The page's top (Settings › Sessions, `sessionsPageTop`): the open Space's name as its title, or the row of Space
   * icons. A computer without Spaces has nothing to name, and the iPhone Duo's status band has no room for a title and a
   * line, so both keep the icons' page.
   */
  const classicList = !extensionPanels.active && !gbotsShown && !gxAir && !unified.on;
  const oneTitle = titleFits && classicList && machine !== null;
  const projectList = useProjectList({
    blocks: visibleEntries.blocks,
    selectedSessionKey,
    appearance: sidebarAppearance,
    groupsOpacityPercent: sidebarGroupsOpacityPercent,
    summaryOf: (machineId) => inventoriesByMachineId[machineId]?.summary ?? null,
    voiceCallSessionKey,
    primaryAgent: resolvePrimaryAgent,
    // The line above the list says it already; a computer it is silent about has no chat to dim here, so the card speaks.
    hideStateCard: (machineId, item) =>
      item.variant === 'failure' &&
      (phoneOffline || shownNotices.some((entry) => entry.machineId === machineId && entry.notice.kind === 'failure')),
    actions: blockActions,
    tileColumns,
    hideProjectIcons: hideProjectIcons && !autopilotOn,
  });

  const moreButtonRef = useRef<ViewInstance | null>(null);
  // The header buttons without room in the band now, and those the open app menu lists: it keeps its rows while open.
  const overflowKeysRef = useRef<readonly string[]>([]);
  const [appMenuKeys, setAppMenuKeys] = useState<readonly string[]>([]);
  const contentTop = useContentTop();
  // The session list reaches under the iPhone Duo's side bar, its rows keep clear of it.
  const listEdges = useScrollToBarEdges(styles.listContent);
  // The list ends behind the floating bottom bar (the screen pads 12 pt), so rows slide behind the bar but never show
  // below it; its last row and the toast stay above the bar.
  const listEnd = useSessionsListEnd();
  const safeBottom = useSafeAreaInsets().bottom;
  const aboveBottomBar = useAboveBottomBar();
  const listAreaBottom = useMemo(() => ({ marginBottom: listEnd - 12 }), [listEnd]);
  // Only where the Space row or title shows above the list: the classic list of a computer with Spaces.
  const spacesSwipe = classicList && machine !== null && spacesOn;
  const swipeTarget = useSpaceSwipeTarget(spacesSwipe ? spaceSwipeOrder : NO_SPACES, selectedSpaceId);
  // While the line about the swipe stands under the list, the list ends above it instead of behind the bars.
  const listBottom = useMemo(
    () => ({ paddingBottom: swipeTarget === null ? BOTTOM_BAR_OVER_LIST + 24 + inboxLineHeight : 12 }),
    [inboxLineHeight, swipeTarget === null],
  );
  // Gx Air has no bar: its list runs to the screen's bottom edge.
  const airListBottom = useMemo(() => ({ paddingBottom: safeBottom + 24 }), [safeBottom]);
  // The app menu stays at its More options button while it is open, wherever that moves.
  const appMenuAnchor = useLiveMenuAnchor(
    overlay.kind === 'appMenu' || overlay.kind === 'appMenuMore' ? { key: 'more', pressed: overlay.anchor } : null,
    moreButtonRef,
  );
  const inRail = headerPlacement.kind === 'rail';
  // The header keeps only the title, the notifications bell and this menu button (Voice, Search, Web and
  // Machines stand in the bottom bar, CDXC:Sessions 2026-10-27). On the iPhone Duo the status band holds the
  // same row. In the side bar (a system that stands one) the bell and the menu stand there as its entries. On the
  // iPhone Duo's inner display the list/tiles switch stands before the bell, in the side bar as two switch entries.
  // The bell opens the attention list with the number of sessions that need the user.
  // The next screen or menu takes a moment to come: the button itself shows the touch at once.
  const headerButtonStyle = ({ pressed }: { pressed: boolean }) => [
    styles.headerButton,
    pressed ? { backgroundColor: sidebarAppearance.neutralFillPressed } : null,
  ];
  const newSessionButton = (
    <NewSessionButton
      color={sidebarAppearance.foreground}
      style={headerButtonStyle}
      onPress={() => openNewSessionSheet()}
      onMenu={() => openNewSessionSheet(true)}
    />
  );
  // The GBots list's +: New GBot; a long press offers Import Team and Export Team too.
  const newGbotButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="New GBot"
      accessibilityHint="Touch and hold for Import Team and Export Team"
      style={headerButtonStyle}
      onPress={() => machine !== null && gbots.newGbot(machine.id)}
      onLongPress={() => machine !== null && gbots.openHeadingMenu(machine.id)}
    >
      <PlusGlyph size={22} color={sidebarAppearance.foreground} />
    </Pressable>
  );
  const addAirProject = (): void => {
    if (machine === null) navigation.navigate('ConnectChoose');
    else openAddProject(machine.id);
  };
  const airProjectButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={GxAirCopy.newProject}
      style={headerButtonStyle}
      onPress={addAirProject}
    >
      <PlusGlyph size={22} color={sidebarAppearance.foreground} />
    </Pressable>
  );
  const newButton = gxAir ? airProjectButton : gbotsShown ? newGbotButton : newSessionButton;
  // A GBot's other chats: the ordinary session row (a tap opens it, a long press gives its usual menu).
  const renderGbotChat = (chat: GbotChatItem) => renderBotChat(chat, gbotsSummary);
  const renderAirBotChat = (machineId: string, chat: GbotChatItem) =>
    renderBotChat(chat, inventoriesByMachineId[machineId]?.summary ?? null);
  const renderBotChat = (chat: GbotChatItem, summary: GhostexMobileSummary | null) => (
    <SessionRow
      key={chat.key}
      session={chat.session}
      capabilities={chat.capabilities}
      active={selectedSessionKey === `${chat.machineId}:${chat.session.sessionId}`}
      expandedGroupSurface={neutralExpandedGroupSurface}
      sidebarBackground={sidebarAppearance.background}
      sidebarForeground={sidebarAppearance.foreground}
      inCard
      customSessionTags={summary?.customSessionTags}
      coordinatorBadge={chat.coordinatorBadge}
      workActions={blockActions.workChipActions(chat.machineId, chat)}
      voiceCall={voiceCallSessionKey === `${chat.machineId}:${chat.session.sessionId}`}
      gbotChat={openedByChief(chat) ? 'byGhostexAi' : 'own'}
      machineId={chat.machineId}
      onPress={() => blockActions.openSession(chat.machineId, chat)}
      onMenu={(anchor) => blockActions.sessionMenu(chat.machineId, chat, anchor)}
    />
  );
  const bellButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={bellLabel(needsYou)}
      style={headerButtonStyle}
      onPress={() => navigation.navigate('AttentionList')}
    >
      <BellWithCount size={22} color={sidebarAppearance.foreground} count={needsYou} />
    </Pressable>
  );
  const moreButton = (
    <Pressable
      ref={moreButtonRef}
      accessibilityRole="button"
      accessibilityLabel={gxAir ? GxAirCopy.menu : DuoChromeCopy.more}
      style={headerButtonStyle}
      // In the iPhone Duo's status band the menu opens below this button.
      onPress={() => {
        setAppMenuKeys(overflowKeysRef.current);
        if (headerPlacement.kind === 'top') setOverlay({ kind: 'appMenu' });
        else measureInWindow(moreButtonRef, (anchor) => setOverlay({ kind: 'appMenu', anchor }));
      }}
    >
      {gxAir ? (
        <SettingsGlyph size={20} color={sidebarAppearance.foreground} />
      ) : (
        <MenuGlyph size={20} color={sidebarAppearance.foreground} />
      )}
    </Pressable>
  );
  // The rail keeps one entry while the handler reads each committed render's stores.
  const openNewSessionRef = useRef(openNewSessionSheet);
  const addAirProjectRef = useRef(addAirProject);
  useEffect(() => {
    openNewSessionRef.current = openNewSessionSheet;
    addAirProjectRef.current = addAirProject;
  });
  // A pane's empty list offers New session through this screen (sessions-screen/newSessionOpener.ts).
  useEffect(() => setNewSessionOpener(() => openNewSessionRef.current()), []);
  // "Start chat here" after Add project opens the agent menu on that project (addProject/startChatHere.ts). Its notice
  // outlives this screen, so it can be pressed from a chat opened meanwhile: back to this very page first
  // (`navigate` would push a second Sessions page over the chat).
  const openAgentMenuOnRef = useRef<(place: AgentMenuPlace) => void>(() => {});
  useEffect(() => {
    openAgentMenuOnRef.current = (place) => {
      const target = machineById(place.machineId);
      const inventory = inventoriesByMachineId[place.machineId];
      navigation.popTo('Sessions');
      menus.openAgentMenuAt({
        ...place,
        connected: inventory?.hasLoaded === true && !inventory.fromCache && inventory.lastError === null,
        label: target === null ? '' : machineDisplayLabel(target),
      });
    };
  });
  useEffect(() => setAgentMenuOpener((place) => openAgentMenuOnRef.current(place)), []);
  // The share picker's "New chat in…" starts its chat through this screen (sessions-screen/newChatOpener.ts).
  const openNewChatRef = useRef(menus.openNewChatFor);
  useEffect(() => {
    openNewChatRef.current = menus.openNewChatFor;
  });
  useEffect(() => setNewChatOpener((place, request) => openNewChatRef.current(place, request)), []);
  // Memoized on the header's inputs, so unrelated list updates do not republish the side bar.
  const railButtons = useMemo<RailButtons>(() => {
    const color = sidebarAppearance.foreground;
    if (gxAir) {
      const entries: RailEntry[] = [
        {
          key: 'newSession',
          label: GxAirCopy.newProject,
          icon: (size) => <PlusGlyph size={size} color={color} />,
          onPress: () => addAirProjectRef.current(),
        },
        {
          key: 'more',
          label: GxAirCopy.menu,
          icon: (size) => <SettingsGlyph size={size} color={color} />,
          onPress: (anchor) => setOverlay({ kind: 'appMenu', anchor }),
        },
      ];
      return { entries, pinned: 0, moreMenu: 'always', reserveKeyboard: true };
    }
    const entries: RailEntry[] = [
      // Upright in the side bar, the list/tiles switch's two halves (the session wall design).
      ...(wallOffered
        ? [
            {
              key: 'wallList',
              label: WallCopy.showList,
              icon: (size: number) => <ListGlyph size={size} color={color} />,
              onPress: () => chooseListView('list'),
              selected: sessionListView === 'list',
            },
            {
              key: 'wallTiles',
              label: WallCopy.showTiles,
              icon: (size: number) => <TilesGlyph size={size} color={color} />,
              onPress: () => chooseListView('tiles'),
              selected: sessionListView === 'tiles',
            },
          ]
        : []),
      gbotsShown
        ? {
            key: 'newGbot',
            label: 'New GBot',
            icon: (size) => <PlusGlyph size={size} color={color} />,
            onPress: () => {
              if (machine !== null) gbots.newGbot(machine.id);
            },
          }
        : {
            key: 'newSession',
            label: NewSessionCopy.button,
            icon: (size) => <EditGlyph size={size} color={color} />,
            onPress: () => openNewSessionRef.current(),
          },
      {
        key: 'notifications',
        label: bellLabel(needsYou),
        icon: (size) => <BellWithCount size={size} color={color} count={needsYou} />,
        onPress: () => navigation.navigate('AttentionList'),
      },
      {
        key: 'more',
        label: DuoChromeCopy.more,
        icon: (size) => <MenuGlyph size={size} color={color} />,
        onPress: (anchor) => setOverlay({ kind: 'appMenu', anchor }),
      },
    ];
    // The session search sheet and the rename and note dialogs take the keyboard.
    return { entries, pinned: 0, moreMenu: 'always', reserveKeyboard: true };
    // `gbots.newGbot` reads only the machines store, so the side bar keeps its entries between renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    sidebarAppearance.foreground,
    needsYou,
    navigation,
    wallOffered,
    sessionListView,
    chooseListView,
    gbotsShown,
    gxAir,
    machine,
  ]);
  useRailButtons(railButtons, sidebarAppearance.background, inRail && isFocused);
  // The status band's row: the title gives way first, then the bell and New session move into the menu, to leave the
  // menu room beside the items that keep their place. The buttons may reach the band's end, past the row's padding.
  const inBand = headerPlacement.kind === 'band';
  const wallSwitchShown = wallOffered && !inRail && !gbotsShown;
  const modeButtons = gxAir ? null : extensionPanels.modeButtons(headerButtonStyle, sidebarAppearance.foreground);
  const [updateWidth, setUpdateWidth] = useState(0);
  const [mainPillWidth, setMainPillWidth] = useState(0);
  const withGap = (width: number): number => (width > 0 ? width + HEADER_GAP : 0);
  const widthBesidePill =
    withGap(updateWidth) +
    withGap(wallSwitchShown ? WALL_SWITCH_WIDTH : 0) +
    Children.count(modeButtons) * (HEADER_BAND_BUTTONS.size + HEADER_BAND_BUTTONS.gap);
  const keptWidth = widthBesidePill + withGap(mainPillWidth);
  const buttonsRoom = inBand ? headerPlacement.frame.width - BAND_ROW_PADDING - HEADER_GAP - keptWidth : 0;
  // The computer pill gets what the menu leaves in a row without a title, so a long name is cut off earlier there. This
  // never counts the pill's own measured width: the two would chase each other.
  const mainPillRoom = inBand
    ? headerPlacement.frame.width - BAND_ROW_PADDING - widthBesidePill - HEADER_GAP - HEADER_BAND_BUTTONS.size
    : undefined;
  // Where not even the menu fits beside a title without width, the title's gap goes too.
  const titleShown = !inBand || buttonsRoom >= HEADER_BAND_BUTTONS.size;
  // The side bar's entries as the band has them: the list/tiles switch keeps its own place there, and in the menu the
  // bell's row says its count in words, for the count bubble would cover an icon of that size.
  const bandButtons = useMemo<RailButtons>(() => {
    const bell = (size: number) => <BellGlyph size={size} color={sidebarAppearance.foreground} />;
    const entries = railButtons.entries
      .filter((entry) => entry.key !== 'wallList' && entry.key !== 'wallTiles')
      .map((entry) => (entry.key === 'notifications' ? { ...entry, icon: bell } : entry));
    return { ...railButtons, entries };
  }, [railButtons, sidebarAppearance.foreground]);
  const bandOverflow = useBandOverflow(bandButtons, buttonsRoom, HEADER_BAND_BUTTONS, inBand);
  useLayoutEffect(() => {
    overflowKeysRef.current = bandOverflow.menu.map((entry) => entry.key);
  }, [bandOverflow]);
  // With less room than its first letter and "…" take, the title's word goes, so no sliver of a letter stands there.
  // Its space stays: the buttons keep their place and its long press works. Not measured yet, the word waits too.
  const headerTitle = gxAir ? GxAirCopy.name : gbotsShown ? SessionsPageCopy.allGbots : 'Ghostex';
  const shortTitleRef = useRef<ViewInstance | null>(null);
  const [shortTitleWidth, setShortTitleWidth] = useState(0);
  const onShortTitleLayout = useReportedWidth(shortTitleRef, inBand, 0, setShortTitleWidth);
  const buttonsInRow = bandButtons.entries.length - bandOverflow.menu.length;
  const bandTitleRoom =
    buttonsRoom + HEADER_GAP - BAND_ROW_PADDING - buttonsInRow * (HEADER_BAND_BUTTONS.size + HEADER_BAND_BUTTONS.gap);
  const titleWordShown = !inBand || (shortTitleWidth > 0 && bandTitleRoom >= shortTitleWidth);
  const openMachineMenu = (): void => {
    if (machine === null) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setOverlay({ kind: 'machineMenu', ctx: { machine } });
  };
  /** What stands at the right of the header, whichever title it has. */
  const headerButtons = (
    <>
      {wallSwitchShown ? (
        <WallSwitch view={sessionListView} appearance={sidebarAppearance} onChange={chooseListView} />
      ) : null}
      {/* Shown only while there is an update to take, in the side bar's poses too (CDXC:Updates 2026-11-12). */}
      <UpdateButton onWidth={inBand ? setUpdateWidth : undefined} />
      {modeButtons}
      {gxAir && !inRail ? moreButton : null}
      {inRail || !bandOverflow.shows(gbotsShown ? 'newGbot' : 'newSession') ? null : newButton}
      {gxAir || inRail || !bandOverflow.shows('notifications') ? null : bellButton}
      {gxAir || inRail ? null : moreButton}
    </>
  );
  const usageInBar = machine !== null && !isDemoMachine(machine);
  const voiceInBar = VOICE_SUPPORTED && usageInBar;
  const barLabels = [
    ...(voiceInBar ? [SessionsPageCopy.barVoice] : []),
    SessionsPageCopy.barSearch,
    ...(machine !== null ? [SessionsPageCopy.barWeb] : []),
    ...(usageInBar ? [PanesCopy.usageType] : []),
    SessionsPageCopy.barDevices,
  ];
  const noticeLine = noticeShown ? (
    <MachineNoticeLine
      entries={shownNotices}
      phoneOffline={phoneOffline}
      appearance={sidebarAppearance}
      onPress={() => setOverlay({ kind: 'connections' })}
    />
  ) : statusLine.length > 0 && !gxAir ? (
    <Text style={[styles.titleLine, { color: sidebarAppearance.muted }]} numberOfLines={1} ellipsizeMode="tail">
      {statusLine}
    </Text>
  ) : null;
  const workspaceTile =
    showWorkspaceTile && selectedWorkspace !== null ? (
      <WorkspaceTile
        workspace={selectedWorkspace}
        height={SPACE_CHIP_HEIGHT}
        onSwitch={
          workspaceSwitchTo === null
            ? null
            : () => selectWorkspace(machine?.id ?? '', workspaceSwitchTo.workspaceId)
        }
        onOpenMenu={() => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          setWorkspaceMenuOpen(true);
        }}
      />
    ) : undefined;
  const autopilotTile =
    autopilotStatus === null || (autopilotHidden && !autopilotOn && !hiddenShown)
      ? undefined
      : { shown: autopilotOn, counts: autopilotStatus, onPress: () => showAutopilot(!autopilotOn) };
  const projectsInSpace = (spaceId: string): string => {
    const names = new Map((listSummary?.projects ?? []).filter((project) => project.isHome !== true).map((project) => [project.projectId, project.name]));
    const members = Object.values(machineSpaces.spaces).find((space) => space.spaceId === spaceId)?.memberProjectIds ?? [];
    return members.flatMap((id) => names.get(id) ?? []).join(', ');
  };
  // The project list's page says it under its title; the other lists have a row for it.
  const lineInTitle = classicList && !inBand;
  const appMenuOverflow = inBand ? bandButtons.entries.filter((entry) => appMenuKeys.includes(entry.key)) : [];
  const hasScreenArt = useHasScreenArtBackdrop(sidebarAppearance.light);

  return (
    <View
      // CDXC:Sidebar 2026-12-31 WHY: a `SafeAreaView` is drawn without its padding first and gets it through the script,
      // which is busiest right after the app opened. Until then the list stood one status bar higher, about a row, and a
      // tap opened the chat below the one it was meant for. This value is there with the first drawing.
      // The bottom safe area belongs to the floating bottom bar on both platforms: the artwork and the list run to
      // the bottom screen edge, and the bar floats just above the gesture handle or home indicator.
      style={[
        styles.container,
        { backgroundColor: sidebarAppearance.background, overflow: 'hidden', paddingTop: inRail ? contentTop : contentTop + styles.container.padding },
      ]}
    >
      <ScreenArtBackdrop baseColor={sidebarAppearance.background} area="sidebar" lightOverride={sidebarAppearance.light} />
      {oneTitle && machine !== null ? (
        <View style={{ overflow: 'hidden' }}>
          {hasScreenArt ? null : <HeaderBackdrop baseColor={sidebarAppearance.background} />}
          <SpacesTitle
            spaces={spaceRow}
            selectedSpaceId={selectedSpaceId}
            countsBySpaceId={spaceCounts}
            // The tile of the list that shows takes it away again, as the row's does.
            onSelect={(spaceId) => selectSpace(machine.id, spaceId)}
            onSpaceMenu={openSpaceMenu}
            canMove={canMoveSpace}
            onOrder={orderSpacesAs}
            projectsIn={projectsInSpace}
            autopilot={autopilotTile}
            hidden={
              leavesOutSpaces || (autopilotHidden && autopilotStatus !== null)
                ? {
                    shown: hiddenShown,
                    counts: autopilotTile === undefined ? (autopilotStatus ?? undefined) : undefined,
                    onPress: () => showHidden(!hiddenShown),
                  }
                : undefined
            }
            workspace={workspaceTile}
            line={noticeLine}
            onMenu={openMachineMenu}
            buttons={headerButtons}
          />
        </View>
      ) : (
        <View
          style={[
            styles.headerRow,
            { overflow: 'hidden' },
            headerPlacement.kind === 'band'
              ? [styles.bandRow, bandRowFrame(headerPlacement.frame, SESSIONS_HEADER_HEIGHT)]
              : null,
          ]}
        >
          {hasScreenArt ? null : <HeaderBackdrop baseColor={sidebarAppearance.background} />}
          {inBand ? (
            <View
              ref={shortTitleRef}
              onLayout={onShortTitleLayout}
              style={styles.shortTitle}
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <Text style={styles.title} numberOfLines={1}>
                {`${headerTitle.slice(0, 1)}…`}
              </Text>
            </View>
          ) : null}
          {/*
            Manual refresh is pull-to-refresh on the list below, so the title has
            the header row's leading space to itself. Long-pressing it opens the
            selected machine's menu, the same menu a long press on its tab opens.
          */}
          {titleShown ? (
            <Pressable
              accessibilityRole="header"
              accessibilityLabel={headerTitle}
              accessibilityHint="Touch and hold for the machine menu"
              onLongPress={openMachineMenu}
              style={[styles.titlePressable, lineInTitle ? styles.listTitle : null]}
            >
              {/* Beside Live Activities the status band has little room for the title: cut off there, never wrapped. */}
              {titleWordShown ? (
                <Text
                  style={[
                    styles.title,
                    gxAir && !inBand ? styles.airTitle : null,
                    { color: sidebarAppearance.foreground },
                  ]}
                  numberOfLines={headerPlacement.kind === 'band' ? 1 : undefined}
                >
                  {headerTitle}
                </Text>
              ) : null}
              {lineInTitle ? noticeLine : null}
            </Pressable>
          ) : null}
          {gbotsShown && !inRail ? (
            <GbotsMainPill
              status={gbotsMain.status}
              run={gbotsMain.run}
              onShowMain={(machineId) => selectMachine(machineId)}
              onWidth={inBand ? setMainPillWidth : undefined}
              room={mainPillRoom}
            />
          ) : null}
          {headerButtons}
        </View>
      )}
      {tabsShown ? (
        <MachineTabs
          items={machineTabs}
          selectedMachineId={machine === null ? null : machine.id}
          onSelect={(machineId) => {
            // The tab you are already on opens its menu, Open screen first (remoteScreen/OpenScreenMenuRow.tsx).
            if (machine !== null && machineId === machine.id) {
              setOverlay({ kind: 'machineMenu', ctx: { machine } });
              return;
            }
            selectMachine(machineId);
          }}
          onLongPress={(machineId) => {
            const target = machineById(machineId);
            if (target === null) return;
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
            setOverlay({ kind: 'machineMenu', ctx: { machine: target } });
          }}
          onAdd={() => navigation.navigate('ConnectChoose')}
        />
      ) : null}
      <StoreUpdateCard appearance={sidebarAppearance} />
      {machine !== null && !gxAir ? (
        <JustPairedLine
          machineId={machine.id}
          name={machineDisplayLabel(machine)}
          inventory={selectedInventory}
          appearance={sidebarAppearance}
        />
      ) : null}
      {machine !== null && isDemoMachine(machine) ? (
        <View
          accessibilityRole="text"
          style={{
            marginTop: 8,
            marginHorizontal: 16,
            paddingHorizontal: 12,
            paddingVertical: 10,
            borderRadius: 10,
            backgroundColor: sidebarAppearance.card,
          }}
        >
          <Text style={{ color: sidebarAppearance.muted, fontSize: 13, lineHeight: 18 }}>{DemoCopy.banner}</Text>
        </View>
      ) : null}
      {noticeLine !== null && !lineInTitle ? (
        <View style={styles.statusRow}>
          <View style={styles.statusPressable}>{noticeLine}</View>
        </View>
      ) : null}
      {/*
        A machine with no Spaces has nothing to switch between — Other alone
        would be every project — so the row appears only once it has one.
      */}
      {extensionPanels.active || gbotsShown || gxAir || oneTitle ? null : unified.on ? (
        // The Unified list's header stands where the Workspace and Space tiles stand: its filter narrows by them.
        unified.header
      ) : machine !== null && (spacesOn || showWorkspaceTile || autopilotTile !== undefined) ? (
        <SpaceTabs
          spaces={spaceItems}
          // While the Autopilot list shows, no Space is the one shown.
          selectedSpaceId={autopilotOn ? '' : selectedSpaceId}
          autopilot={autopilotTile}
          countsBySpaceId={spaceCounts}
          onSelect={(spaceId) => selectSpace(machine.id, spaceId)}
          activeProjects={activeProjects}
          onSpaceMenu={openSpaceMenu}
          spacesShown={spacesOn}
          leading={workspaceTile}
        />
      ) : null}
      {spaceMenu !== null && machine !== null ? (
        <ContextMenu
          visible
          title={spaceMenu.name}
          subtitle={tileCountsLine(spaceCounts[spaceMenu.spaceId])}
          items={[
            {
              kind: 'item',
              key: 'show-space',
              label: 'Show Space',
              icon: spaceMenuIcon(spaceMenu, listInk),
              selected: spaceMenu.spaceId === selectedSpaceId,
              onPress: () => {
                setSpaceMenu(null);
                selectSpace(machine.id, spaceMenu.spaceId);
              },
            },
            ...(!isOwnSpace(spaceMenu.spaceId)
              ? []
              : spaceMenuRow('edit-space', 'Edit Space', <EditGlyph size={14} color={listInk.muted} />, spaceMenu.spaceId)),
            ...(spaceMuteTarget === null
              ? []
              : [
                  {
                    kind: 'item' as const,
                    key: 'mute-space',
                    label: spaceMenu.muted === true ? 'Unmute Space' : 'Mute Space',
                    icon:
                      spaceMenu.muted === true ? (
                        <BellGlyph size={14} color={listInk.muted} />
                      ) : (
                        <BellOffGlyph size={14} color={listInk.muted} />
                      ),
                    onPress: () => {
                      setSpaceMenu(null);
                      void muteSpace(spaceMuteTarget, spaceMenu.spaceId, spaceMenu.muted !== true).then(() =>
                        refreshMachine(spaceMuteTarget),
                      );
                    },
                  },
                ]),
            ...spaceMenuRow('new-space', 'New Space', <PlusGlyph size={14} color={listInk.muted} />, null),
            ...(spaceMenu.joinedWorkspaceName === undefined
              ? []
              : [
                  {
                    kind: 'note' as const,
                    key: 'joined-workspace',
                    label: `From the ${spaceMenu.joinedWorkspaceName} workspace. Its sessions keep ${spaceMenu.joinedWorkspaceName}'s accounts and sign-ins.`,
                  },
                ]),
            {
              kind: 'note',
              key: 'computer-side',
              label:
                spaceMenu.spaceId === OTHER_SIDEBAR_SPACE_ID
                  ? 'Other shows the projects no Space claims. Sleep Inactive is on the computer.'
                  : spaceMenu.spaceId === HOME_SPACE_ID
                    ? 'Home has Ghostex AI, Chats and the GBots that are in no other Space.'
                    : spaceMenu.joinedWorkspaceName === undefined
                    ? 'Sleep Inactive is on the computer.'
                    : 'Hide Here and Sleep Inactive are on the computer.',
            },
          ]}
          onClose={() => setSpaceMenu(null)}
        />
      ) : null}
      {activeProjectsMenuOpen && machine !== null ? (
        <ContextMenu
          visible
          title="Active projects"
          subtitle={tileCountsLine(spaceCounts[ACTIVE_SPACE_ID])}
          items={[
            {
              kind: 'item',
              key: 'remove-active-projects',
              label: 'Remove Active projects',
              info: 'Turn it back on in Settings > Sidebar on the computer.',
              onPress: () => {
                setActiveProjectsMenuOpen(false);
                void removeActiveProjects(machine).catch((error: unknown) =>
                  setTransientStatus(error instanceof Error ? error.message : String(error), {
                    title: 'Could not remove Active projects',
                    error: true,
                  }),
                );
              },
            },
          ]}
          onClose={() => setActiveProjectsMenuOpen(false)}
        />
      ) : null}
      {machine !== null &&
      chiefRowModel !== null &&
      !extensionPanels.active &&
      !gbotsShown &&
      !gxAir &&
      !hasHomeProject(inventoriesByMachineId[machine.id]?.summary) ? (
        <ChiefRow
          row={chiefRowModel}
          onOpen={(row) => withMachine(row.machineId, (target) => void attach(target, row.session))}
          onPickAgent={(machineId) => withMachine(machineId, (target) => void openChiefPicker(target))}
          onMenu={(row) => withMachine(row.machineId, (target) => void openChiefMenu(target, row), true)}
        />
      ) : null}
      {chiefMenu !== null ? (
        <ContextMenu visible title={chiefMenu.title} items={chiefMenu.items} onClose={() => setChiefMenu(null)} />
      ) : null}
      {chiefEarlierSheet !== null ? (
        <ChiefEarlierChatsSheet
          visible
          subtitle={chiefEarlierSheet.target.id !== machine?.id ? chiefEarlierSheet.machineLabel : undefined}
          machineId={chiefEarlierSheet.target.id}
          initialChats={chiefEarlierSheet.initialChats}
          computers={machines
            .filter((entry) => {
              const inventory = inventoriesByMachineId[entry.id];
              return entry.id === chiefEarlierSheet.target.id || (inventory?.summary != null && inventory.lastError === null);
            })
            .map((entry) => ({
              id: entry.id,
              label: machineDisplayLabel(entry),
              summary: inventoriesByMachineId[entry.id]?.summary ?? null,
            }))}
          load={async (machineId) => {
            const target = machineById(machineId);
            if (target === null) return [];
            return parseChiefEarlierChats((await runGhostexCli(target, chiefStatusCommand())).json);
          }}
          onOpenChat={(row) => withMachine(row.machineId, (target) => openChiefEarlierChat(target, row))}
          onOpenHistory={
            homeProjectIdIn(inventoriesByMachineId[chiefEarlierSheet.target.id]?.summary) !== null
              ? () => openMainHubHistory(chiefEarlierSheet.target)
              : undefined
          }
          onClose={() => setChiefEarlierSheet(null)}
        />
      ) : null}
      {gbots.overlays}
      {extensionPanels.overlays}
      {chiefConfirm !== null ? (
        <ConfirmDialog
          visible
          title={
            chiefConfirm.working === true
              ? CHIEF_WORKING_TITLE
              : chiefConfirm.changeAgent ? CHIEF_CHANGE_AGENT_TITLE : `Start a new chat with ${CHIEF_NAME}?`
          }
          body={
            chiefConfirm.working === true
              ? CHIEF_WORKING_BODY
              : chiefConfirm.changeAgent
              ? CHIEF_CHANGE_AGENT_BODY
              : `This chat stays under ${CHIEF_NAME} as an earlier chat. Its goal, memory and threads carry over to the new one.`
          }
          confirmLabel={
            chiefConfirm.working === true
              ? CHIEF_WORKING_CONFIRM
              : chiefConfirm.changeAgent
                ? 'Change Agent'
                : 'New Chat'
          }
          checkbox={
            chiefConfirm.working === true
              ? undefined
              : {
                  label: "Don't ask again",
                  checked: chiefConfirm.dontAskAgain,
                  onToggle: () =>
                    setChiefConfirm((current) =>
                      current === null ? null : { ...current, dontAskAgain: !current.dontAskAgain },
                    ),
                }
          }
          onConfirm={() => answerChiefConfirm(true)}
          onCancel={() => answerChiefConfirm(false)}
        />
      ) : null}
      {machine !== null && workspaceMenuOpen && machineWorkspaces !== null && selectedWorkspaceId !== null ? (
        <ContextMenu
          visible
          title={machineDisplayLabel(machine)}
          items={workspaceMenuItems(machineWorkspaces, selectedWorkspaceId, (workspaceId) => {
            setWorkspaceMenuOpen(false);
            selectWorkspace(machine.id, workspaceId);
          })}
          onClose={() => setWorkspaceMenuOpen(false)}
        />
      ) : null}
      <SpaceSwipe
        order={spaceSwipeOrder}
        selectedId={selectedSpaceId}
        onSelect={(spaceId) => {
          if (machine !== null) selectSpace(machine.id, spaceId);
        }}
        enabled={spacesSwipe}
        style={[styles.listArea, gxAir ? styles.airListArea : listAreaBottom]}
        onLayout={(event) => setListWidth(event.nativeEvent.layout.width)}
      >
        {/* A sidebar extension's own mode takes the list's place, as on the desktop. */}
        {airList !== null ? (
          <AirList
            list={airList.list}
            groups={airList.groups}
            bots={airList.bots}
            ai={airAi}
            renderBotChat={renderAirBotChat}
            big={(selectedSummary ?? gbotsSummary)?.gxAirShowBig ?? 'ghost'}
            nowMs={sessionListNowMs}
            selectedSessionKey={selectedSessionKey}
            actions={airActions}
            refreshControl={listRefreshControl}
            footer={listFooter}
            style={[styles.list, listEdges.scroll]}
            contentContainerStyle={[styles.listContent, listEdges.content, airListBottom]}
          />
        ) : extensionPanels.active && !gxAir ? (
          extensionPanels.modeView(listRefreshControl)
        ) : gbotsShown && machine !== null ? (
          <GbotsList
            space={gbotsModel}
            renderChat={renderGbotChat}
            onOpenBot={(row) => gbots.openBot(machine.id, row)}
            onToggleOthers={(row) => collapse.toggleProject(machine.id, row.projectKey)}
            onBotMenu={(row, anchor) => gbots.openBotMenu(machine.id, row, anchor)}
            onToggleDepartment={(department) => collapse.toggleSessionKind(machine.id, department.headingKey)}
            onDepartmentMenu={(department) => gbots.openDepartmentMenu(machine.id, department)}
            onNewGbot={() => gbots.newGbot(machine.id)}
            refreshControl={listRefreshControl}
            style={[styles.list, listEdges.scroll]}
            contentContainerStyle={[styles.listContent, listEdges.content, listBottom]}
            footer={listFooter}
            header={<GbotsMainCard status={gbotsMain.status} run={gbotsMain.run} />}
          />
        ) : (
          <SessionList
            unified={
              unified.on
                ? {
                    ...HOLDS_WORKER_ORDER,
                    data: unified.items,
                    keyExtractor: unified.keyExtractor,
                    renderItem: unified.renderItem,
                    style: [styles.list, listEdges.scroll],
                    contentContainerStyle: [styles.listContent, listEdges.content, listBottom],
                    refreshControl: listRefreshControl,
                    ListFooterComponent: listFooter,
                  }
                : null
            }
            classicShows={autopilotOn ? 'autopilot' : `${machine?.id ?? ''}:${selectedSpaceId}`}
            classic={{
              ...projectList,
              ...HOLDS_WORKER_ORDER,
              style: [styles.list, styles.projectList, listEdges.scroll],
              contentContainerStyle: [styles.listContent, listEdges.content, listBottom],
              refreshControl: listRefreshControl,
              ListHeaderComponent: (
                <View style={styles.projectListEnds}>
                  {!autopilotOn && computerRows.some((row) => row.hidden) ? (
                    <ComputersLine
                      rows={computerRows}
                      onOpen={() => setOverlay({ kind: 'sortFilterComputers' })}
                      onShowAll={showEveryComputer}
                    />
                  ) : null}
                  {extensionPanels.sections('projectsTop')}
                </View>
              ),
              ListFooterComponent: (
                <View style={styles.projectListEnds}>
                  {visibleEntries.emptyProjects > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={
                        showAllProjects
                          ? 'Hide projects without sessions'
                          : `Show all projects, ${visibleEntries.emptyProjects} hidden`
                      }
                      onPress={() => setShowAllProjects((showing) => !showing)}
                      style={[styles.showAllProjects, { flexDirection: 'row', alignItems: 'center', gap: 6 }]}
                    >
                      <Text style={[styles.showAllProjectsText, { color: inkWash(listInk, 0.55) }]}>
                        {showAllProjects ? 'Hide projects without sessions' : 'Show all projects'}
                      </Text>
                      {!showAllProjects ? <CountBadge count={visibleEntries.emptyProjects} /> : null}
                    </Pressable>
                  ) : null}
                  {extensionPanels.sections('projectsBottom')}
                  {listFooter}
                </View>
              ),
              // Rows of a project with 50 chats are drawn as they come into view.
              initialNumToRender: 14,
              maxToRenderPerBatch: 12,
              windowSize: 9,
            }}
          />
        )}
        {swipeTarget !== null && machine !== null ? (
          <SpaceSwipeLine
            target={swipeTarget}
            name={spaceRow.find((space) => space.spaceId === swipeTarget.spaceId)?.name ?? ''}
            bottom={BOTTOM_BAR_OVER_LIST + 8 + inboxLineHeight}
            onGo={() => selectSpace(machine.id, swipeTarget.spaceId)}
          />
        ) : null}
        <NoticeToast notice={notice} active={isFocused} />
      </SpaceSwipe>
      {inboxLine}
      <ToastPlace active={isFocused} bottom={aboveBottomBar + inboxLineHeight} />
      {/*
        CDXC:Sessions 2026-10-27 DECISION:
        User picked option E for the Sessions screen's top bar buttons (Q362, docs/2026-10-21/phone-sessions-screen/top-bar-buttons.html): "Voice, Search, Web and Machines move to a labelled bar at the bottom; the top keeps only the title and the menu." The bottom bar holds the four, labelled, within thumb reach. Search still opens SessionSearchSheet, which searches every visible computer's open and closed sessions with the desktop's Sessions search rules and restores a closed one when tapped (the 2026-10-01 decision); only its place moves from the top right to the bar. Voice shows only where the computer runs the voice agent, and Web only once a computer is chosen.
      */}
      {/*
        The bar floats over the list's bottom (SessionsBottomBar); its labels are one line, and the bar gives each the
        room it needs in every language.
      */}
      <SessionsBottomBar shown={!gxAir} labels={barLabels}>
        {(bar) => (
          <>
        <VoiceButton
          machine={machine}
          alwaysShow={voiceInBar}
          style={[styles.bottomItem, bar.share(SessionsPageCopy.barVoice)]}
          color={sidebarAppearance.foreground}
          size={20}
          activeFill={false}
          label={SessionsPageCopy.barVoice}
          labelStyle={[styles.bottomLabel, { color: sidebarAppearance.foreground }]}
          labelMaxFontSizeMultiplier={bar.labelScale}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={SessionSearchCopy.buttonLabel}
          style={({ pressed }) => [styles.bottomItem, bar.share(SessionsPageCopy.barSearch), pressed ? styles.bottomItemPressed : null]}
          onPress={() => setSessionSearch({ kind: 'all' })}
        >
          <SearchGlyph size={20} color={sidebarAppearance.foreground} />
          <Text
            style={[styles.bottomLabel, { color: sidebarAppearance.foreground }]}
            numberOfLines={1}
            maxFontSizeMultiplier={bar.labelScale}
          >
            {SessionsPageCopy.barSearch}
          </Text>
        </Pressable>
        {/*
          Web Preview forwards a port from the selected machine, so it is
          offered whenever a machine is chosen. It is also in the machine menu,
          but that is a long press on a machine tab (or on the page title), so
          this button is the entry point that is always visible.
        */}
        {machine !== null ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={WebPreviewCopy.menuLabel}
            style={({ pressed }) => [styles.bottomItem, bar.share(SessionsPageCopy.barWeb), pressed ? styles.bottomItemPressed : null]}
            onPress={() => navigation.navigate('WebPreviewPorts', { machineId: machine.id })}
          >
            <WorldGlyph size={20} color={sidebarAppearance.foreground} />
            <Text
              style={[styles.bottomLabel, { color: sidebarAppearance.foreground }]}
              numberOfLines={1}
              maxFontSizeMultiplier={bar.labelScale}
            >
              {SessionsPageCopy.barWeb}
            </Text>
          </Pressable>
        ) : null}
        {/*
          CDXC:AgentProviders 2026-12-04 DECISION: phones get a Usage button in the bottom bar, between Web and
          Machines (the user picked option A of the "Way into Usage" mockups, Q396). It opens the computer's Usage full
          screen, on Limits until another tab is picked. It needs a chosen computer, and the demo computer has no
          accounts to read.
        */}
        {usageInBar ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={PanesCopy.usageType}
            style={({ pressed }) => [styles.bottomItem, bar.share(PanesCopy.usageType), pressed ? styles.bottomItemPressed : null]}
            onPress={() => navigation.navigate('Usage', { machineId: machine.id })}
          >
            <GaugeGlyph size={20} color={sidebarAppearance.foreground} />
            <Text
              style={[styles.bottomLabel, { color: sidebarAppearance.foreground }]}
              numberOfLines={1}
              maxFontSizeMultiplier={bar.labelScale}
            >
              {PanesCopy.usageType}
            </Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={SessionsPageCopy.computers}
          style={({ pressed }) => [styles.bottomItem, bar.share(SessionsPageCopy.barDevices), pressed ? styles.bottomItemPressed : null]}
          onPress={() => navigation.navigate('Machines')}
        >
          <MachinesGlyph size={20} color={sidebarAppearance.foreground} />
          {/* The button opens Computers (its spoken name stays that); the short label fits the floating bar (Q701). */}
          <Text
            style={[styles.bottomLabel, { color: sidebarAppearance.foreground }]}
            numberOfLines={1}
            maxFontSizeMultiplier={bar.labelScale}
          >
            {SessionsPageCopy.barDevices}
          </Text>
        </Pressable>
          </>
        )}
      </SessionsBottomBar>
      <ProgressOverlay visible={progress !== null} message={progress ?? ''} />

      <SessionSearchSheet
        visible={sessionSearch !== null}
        machines={machines}
        projectHistory={sessionSearch?.kind === 'projectHistory' ? sessionSearch.scope : null}
        onOpen={(target, session, chatSearch) => {
          setSessionSearch(null);
          // A result can come from another computer; show that computer's list, as if the row had been tapped there.
          if (machine?.id !== target.id) selectMachine(target.id);
          revealSessionWorkspace(target.id, session.sessionId);
          void attach(target, session, { chatSearch });
        }}
        onRestore={async (target, closed, chatSearch) => {
          // A failure here stays in the search panel, which shows it under the field.
          const restored = await restoreClosedSession(target, closed);
          await refreshMachine(target);
          setSessionSearch(null);
          if (machine?.id !== target.id) selectMachine(target.id);
          revealSessionWorkspace(target.id, restored.sessionId);
          void attachCreated(
            target,
            restored.sessionId,
            undefined,
            chatSearch !== null ? { chatSearch, projectId: restored.projectId } : undefined,
          ).catch((error: unknown) => {
            setTransientStatus(error instanceof Error ? error.message : String(error));
          });
        }}
        onOpenTarget={openSearchTarget}
        onDismissed={onSearchDismissed}
        onClose={() => setSessionSearch(null)}
      />

      <AwayCard appearance={sidebarAppearance} onCheck={() => setOverlay({ kind: 'connections' })} />
      <SessionsScreenOverlays
        overlay={overlay}
        setOverlay={setOverlay}
        sessionMenu={sessionMenu}
        onSessionMenuDismissed={onSessionMenuDismissed}
        closeSessionMenuThen={closeSessionMenuThen}
        navigation={navigation}
        actions={actions}
        menus={menus}
        unified={unified}
        sortFilter={{
          summary: selectedSummary,
          hideProjects,
          offeredTagFilters,
          tagFilters,
          tagLabel,
          computers: computerRows,
        }}
        machines={machines}
        machine={machine}
        selectMachine={selectMachine}
        machineById={machineById}
        machineConnectionLine={machineConnectionLine}
        retryMachineWithStatus={retryMachineWithStatus}
        inventoriesByMachineId={inventoriesByMachineId}
        sidebarAppearance={sidebarAppearance}
        appMenuAnchor={appMenuAnchor}
        appMenuOverflow={appMenuOverflow}
        setTransientStatus={setTransientStatus}
        setProgress={setProgress}
        phoneBoxStart={phoneBoxStart}
        setPhoneBoxStart={setPhoneBoxStart}
        afterProjectSheet={afterProjectSheet}
        sortedConnectionEntries={sortedConnectionEntries}
      />

      <PairingLevelSheet
        canPresent={isFocused && overlay.kind === 'none' && !alertOpen}
        onOpenChange={setLevelSheetOpen}
        onSettled={setLevelSheetSettledId}
        onSaved={(message) => setTransientStatus(message, { title: PermissionsCopy.savedTitle })}
        onError={(message) => setTransientStatus(message, { title: PermissionsCopy.failed, error: true })}
      />
      <NativeModeAnnounceSheet
        machine={selectedComputer}
        machineName={selectedComputer !== null ? machineDisplayLabel(selectedComputer) : ''}
        canPresent={isFocused && overlay.kind === 'none' && !levelSheetBlocking}
        onEnabled={(summary) => setTransientStatus(summary, { title: 'Native mode is on' })}
        onError={(message) =>
          setTransientStatus(message, { title: 'Could not turn on Native mode', error: true })
        }
      />
      <CoordinatorsV2AnnounceSheet
        machine={selectedComputer}
        canPresent={isFocused && overlay.kind === 'none' && !levelSheetBlocking}
        onOpenNumbersPage={(targetMachine, page) => {
          navigation.navigate('WebPreview', {
            machineId: targetMachine.id,
            remotePort: page.remotePort,
            path: page.path,
            scheme: page.scheme,
          });
        }}
        onError={(message) =>
          setTransientStatus(message, { title: 'Coordinators v2', error: true })
        }
      />
    </View>
  );
}
