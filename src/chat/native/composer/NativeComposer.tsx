/**
 * The native chat composer: everything below the transcript that the user types into or presses.
 *
 * It draws the Rust core's document (`src/chat/rust/document.ts`) and reports gestures with the
 * actions desktop sends (`apps/desktop/src/app/native_chat/composer.rs` and its siblings), so every
 * rule (what Send does, what the queue allows, which suggestions show, what a pill is) stays in
 * `gx-chat-core`. The text itself lives in the host's composer model (`src/chat/rust/composer.ts`).
 *
 * Top to bottom, as desktop's `render_composer` stacks them: the incoming draft offer, the
 * operation error, the session note, the suggestions popup, then the card (a new coordinator's
 * first message, image tiles, queue, input, option pills + toolbar + Send), then the status line.
 *
 * In one of the iPhone Duo's pane slots (`chatPlacement`) the card takes the approved panes mockup's compact form,
 * with Dictate kept right before Send: under the field one row of the model pill, More actions, Dictate and Send.
 * The pill strip, the other option pills (options, permission mode, context ring), the toolbar controls, Copy Report
 * and the status line are drawn by the full chat view only; More actions carries the controls and the option
 * settings as it does when they overflow (`moreActionsRows`' `allFolded`).
 */

import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AppState,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type ViewInstance,
} from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { UserAction } from '../../rust/actions';
import type { ChatDocument } from '../../rust/document';
import type { SubmitMode } from '../../rust/composer';
import type { RustChat } from '../../rust/useRustChat';
import { AttachmentPreviews } from './AttachmentPreviews';
import { boxPlan, type BoxPlan } from './boxRoom';
import { FirstMessageCard } from './FirstMessageCard';
import { clipboardHasImage, pickAttachments, savePastedImage, type AttachSource } from './attachments';
import { projectDraft } from './chipText';
import { ComposerInput, type ComposerInputHandle } from './ComposerInput';
import { ContextEditorSheet } from './ContextEditorSheet';
import { PasteImageRow, pasteControlAvailable } from './PasteImageRow';
import { Glyph, type GlyphName } from './icons';
import { Glyph as CardGlyph } from '../cards/icons';
import { takeOverTyping } from '../firstMessage';
import { attachIntakeImages } from './imageIntake';
import { isTrue, obj, str, type JsonRecord } from './json';
import { useInventoryStore } from '../../../inventory/store';
import { useChatAutoList } from '../../../settingsSync/chatAutoList';
import { useWasmMaskedText } from '../../../broadcast/wasmMask';
import { savedNewChatsView, type ChatViewLevel } from '../../../settings/newChatsOpenIn';
import { useChatEnterSends } from '../../../settingsSync/chatEnterSends';
import { useSessionMenuLayout } from '../../../session-menu/layout';
import { useSettingsStore, useWordsInUse } from '../../../settings/store';
import { lastActionKey, useLauncherStore } from '../../../components/sessions/launcherStore';
import { onPairingChanged } from '../../../machines/pairingEpoch';
import { chatMenuLayout } from './chatMenuTiles';
import { chatActionRow, resolveChatAction } from './chatProjectActions';
import { ChatMenuCopy } from '../../../copy';
import { showToast } from '../../../components/common/toastStore';
import {
  prefetchCoordinatorDetails,
  prefetchCoordinatorPlaybook,
} from '../../../coordinators/coordinatorCache';
import { useCoordinatorControlPanelOn } from '../../../coordinators/controlPanelSwitch';
import { sessionMenuInputFromSummary, sessionMenuPlaces } from '../../../screens/sessions-screen/sidebar-menus';
import { useOnlyChatView } from '../../../sessions/agentsInTerminalSwitch';
import { delayedSendOnIn } from '../../../sessions/delayedActionsSwitch';
import {
  COMPOSER_CONTROLS,
  moreActionsRows,
  sessionMenuRows,
  optionMenuRows,
  overflowed,
  rowFolded,
  terminalIssue,
  sendMenuRows,
  triggerRows,
  type ComposerActionId,
  type ComposerControlId,
} from './menus';
import { MenuSheet, type MenuRow, type MenuSearch } from './MenuSheet';
import { ModelMenuSheet, type ModelSheetMode } from './ModelMenuSheet';
import { NotePanel } from './NotePanel';
import { CORE_TOUCH_PLACEHOLDER, phonePlaceholder } from './placeholder';
import { GxAirCopy } from '../../../copy/gxAir';
import type { AirBoxActions } from '../../../gxAir/AirDetails';
import { TalkButton } from '../../../gxAir/TalkButton';
import { BoxNotes } from './BoxNotes';
import { CatchUpCard } from '../cards/CatchUpCard';
import { PassingFromBox } from '../cards/PassingLines';
import { CompactPromptCard } from '../cards/CompactPromptCard';
import type { DraftStripToggles } from '../cards/PillsStrip';
import { sessionDetailsRingOf } from '../cards/SessionDetailsSheet';
import { FilesLinksCard } from '../cards/FilesLinksCard';
import { privatePaste } from '../../rust/secretLike';
import { secretRequestOpen, usePrivatePaste, useSecretCardOnScreen } from '../cards/SecretRequestCard';
import { SecretSendWarning } from './SecretSendWarning';
import { OptionPills, hasModeRow, modeLook, modeName, optionPillsLeadIn, type PillKind } from './OptionPills';
import { RunLocationRow } from './RunLocationRow';
import { ClearArmedLine } from './ClearArmedLine';
import { ProjectPickerSheet } from './ProjectPickerSheet';
import {
  commitPendingDraftSend,
  draftProjectChoices,
  homeProjectIdForMachine,
  isHomeProject,
  mainHubMachineChoice,
  NO_PROJECT_NAME,
  NO_PROJECT_REPO_KEY,
  type PendingDraftTarget,
} from './draftProjectChoices';
import { carriedWhere, draftWhere, wherePart, type DraftWhere } from './draftWhere';
import {
  coordinatorFirstMessage,
  promoteDraft,
  sendAsCoordinator,
  setCoordinatorDraft,
  takeCoordinatorHint,
  useCoordinatorDrafts,
} from '../coordinatorDrafts';
import { CoordinatorStartCopy } from '../../../copy/coordinatorStart';
import { chatBoxFocused } from '../../../components/common/keyboard/letGoOfKeyboard';
import { attachSessionKey, useTerminalStore } from '../../../terminal/sessions';
import { CoordinatorControl, type CoordinatorDraft } from './CoordinatorControl';
import { sessionChatRpc } from '../../rust/transport';
import { markDraftTouched } from '../untouchedDrafts';
import { reportMissingAgentError } from '../../../agents/missingAgent';
import { MachinePickerSheet } from './MachinePickerSheet';
import { repoKeyOfProject } from '../../../screens/sessions-screen/new-session-place';
import { machineTargetFor } from '../../../screens/terminal-screen/session-lookups';
import {
  addListedWorktrees,
  type UnifiedChoiceMachine,
  type UnifiedProjectChoice,
} from '../../../contract/unified/choices';
import { useComputerShortName } from '../../../machines/computerIcons';
import { enabledMachines, machineDisplayLabel, useMachinesStore } from '../../../machines/store';
import { WorktreeTray } from './WorktreeTray';
import { useChatInView, useOptionalNativeChatUi } from '../transcript/context';
import { useChatGlassFills } from '../transcript/glassFills';
import { themedStyles, useTranscriptTheme } from '../transcript/theme';
import { LIST_GAP, QueueLine, QueueList, QueuePanelList, queueRows } from './QueueList';
import { useQueuePanel } from './useQueuePanel';
import { createDraftReferenceParser, type ComposerReference } from './references';
import { SendControl } from './SendControl';
import { StatusLine, statusLineReserved } from './StatusLine';
import { Suggestions } from './Suggestions';
import {
  EXPAND_SHOWS_FROM_LINES,
  fieldMaxHeight,
  fieldMinHeight,
  INBOX_FOLDS_PAST_LINES,
  linesOf,
  measuredText,
} from './composerRows';
import { DictationBar, DictationCard, unavailableProblem } from './DictationBar';
import { PhoneDictationSheet } from './PhoneDictationSheet';
import { toneLook } from '../cards/ToneCard';
import { dictationClock, useDictation } from './useDictation';
import { engineStatusLine, type DictateEngine } from '../../../voice/dictateModel';
import { openHexSetup } from '../../../voice/hexSetup';
import { computerName } from '../../../screens/settings/voiceComputer';
import { KeyboardLiftedView } from './KeyboardLiftedView';
import { useChatPlacement } from '../chatPlacement';
import { useVoiceStore, voiceActive } from '../../../voice/conversation';
import { showAlert } from '../../../components/common/dialog/alert';
import { GhostexUiScale } from '../../../theme/palette';

export type NativeComposerProps = {
  /** The draft's own place, which the tray's project chip moves it from. */
  projectId: string;
  sessionId: string;
  chat: RustChat;
  /**
   * Runs an app-shell action the composer cannot do itself (desktop's `NativeChatEvent::Host`):
   * `terminalView`, `stashedPrompts`, `openAccountsSettings`, and the More actions rows such as
   * `rename`, `sleep`, `fork`. Controls and rows that need it are hidden while it is absent.
   */
  onHostAction?: (action: string, params: JsonRecord) => void;
  /**
   * The app-shell actions `onHostAction` actually performs. Only those get a control or a More
   * actions row, so nothing on screen does nothing. Defaults to Terminal View alone.
   */
  hostActions?: readonly string[];
  /**
   * Bumped by the screen when something outside the composer asks for the Accounts & limits panel
   * (the notice card's Switch account). Each new value opens it; 0 opens nothing.
   */
  openAccountsRequestId?: number;
  /** Bumped by the screen when the field is to take the keyboard (its pane became the active one); 0 asks nothing. */
  focusRequestId?: number;
  /** Called when the chat box takes or loses the caret (the dock folds while it has it, `WorkDock`). */
  onFocusChange?: (focused: boolean) => void;
  /** Another tab's chat is in front: this one takes no keyboard by itself, such as for a draft from the computer. */
  away?: boolean;
  /** Called when the text grows past, or back under, the lines the dock folds for (`composerRows.ts`). */
  onLongTextChange?: (long: boolean) => void;
  /**
   * Bumped by the screen when something outside the composer asks for the model sheet (the
   * held-messages card's Pick model). Each new value opens what a tap on the model pill opens; 0 opens nothing.
   */
  openModelRequestId?: number;
  /** The session's title, for the More actions row Voice Call's hint (shown when `voiceCall` is served). */
  voiceCallTitle?: string;
  /** A GBot's chat: the GBot's name, that row then being "Call <GBot>". */
  voiceCallGbotName?: string;
  /**
   * The height the composer may take, measured by the screen (`roomOverKeyboard`). The field gives up lines to stay
   * inside it; absent, the field grows to its share of a usual chat's height.
   */
  room?: number;
  /** The most it can have at all: past it the box's own parts give way (`boxPlan`), so Send never ends up under the keyboard. */
  roomMost?: number;
  /** The chat's height the text field takes its share of. */
  shareRoom?: number;
  /** The chat's pill strip (`PillsStrip.tsx`), drawn along the box's top edge inside its border; not in a pane. */
  strip?: ReactNode;
  /** Renders the chat's pill strip with the draft's "No project" and "Coordinator" toggles when active. */
  renderStrip?: (draftToggles: DraftStripToggles | null, controlPanel: ReactNode, box: AirBoxActions) => ReactNode;
  /** Gx Air's plain box: +, the microphone and Send, or a call while there is nothing to send. */
  air?: { color: string | null } | null;
  /** The session sleeps: More actions' Sleep row reads Wake. */
  sleeping?: boolean;
  /**
   * This is a Live page's "Ask for changes" box (`cards/PageChangeBox.tsx`), not the chat's own: Attach stands where
   * More actions does, and Return stays a new line, as in the page's own box.
   */
  pageBox?: boolean;
  /** Which chat a page box goes to ("Goes to PM v2"), after its placeholder. */
  pageBoxHint?: string;
  /** The x at the start of a page box's row. */
  onClosePageBox?: () => void;
  /**
   * The chat's computer runs the voice agent: the headset button stands in the bottom row (the host's `voiceAgent`
   * action starts a conversation or opens the running one, which keeps the button lit wherever it was started).
   */
  voiceAgent?: boolean;
  /**
   * The agent is reopening in another mode (`switchingHostMode`): Send waits, dimmed, and the draft stays until it
   * is done.
   */
  holdSend?: boolean;
  /**
   * The box is expanded (More actions' Expand): the field takes all of `room`, so the box covers the transcript, as
   * desktop's Maximize does. Absent, the box has no Expand row. The screen holds it (its `room` then keeps no strip of
   * transcript); a message leaving the box collapses it, as desktop's send closes the maximized box.
   */
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
};

const DEFAULT_HOST_ACTIONS: readonly string[] = ['terminalView'];
const EMPTY_CHOICES: UnifiedProjectChoice[] = [];
const EMPTY_MACHINES: UnifiedChoiceMachine[] = [];

/** Toolbar geometry the overflow fit is computed from (`toolbar.rs`, `composer_measurement`). */
const CONTROL_WIDTH = 32;
const ACTION_GAP = 4;
/** Gx Air's box while it holds one line: what stands left and right of the text, and the row's height. */
const ONE_ROW_LEFT = 40;
const ONE_ROW_RIGHT = 80;
const ONE_ROW_HEIGHT = 36;
/** The Copy Report pill's width (icon, gap, label and padding), reserved while it shows. */
const COPY_REPORT_PILL_WIDTH = 104;
/** The not-ready readiness colour, which the Copy Report pill shares with the Terminal View glyph. */
const NOT_READY_TINT = '#f0a3a3';
const SEND_WIDTH = 32;
const FOOTER_GAP = 8;
/** The box's inset on either side, up to the leading icon and to Send. */
const CARD_PADDING = 14;
const CLEARANCE = 8;
/** The chat's height before the screen has measured it, for the field's share of it. */
const CHAT_HEIGHT_ESTIMATE = 640;
/** The gap over the box (`styles.root`), and what the rows on top of it add to their own height: the root's gap, less that one. */
const ROOT_TOP = 6;
const ROOT_GAP = 8;
const ABOVE_GAPS = ROOT_GAP - ROOT_TOP;
/** What the pictures' scrolling place keeps over them, for the round ✕ on them. */
const HEAD_TOP = 4;
/** The box's one border: a hairline along its top edge (`styles.dock`). */
const CARD_BORDER = StyleSheet.hairlineWidth;
/** How often a composer focus may re-read the agent's screen for the readiness light. */
const TAIL_READ_INTERVAL_MS = 15_000;

/**
 * Only a measured verdict tints the Terminal View glyph (`terminal_ready.rs`): `unknown`, an
 * unreadable screen and the time before the first read keep the footer colour.
 */
function terminalReadinessTint(document: ChatDocument): string | null {
  const readiness = document.terminalTail?.readiness;
  if (readiness === 'ready') return '#a6e3b1';
  if (readiness === 'notReady') return NOT_READY_TINT;
  return null;
}

/**
 * The mic's hold menu (Dictate): the voice agent's row where the mic carries it, the engine as the section's heading,
 * Transcribe previous (the newest recording that has no text yet) and the computer's Dictation settings.
 */
export function dictationMenuRows({
  voiceInMic,
  voiceLit,
  engine,
  previous,
  machineLabel,
  onPhone = false,
}: {
  voiceInMic: boolean;
  voiceLit: boolean;
  engine: DictateEngine | null;
  /** Dictate on this phone is on: the phone's recognizer transcribes, not the computer's engine. */
  onPhone?: boolean;
  previous: { durationMs: number; createdAt: number } | null;
  /** The chat's computer by name ("your computer" when unknown). */
  machineLabel: string;
}): MenuRow[] {
  const rows: MenuRow[] = [];
  if (voiceInMic) {
    rows.push({
      label: voiceLit ? 'Open the voice agent' : 'Talk to the voice agent',
      iconPath: 'titlebar/headset.svg',
      command: { type: 'host', action: 'voiceAgent' },
    });
  }
  /*
   * CDXC:SessionChat 2026-11-28 DECISION:
   * User, of this sheet: "clean up this so the extra subtitle text is hidden under an info icon that I need to
   * click on to read more". Where Dictate transcribes and what Dictation settings holds are each an (i) at the end of
   * their row, shown on a tap (`InfoHint`); a tap on the row still runs it. An engine that is not ready keeps its
   * line in view: it says why the mic is dimmed and what to do.
   */
  if (onPhone) {
    rows.push({
      heading: true,
      label: 'This phone',
      info: 'Transcribes on this phone. Turn it off in Settings › This phone › Dictation.',
    });
  } else if (engine !== null) {
    const status = engineStatusLine(engine, machineLabel);
    rows.push({
      heading: true,
      label: engine.label,
      ...(engine.ready ? { info: status } : { description: status }),
    });
  }
  if (previous !== null) {
    const minutes = Math.floor((Date.now() - previous.createdAt) / 60_000);
    const when =
      minutes < 1
        ? 'just now'
        : minutes < 60
          ? `${minutes} min ago`
          : minutes < 2880
            ? `${Math.floor(minutes / 60)} h ago`
            : `${Math.floor(minutes / 1440)} days ago`;
    rows.push({
      label: `Transcribe previous (${dictationClock(previous.durationMs)}, ${when})`,
      iconPath: 'titlebar/microphone.svg',
      command: { type: 'composerHost', action: 'transcribePreviousDictation' },
    });
  }
  rows.push({
    label: 'Dictation settings',
    info: `Dictate's engine and language on ${machineLabel}.`,
    iconPath: 'titlebar/settings.svg',
    command: { type: 'composerHost', action: 'voiceSettings' },
  });
  return rows;
}

const CONTROL_GLYPHS: Record<ComposerControlId, GlyphName> = {
  note: 'note',
  terminal: 'terminal-2',
};

type MoreTarget = { machineId: string; sessionId: string; projectId: string; known: boolean };
type OpenMenu =
  | { kind: 'more'; target: MoreTarget; afterDismiss?: MenuRow }
  | { kind: 'rows'; title?: string; rows: MenuRow[]; pasteImage?: boolean; search?: MenuSearch | null }
  | { kind: 'model' }
  | null;

export function NativeComposer({
  projectId,
  sessionId,
  chat,
  onHostAction,
  hostActions = DEFAULT_HOST_ACTIONS,
  openAccountsRequestId = 0,
  focusRequestId = 0,
  onFocusChange,
  away = false,
  onLongTextChange,
  openModelRequestId = 0,
  voiceCallTitle = '',
  voiceCallGbotName = '',
  room,
  roomMost,
  shareRoom,
  strip,
  renderStrip,
  sleeping = false,
  pageBox = false,
  pageBoxHint = '',
  onClosePageBox,
  voiceAgent = false,
  holdSend = false,
  expanded,
  onExpandedChange,
  air = null,
}: NativeComposerProps) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const glassFills = useChatGlassFills(P);
  const insets = useSafeAreaInsets();
  // A chat in a pane slot: the compact form (see the head of this file).
  const compact = useChatPlacement().inPane;
  const serves = useCallback(
    (action: string) => onHostAction !== undefined && hostActions.includes(action),
    [hostActions, onHostAction],
  );
  const state = chat.state;
  const document = state?.document ?? null;
  const input = chat.composer;
  const offerPrivatePaste = usePrivatePaste(chat);
  const model = state?.composer ?? null;
  const dispatch = chat.dispatch;
  const [projectChoices, setProjectChoices] = useState<UnifiedProjectChoice[] | null>(null);
  // Match desktop (`keyboard.rs` + `state.rs`): while a picker choice (`*`, `/`, `@`, `$`, `+`, `#`)
  // is in flight to the WebView core, an immediate hardware Enter arms a send once `setComposerText`
  // lands instead of being swallowed by the stale open popup.
  const pendingSuggestionPickRef = useRef(false);
  const sendAfterSuggestionPickRef = useRef(false);
  const lastReplaceSequenceRef = useRef(model?.replaceSequence ?? 0);
  const [control, setControl] = useState<CoordinatorDraft>();
  const opening = control?.firstRequest.trim() ?? '';
  /** This chat among the new ones with Coordinator on (`coordinatorDrafts.ts`); a page's own box never is one. */
  const draftKey = pageBox || chat.machine === null ? '' : attachSessionKey(chat.machine.id, sessionId);
  const draftCoordinatorMode = useCoordinatorDrafts((store) => store.on[draftKey] === true);
  const setDraftCoordinatorMode = useCallback(
    (on: boolean): void => {
      if (draftKey.length > 0) setCoordinatorDraft(draftKey, on);
    },
    [draftKey],
  );
  const [pendingTarget, setPendingTarget] = useState<PendingDraftTarget | null>(null);
  const [pendingTrayAnswer, setPendingTrayAnswer] = useState<{
    projectId: string;
    currentBranch: string | null;
    /** The target is a worktree: its own name (the computer's `worktreeName`), for the where part. */
    worktreeName: string | null;
    /** What that project starts a new chat in, or null when it has no Git to make a worktree with. */
    where: DraftWhere | null;
  } | null>(null);
  /** Where the chat starts in `pendingTarget`, once picked. */
  const [pendingWhere, setPendingWhere] = useState<DraftWhere | null>(null);
  const [pendingMoveInFlight, setPendingMoveInFlight] = useState(false);
  const pendingTrayGen = useRef(0);
  const rememberedProject = useRef<PendingDraftTarget | null>(null);
  const effectiveMachineId = pendingTarget?.machineId ?? chat.machine?.id ?? '';
  const controlMachine = draftCoordinatorMode && pendingTarget && pendingTarget.machineId !== chat.machine?.id
    ? machineTargetFor(pendingTarget.machineId)
    : chat.machine;
  const controlPanelOn = useCoordinatorControlPanelOn(controlMachine?.id);
  const effectiveProjectId = pendingTarget?.projectId ?? projectId;
  const isHome = pendingTarget !== null ? pendingTarget.isMainHub : chat.machine !== null && isHomeProject(chat.machine.id, projectId);
  const previousSessionId = useRef(sessionId);
  useEffect(() => {
    if (previousSessionId.current !== sessionId) {
      previousSessionId.current = sessionId;
      setPendingTarget(null);
      setPendingTrayAnswer(null);
      setPendingWhere(null);
      setPendingMoveInFlight(false);
      pendingTrayGen.current += 1;
    }
  }, [sessionId]);
  // The core dims the levels a coordinator can't run on while the switch is on, and moves the chat off one already
  // picked (gx-chat-core menus/draft_coordinator.rs). A send turns the switch off itself, which changes nothing there.
  const coordinatorTold = useRef<boolean | null>(null);
  const documentReady = document !== null;
  useEffect(() => {
    coordinatorTold.current = null;
  }, [sessionId]);
  useEffect(() => {
    if (pageBox || !documentReady || pendingMoveInFlight || coordinatorTold.current === draftCoordinatorMode) return;
    coordinatorTold.current = draftCoordinatorMode;
    dispatch({ type: 'setDraftCoordinator', on: draftCoordinatorMode });
  }, [dispatch, documentReady, draftCoordinatorMode, pageBox, pendingMoveInFlight, sessionId]);
  // Started on another device since it was left here: it is an ordinary chat now.
  useEffect(() => {
    if (chat.machine === null || draftKey.length === 0) return;
    const summary = useInventoryStore.getState().inventoriesByMachineId[chat.machine.id]?.summary;
    const known = summary?.sessions.find((entry) => entry.sessionId === sessionId);
    // A coordinator that is still a draft waits for its first message: the computer's answer to our Send got lost.
    const begun = known?.isCoordinator === true && known.isDraft !== true;
    // Not by a missing draft mark alone: an older computer sends none.
    if (begun || (known?.lastUserMessageAt ?? '').length > 0) setCoordinatorDraft(draftKey, false);
  }, [chat.machine, draftKey, sessionId]);
  // Opened with Coordinator: what comes next, as the computer says it. Not in Bots mode, whose small box has no model.
  useEffect(() => {
    if (!documentReady || !draftCoordinatorMode || !takeCoordinatorHint(draftKey) || air !== null) return;
    onHostAction?.('toast', { title: CoordinatorStartCopy.title, message: CoordinatorStartCopy.next });
  }, [air, documentReady, draftCoordinatorMode, draftKey, onHostAction]);
  const homeProjectId = effectiveMachineId.length > 0 ? homeProjectIdForMachine(effectiveMachineId) : null;
  const noProjectOn = isHome && (pendingTarget?.isMainHub === true || homeProjectId !== null);
  const setPendingTargetHere = useCallback(
    (target: PendingDraftTarget): void => {
      if (pendingMoveInFlight) return;
      const from = chat.machine;
      if (from === null) return;
      markDraftTouched(attachSessionKey(from.id, sessionId));
      pendingTrayGen.current += 1;
      const gen = pendingTrayGen.current;
      setPendingTrayAnswer(null);
      const tray = document?.worktreeTray ?? null;
      const where = carriedWhere(pendingTarget !== null, pendingWhere, tray);
      setPendingWhere(where);
      if (target.machineId === from.id && target.projectId === projectId) {
        setPendingTarget(null);
        if (where !== null && tray?.mode !== where) dispatch({ type: 'setDraftWorktree', mode: where });
        return;
      }
      setPendingTarget(target);
      if (!target.isMainHub && target.machineId === from.id) {
        void sessionChatRpc(from, 'draftWorktree', {
          projectId,
          sessionId,
          targetProjectId: target.projectId,
        })
          .then((answer) => {
            if (pendingTrayGen.current !== gen || answer.error !== null) return;
            const payload = obj(answer.result);
            if (payload === null) return;
            const returnedName = str(payload, 'projectName').trim();
            // A worktree's answer names its parent project and comes from a computer that reads the target.
            const worktreeName = str(payload, 'worktreeName').trim();
            if (
              worktreeName.length === 0 &&
              returnedName.length > 0 &&
              target.label.length > 0 &&
              returnedName !== target.label
            )
              return;
            const branch = str(payload, 'currentBranch').trim();
            setPendingTrayAnswer({
              projectId: target.projectId,
              currentBranch: branch.length > 0 ? branch : null,
              worktreeName: worktreeName.length > 0 ? worktreeName : null,
              where:
                payload.available === true ? (draftWhere(obj(payload.remembered)?.mode) ?? 'folder') : null,
            });
          })
          .catch(() => undefined);
      }
    },
    [chat.machine, dispatch, document?.worktreeTray, pendingMoveInFlight, pendingTarget, pendingWhere, projectId, sessionId],
  );
  /** The where part for the project aimed at: what was picked, else what that project starts in. */
  const targetTray =
    pendingTarget !== null && !pendingTarget.isMainHub && pendingTrayAnswer?.projectId === pendingTarget.projectId
      ? pendingTrayAnswer
      : null;
  const targetWhere = pendingTarget === null || pendingTarget.isMainHub ? null : (pendingWhere ?? targetTray?.where ?? null);
  const toggleNoProject = (): void => {
    if (pendingMoveInFlight) return;
    const from = chat.machine;
    if (from === null) return;
    markDraftTouched(attachSessionKey(from.id, sessionId));
    if (!noProjectOn) {
      const currentRepoKey = pendingTarget?.repoKey ?? repoKeyOfProject(effectiveMachineId, effectiveProjectId) ?? '';
      const currentLabel = pendingTarget?.label ?? document?.worktreeTray?.projectName ?? '';
      if (effectiveMachineId.length > 0 && effectiveProjectId.length > 0) {
        rememberedProject.current = {
          repoKey: currentRepoKey,
          machineId: effectiveMachineId,
          projectId: effectiveProjectId,
          label: currentLabel,
          isMainHub: false,
        };
      }
      const targetHome =
        homeProjectId ?? mainHubMachineChoice()?.machines.find((entry) => entry.connected)?.projectId ?? null;
      const targetMachine =
        homeProjectId !== null
          ? effectiveMachineId
          : mainHubMachineChoice()?.machines.find((entry) => entry.connected)?.machineId ?? null;
      if (targetHome !== null && targetMachine !== null) {
        setPendingTargetHere({
          repoKey: NO_PROJECT_REPO_KEY,
          machineId: targetMachine,
          projectId: targetHome,
          label: NO_PROJECT_NAME,
          isMainHub: true,
        });
      }
      return;
    }
    const remembered = rememberedProject.current;
    if (remembered !== null && !isHomeProject(remembered.machineId, remembered.projectId)) {
      setPendingTargetHere(remembered);
      return;
    }
    const choices = draftProjectChoices(effectiveMachineId || from.id);
    for (const choice of choices) {
      const picked = choice.machines[choice.selected] ?? choice.machines.find((entry) => entry.connected);
      if (picked !== undefined && picked.connected && !isHomeProject(picked.machineId, picked.projectId)) {
        setPendingTargetHere({
          repoKey: choice.repoKey,
          machineId: picked.machineId,
          projectId: picked.projectId,
          label: choice.label,
          isMainHub: false,
        });
        return;
      }
    }
    setProjectChoices(choices);
  };
  const toggleCoordinator = (): void => {
    if (chat.machine !== null) markDraftTouched(attachSessionKey(chat.machine.id, sessionId));
    const next = !draftCoordinatorMode;
    setDraftCoordinatorMode(next);
    if (next) {
      onHostAction?.('toast', { title: CoordinatorStartCopy.title, message: CoordinatorStartCopy.next });
    }
  };
  const projectChipLabel = pendingTarget !== null ? pendingTarget.label : (document?.worktreeTray?.projectName ?? null);
  /** The machine chip, beside the project chip while the phone knows more than one computer. */
  const machineChipLabel = ((): string | null => {
    if (projectChipLabel === null && !noProjectOn) return null;
    const machines = enabledMachines(useMachinesStore.getState());
    const record = machines.length > 1 ? machines.find((entry) => entry.id === effectiveMachineId) : undefined;
    return record === undefined ? null : machineDisplayLabel(record);
  })();
  const machineShortName = useComputerShortName(effectiveMachineId, machineChipLabel ?? '');
  const [machineChoice, setMachineChoice] = useState<UnifiedProjectChoice | null>(null);
  const openMachines = (): void => {
    const from = chat.machine;
    if (from === null) return;
    if (noProjectOn) {
      setMachineChoice(mainHubMachineChoice());
      return;
    }
    const repoKey = pendingTarget?.repoKey || repoKeyOfProject(effectiveMachineId, effectiveProjectId);
    setMachineChoice(draftProjectChoices(effectiveMachineId || from.id).find((choice) => choice.repoKey === repoKey) ?? null);
  };
  /** The box's parts at the heights they have by themselves, which `boxPlan` shares the room out to. */
  const [frame, setFrame] = useState({ content: -1, field: -1, head: 0 });
  const contentRef = useRef<ViewInstance>(null);
  const fieldRef = useRef<ViewInstance>(null);
  const headRef = useRef<ViewInstance>(null);
  const [aboveHeight, setAboveHeight] = useState(0);
  const [headHeight, setHeadHeight] = useState(0);
  const [stripHeight, setStripHeight] = useState(0);
  const [statusLineHeight, setStatusLineHeight] = useState(0);
  // The content and what scrolls in it, always read together: from their own layout events one came before
  // the other, and their difference sized the field wrong for a render (`../chatColumn.ts`).
  const measureContent = useCallback(() => {
    if (contentRef.current === null || fieldRef.current === null) return;
    const content = contentRef.current.offsetHeight;
    const fieldHeight = fieldRef.current.offsetHeight;
    const head = headRef.current?.offsetHeight ?? 0;
    setFrame((now) =>
      now.content === content && now.field === fieldHeight && now.head === head
        ? now
        : { content, field: fieldHeight, head },
    );
  }, []);
  const field = useRef<ComposerInputHandle>(null);
  const focusField = useCallback(() => field.current?.focus(), []);
  // A Live page's own box has no queue of its own to fold.
  const queuePanel = useQueuePanel({
    messages: document === null || pageBox ? 0 : queueRows(document).length,
    chat: `${projectId}:${sessionId}`,
    focusField,
  });
  const chatEnterSends = useChatEnterSends();
  const chatAutoList = useChatAutoList();
  const chatMinLines = useSettingsStore((state) => state.settings.chatComposerMinLines);
  const [text, setText] = useState(model?.text ?? '');
  const [caret, setCaret] = useState(0);
  const [menu, setMenu] = useState<OpenMenu>(null);
  const inView = useChatInView();
  const moreTarget = menu?.kind === 'more' ? menu.target : null;
  const afterDismiss = menu?.kind === 'more' ? menu.afterDismiss : undefined;
  const activeMore = useRef<MoreTarget | null>(null);
  /**
   * A picture or file that could not be added, said on a card above the chat box until dismissed.
   *
   * CDXC:SessionChat 2026-11-13 DECISION: Q2947, the user chose to move the phone's attachment and paste failures from system
   * pop-ups ("Attachment failed") and toasts to the card above the chat box, in the Dictate card's shape, like every other error
   * in the chat.
   */
  const [attachError, setAttachError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const pendingPick = useRef<AttachSource | null>(null);
  /** A `/`, `@` or `+` the send menu chose, typed into the draft when the menu has closed. */
  const pendingTrigger = useRef<string | null>(null);
  // The draft as it is drawn now, for a press that acts on it later (moving it to another project).
  const draftAt = useRef({ text, caret });
  draftAt.current = { text, caret };
  // A dictation is typed into the question form box its recording started from
  // (`dictationTarget.ts`), else into this field as the chat's host holds it (`dictate` in host.ts).
  const dictationTargets = useOptionalNativeChatUi()?.dictationTargets ?? null;
  const dictationChat = useMemo(() => ({ dispatch, targets: dictationTargets }), [dispatch, dictationTargets]);
  const dictation = useDictation(
    chat.machine,
    (message) => onHostAction?.('toast', { message, level: 'error' }),
    dictationChat,
    away,
  );

  // A secret request's card on screen keeps the keyboard: the composer is not focused for it (`useSecretCardOnScreen`).
  const secretOpen = useRef(false);
  secretOpen.current = useSecretCardOnScreen();
  const isAway = useRef(away);
  isAway.current = away;
  useEffect(
    () =>
      chat.onViewRequest((request) => {
        if (request.kind === 'focusComposer' && !secretOpen.current && !isAway.current) field.current?.focus();
      }),
    [chat.onViewRequest],
  );
  const handledFocusRequest = useRef(focusRequestId);
  /*
   * CDXC:Secrets 2026-11-19 WHY:
   * The chat box kept the keyboard through a Send and a trip to another app while a secret card was open, so a key
   * copied from a password manager was pasted into the chat box on return (a hardware keyboard's Cmd+V needs no menu).
   * While a card is open the chat box lets go of the keyboard once a message leaves it (its draft id changes) and when
   * the app comes back; a tap on it or on the card's field picks where typing goes. Desktop: `return_keyboard_to_card`
   * in `apps/desktop/src/app/native_chat/secret_request.rs`.
   */
  useEffect(() => {
    if (secretOpen.current) field.current?.blur();
  }, [model?.draftId]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active' && secretOpen.current) field.current?.blur();
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (focusRequestId === handledFocusRequest.current) return;
    handledFocusRequest.current = focusRequestId;
    if (focusRequestId > 0 && !secretOpen.current) field.current?.focus();
  }, [focusRequestId]);
  // A new chat goes on with the keyboard its starting screen had (`firstMessage.ts`), once its field is there.
  const fieldShown = state !== null && input !== null && model !== null;
  const machineId = chat.machine?.id ?? null;
  useEffect(() => {
    if (!fieldShown || machineId === null || !takeOverTyping(machineId, sessionId)) return;
    if (!secretOpen.current) field.current?.takeKeyboardOver();
  }, [fieldShown, machineId, sessionId]);

  // Pills: the core parses the draft (`composerReferences`) and answers a moment after the text
  // changes; until it does, the last pills carry over the edit (`rebaseReferences`), so typing never
  // unfolds them.
  const [draftParser] = useState(createDraftReferenceParser);
  const parseDraftReferences = useCallback(
    (draft: string) => draftParser(draft, chat.query('composerReferences', [draft])),
    [chat.query, draftParser],
  );
  const references = useMemo(() => parseDraftReferences(text), [text, parseDraftReferences]);
  /**
   * The core's parse of `text` is in for good: answered, failed (kept as a null answer) or no core to ask. A host
   * caret waits for it (`caretRequested` in ComposerInput.tsx), so it must never stay false once nothing is owed.
   */
  const parseAnswered = useMemo(
    () => chat.queryAnswered('composerReferences', [text]),
    [text, chat.queryAnswered],
  );
  const activeImage = useMemo(() => {
    const reference = references.find((entry) => entry.kind === 'image' && caret >= entry.start && caret <= entry.end);
    return reference?.path ?? null;
  }, [references, caret]);

  // ---- the toolbar's overflow fit, measured like desktop's `composer_measurement` ----------------

  // The core says "not Native" until it has read the chat, which showed Terminal View for a moment on a computer that hides
  // it (CDXC:Experience 2026-12-27 in src/sessions/agentsInTerminalSwitch.ts). The phone's sessions list knows from the start.
  const onlyChat = useOnlyChatView(chat.machine === null ? null : attachSessionKey(chat.machine.id, sessionId));
  const available = useCallback(
    (id: ComposerActionId): boolean => {
      if (document === null) return false;
      // Dictation is the phone's own (Grok through the computer's gxserver), so the core does not gate it.
      if (id === 'dictate') return dictation.available;
      const gate = document.composerActions?.[id];
      if (gate === false) return false;
      if (id === 'terminal') return !onlyChat && serves('terminalView');
      return true;
    },
    [dictation.available, document, onlyChat, serves],
  );
  /*
   * CDXC:SessionChat 2026-11-12 DECISION:
   * User: "move the terminal switch and voice agent buttons to the composer". The full chat box's bottom row keeps
   * Terminal View and the voice agent's headset beside More actions, Dictate and Send: neither folds into More actions
   * (they count with Send as fixed width, so the option pills and the other controls fold first); a pane's compact box
   * still carries Terminal View as a More actions row.
   */
  const voicePhase = useVoiceStore((voice) => voice.phase);
  const voiceLit = voiceActive(voicePhase);
  /*
   * CDXC:SessionChat 2026-11-12 DECISION:
   * User picked layout A of the "Phone chat box: a cleaner bottom bar" page (Q2727): the voice agent joins the mic.
   * "Talk to the voice agent" is the first row of the mic's hold menu (`openDictationMenu`), and the headset button
   * shows only while a voice conversation runs (lit, so it opens the running one), or where there is no mic to hold.
   * Supersedes the headset always standing in the bottom row (the decision above it, same day).
   */
  const voiceInMic = !compact && voiceAgent && dictation.available;
  const voiceShown = !compact && !pageBox && (voiceLit || (voiceAgent && !dictation.available));
  // Never on a Native chat (CDXC:SessionChat 2026-12-26 DECISION in menus.ts).
  const terminalFixed =
    !compact &&
    available('terminal') &&
    document?.nonCliMode !== true &&
    !(document !== null && rowFolded(document, 'terminal'));
  const [footerWidth, setFooterWidth] = useState(0);
  const [optionsWidth, setOptionsWidth] = useState(0);
  // More actions, Terminal View, the headset and Dictate never fold, so their width is fixed with Send's. Expand's
  // counts whether it shows or not, so nothing folds, and no button moves, when a text gets long.
  const canExpand = onExpandedChange !== undefined && !compact;
  const fixedToolbarWidth =
    (1 +
      (canExpand ? 1 : 0) +
      (terminalFixed ? 1 : 0) +
      (voiceShown ? 1 : 0) +
      (available('dictate') ? 1 : 0)) *
      (CONTROL_WIDTH + ACTION_GAP) +
    SEND_WIDTH +
    (terminalFixed && document?.terminalTail?.readiness === 'notReady' ? COPY_REPORT_PILL_WIDTH + ACTION_GAP : 0);
  // The draft as the field shows it, its chips as their labels, measured by the hidden text under the row.
  const shownText = useMemo(() => measuredText(projectDraft(text, references).shown), [text, references]);
  const [textHeight, setTextHeight] = useState(0);
  const lines = shownText.length === 0 ? 1 : linesOf(textHeight);
  const calm = air !== null && !compact;
  // One line of text stands between the buttons; more lines take the box's width, with the buttons under them.
  const oneRow = calm && lines === 1 && expanded !== true;
  const longText = lines > INBOX_FOLDS_PAST_LINES;
  useEffect(() => {
    onLongTextChange?.(longText);
  }, [longText, onLongTextChange]);
  const sentMeasurement = useRef('');
  const composerReady = model?.ready === true;
  useEffect(() => {
    // The compact form draws no control and no option pill but the model's: nothing to fit.
    if (compact || document === null || !composerReady || footerWidth <= 0) return;
    const controls = COMPOSER_CONTROLS.filter((control) => available(control.id) && control.id !== 'terminal').map(
      (control) => ({
        id: control.id,
        width: CONTROL_WIDTH,
      }),
    );
    const labels = obj(document.optionLabels);
    const measurements = {
      available: footerWidth,
      options: optionsWidth,
      actions:
        controls.length * (CONTROL_WIDTH + ACTION_GAP) + fixedToolbarWidth,
      footerGap: FOOTER_GAP,
      actionGap: ACTION_GAP,
      clearance: CLEARANCE,
      // The context meter folds into More actions only where Session details does not carry it (`menus.ts`).
      hasOverflowOptions:
        (isTrue(labels, 'showOptions') && obj(document.modelMenu) === null) ||
        (obj(document.contextMeter) !== null && sessionDetailsRingOf(document) === null),
      controls,
    };
    const key = JSON.stringify(measurements);
    if (key === sentMeasurement.current) return;
    sentMeasurement.current = key;
    dispatch({ type: 'measureComposer', measurements });
  }, [compact, document, composerReady, footerWidth, optionsWidth, available, dispatch, fixedToolbarWidth]);

  // ---- menus and host actions --------------------------------------------------------------------

  const host = useCallback(
    (action: string, params: JsonRecord = {}) => {
      onHostAction?.(action, params);
    },
    [onHostAction],
  );

  // A parked chat stays mounted. Even a switch away and back ends its menu and any outstanding choice.
  const showingChat = inView && fieldShown && document !== null;
  useLayoutEffect(() => {
    if (!moreTarget) return;
    const cancel = () => {
      activeMore.current = null;
      setMenu((open) => (open?.kind === 'more' && open.target === moreTarget ? null : open));
    };
    if (
      !showingChat ||
      machineId !== moreTarget.machineId ||
      sessionId !== moreTarget.sessionId ||
      projectId !== moreTarget.projectId
    ) {
      cancel();
      return;
    }
    activeMore.current = moreTarget;
    const stopTabs = useTerminalStore.subscribe((next, previous) => {
      if (next.selectedSessionKey !== previous.selectedSessionKey) cancel();
    });
    const stopPairing = onPairingChanged((id) => {
      if (id === machineId) cancel();
    });
    const action = afterDismiss?.action === 'runChatAction' ? afterDismiss : null;
    const withdraw = () => {
      if (activeMore.current !== moreTarget) return;
      cancel();
      showToast(ChatMenuCopy.missingAction, { error: true });
    };
    const stopChoice = action
      ? useSettingsStore.subscribe((next) => {
          if (!next.settings.chatMenuTiles?.includes('projectActions')) withdraw();
        })
      : undefined;
    const stopInventory = useInventoryStore.subscribe((next, previous) => {
      const current = next.inventoriesByMachineId[machineId]?.summary;
      const before = previous.inventoriesByMachineId[machineId]?.summary;
      if (current === before) return;
      if (action && !resolveChatAction(moreTarget, current, action)) return withdraw();
      const session = current?.sessions.find((entry) => entry.sessionId === sessionId);
      const known = moreTarget.known || before?.sessions.some((entry) => entry.sessionId === sessionId);
      if (session ? session.projectId !== projectId : known) cancel();
    });
    return () => {
      activeMore.current = null;
      stopTabs();
      stopPairing();
      stopInventory();
      stopChoice?.();
    };
  }, [afterDismiss, machineId, moreTarget, projectId, sessionId, showingChat]);

  const finishMore = useCallback(() => {
    if (!moreTarget || !afterDismiss || activeMore.current !== moreTarget) return;
    activeMore.current = null;
    setMenu(null);
    host(str(afterDismiss, 'action'), afterDismiss);
  }, [afterDismiss, host, moreTarget]);

  /** The sheet that sets up Hex on the chat's computer; its Voice settings when its Ghostex predates that. */
  const chatMachine = chat.machine;
  const setUpHex = useCallback(() => {
    if (chatMachine === null) return;
    void openHexSetup(chatMachine).then((opened) => {
      if (!opened) host('voiceSettings', { machineId: chatMachine.id });
    });
  }, [chatMachine, host]);

  const openAttach = useCallback(async () => {
    // A copied screenshot leads the sheet: iOS's long-press Paste offers none for a text field.
    // iOS 16 and later show Apple's Paste control above the rows (`PasteImageRow`) instead.
    const hasImage = await clipboardHasImage();
    const pasteRows =
      hasImage && !pasteControlAvailable
        ? [
            {
              label: 'Paste image',
              iconPath: 'titlebar/copy.svg',
              command: { type: 'pickAttachments', source: 'clipboard' },
            },
          ]
        : [];
    setMenu({
      kind: 'rows',
      title: 'Attach',
      pasteImage: hasImage && pasteControlAvailable,
      rows: [
        ...pasteRows,
        ...(document?.canAttachSecret && air === null
          ? [
              {
                label: 'Secret',
                iconPath: 'titlebar/lock.svg',
                command: { type: 'answerSecretRequest', requestId: 'composer-secret', open: true },
              },
            ]
          : []),
        {
          label: 'Photo library',
          iconPath: 'titlebar/photo.svg',
          command: { type: 'pickAttachments', source: 'library' },
        },
        {
          label: 'Take photo',
          iconPath: 'titlebar/camera.svg',
          command: { type: 'pickAttachments', source: 'camera' },
        },
        { label: 'Files', iconPath: 'titlebar/folder.svg', command: { type: 'pickAttachments', source: 'files' } },
      ],
    });
  }, [air, document?.canAttachSecret]);

  const performComposerAction = useCallback(
    (action: string) => {
      switch (action) {
        case 'summaryMode':
          dispatch({ type: 'toggleSummary' });
          return;
        case 'sessionNote':
          dispatch({ type: 'toggleNote' });
          return;
        case 'filesLinks':
          dispatch({ type: 'filesLinks' });
          return;
        case 'attachPath':
          void openAttach();
          return;
        case 'dictate':
          void dictation.toggle();
          return;
        case 'transcribePreviousDictation':
          void dictation.transcribePrevious();
          return;
        case 'voiceSettings':
          // Settings › Dictation, on this chat's computer (NativeChatScreen opens it).
          if (chat.machine !== null) host('voiceSettings', { machineId: chat.machine.id });
          return;
        case 'toggleExpanded':
          if (expanded === true) {
            onExpandedChange?.(false);
            return;
          }
          onExpandedChange?.(true);
          // From More actions, whose sheet closed the keyboard; the box's own button leaves the keyboard as it is, so
          // the button stays under the finger.
          field.current?.focus();
          return;
        case 'terminalView':
          host('terminalView', { source: 'button' });
          return;
        case 'stashPrompt':
          if (model !== null && model.text.trim().length > 0) {
            dispatch({
              type: 'stash',
              text: model.text,
              draftVersion: { draftId: model.draftId, revision: model.revision },
            });
          } else if (serves('stashedPrompts')) {
            host('stashedPrompts');
          }
          return;
        default:
          host(action);
      }
    },
    [
      dictation,
      dispatch,
      document?.nonCliMode,
      expanded,
      host,
      model,
      onExpandedChange,
      openAttach,
      serves,
    ],
  );

  // A message leaving the box (its draft id changes) collapses an expanded box, as desktop's send closes Maximize.
  const expandedDraftId = useRef(model?.draftId);
  useEffect(() => {
    if (expandedDraftId.current === model?.draftId) return;
    expandedDraftId.current = model?.draftId;
    if (expanded === true) onExpandedChange?.(false);
  }, [expanded, model?.draftId, onExpandedChange]);

  /** A menu row's command, routed the way desktop's `handle_action` routes it. */
  const runCommand = useCallback(
    (command: MenuRow): boolean => {
      if (chat.machine !== null) markDraftTouched(attachSessionKey(chat.machine.id, sessionId));
      const type = str(command, 'type');
      switch (type) {
        case 'setDraftWorktree': {
          const where = pendingTarget === null ? null : draftWhere(command.mode);
          if (where === null) dispatch(command as UserAction);
          else setPendingWhere(where);
          return false;
        }
        case 'pickAttachments': {
          pendingPick.current = str(command, 'source') as AttachSource;
          return false;
        }
        case 'submit':
          if (!holdSend) input?.submit((str(command, 'mode') || 'send') as SubmitMode);
          return false;
        case 'alwaysUseView':
          // This chat stays in its view whichever way the switch goes.
          dispatch({ type: 'setDetailLevel', level: command.level as ChatViewLevel });
          useSettingsStore
            .getState()
            .setSetting('sessionChatDetailedView', savedNewChatsView(command.opensIn as ChatViewLevel));
          return false;
        case 'composerHost':
          // Attach swaps this sheet's rows for the Attach rows; closing it would close those too.
          if (str(command, 'action') === 'attachPath') {
            void openAttach();
            return true;
          }
          performComposerAction(str(command, 'action'));
          return false;
        case 'openAccountsSettings':
          if (serves('openAccountsSettings')) host('openAccountsSettings', { accountId: str(command, 'accountId') });
          // Signing in to an account runs the agent's login on the computer, where desktop's Add
          // account leads (Settings > Accounts); the phone says where instead of doing nothing.
          else
            showAlert(
              'Add accounts on your computer',
              'Open Ghostex on your computer and go to Settings > Accounts to sign in to another account.',
            );
          return false;
        case 'insertTrigger':
          // Typed into the draft once the sheet is gone (`closeMenu`), where the keyboard can take the focus.
          pendingTrigger.current = str(command, 'character');
          return false;
        case 'insertSkill':
          if (model !== null) {
            dispatch({
              type: 'insertSkill',
              name: str(command, 'name'),
              text: model.text,
              start: model.selection.start,
              end: model.selection.end,
            });
          }
          return false;
        case 'openSkillsSettings':
          // Settings › Agents Hub on this chat's computer and project, as the desktop's row opens its Agents Hub
          // (CDXC:AgentLauncher 2026-12-21 in screens/settings/AgentsHubPage.tsx).
          host('openAgentsHub');
          return false;
        case 'copyText':
          void Clipboard.setStringAsync(str(command, 'text'));
          return false;
        case 'host':
          host(str(command, 'action'), command);
          return false;
        case 'expandComposerQuote': {
          // A held quote pill's Expand text: the core turns it into its plain quote in place.
          const draft = draftAt.current.text;
          void chat
            .queryAsync('expandQuoteInDraft', [{ draft, start: command.start, end: command.end }])
            .then((answer) => {
              const expanded = obj(answer);
              const next = str(expanded, 'text');
              if (next.length === 0 || draftAt.current.text !== draft) return;
              input?.replace(next, typeof expanded?.caret === 'number' ? expanded.caret : null);
            });
          return false;
        }
        default:
          dispatch(command as UserAction);
          return false;
      }
    },
    [chat, dispatch, holdSend, host, input, model, openAttach, pendingTarget, performComposerAction, serves],
  );

  /** A quote pill held in the chat box: Go to message and Expand text (core `composer/quote_pills.rs`). */
  const holdQuote = useCallback((reference: ComposerReference) => {
    setMenu({
      kind: 'rows',
      rows: [
        {
          label: 'Go to message',
          iconPath: 'titlebar/corner-down-right.svg',
          command: { type: 'openMarkdownLink', href: reference.path, external: false },
        },
        {
          label: 'Expand text',
          iconPath: 'titlebar/arrows-diagonal.svg',
          command: { type: 'expandComposerQuote', start: reference.start, end: reference.end },
        },
      ],
    });
  }, []);

  const launchPick = useCallback(
    (source: AttachSource) => {
      pickAttachments(source)
        .then((files) => chat.attachFiles(files))
        .catch((error: unknown) => {
          setAttachError(error instanceof Error ? error.message : 'The attachment could not be added.');
        });
    },
    [chat],
  );
  // The keyboard's images and Paste's join the draft the way a picked photo does.
  const receiveImages = useCallback(
    (event: { nativeEvent: unknown }) => attachIntakeImages(chat, event.nativeEvent, setAttachError),
    [chat],
  );
  /** The sheet's modal was still sliding away when the host asked for the keyboard (iOS cannot focus the field then). */
  const focusOnDismiss = useRef(false);
  /** An image pasted with the Attach sheet's Paste control joins the draft like a picked photo. */
  const attachPastedImage = useCallback(
    (dataUri: string) => {
      // The chip's caret is placed at once; the keyboard comes when the sheet is gone (`onMenuDismissed`).
      if (Platform.OS === 'ios') focusOnDismiss.current = true;
      setMenu(null);
      savePastedImage(dataUri)
        .then((file) => chat.attachFiles([file]))
        .catch((error: unknown) => {
          setAttachError(error instanceof Error ? error.message : 'The image could not be added.');
        });
    },
    [chat],
  );
  /** A source picked in the sheet, launched once the sheet's modal is gone (iOS). */
  const pickAfterDismiss = useRef<AttachSource | null>(null);
  const typeTrigger = useCallback(() => {
    const character = pendingTrigger.current;
    pendingTrigger.current = null;
    if (character !== null) field.current?.insertAtCaret(character);
  }, []);
  const closeMenu = useCallback(() => {
    setMenu(null);
    const source = pendingPick.current;
    pendingPick.current = null;
    if (source === null) {
      // iOS cannot focus the field while the sheet's modal is still sliding away: `onMenuDismissed` types it then.
      if (Platform.OS !== 'ios') typeTrigger();
      return;
    }
    // iOS cannot present the picker while the sheet's modal is still sliding away; a fixed delay
    // raced that animation and the picker silently never showed. Android's modal is a dialog.
    if (Platform.OS === 'ios') pickAfterDismiss.current = source;
    else launchPick(source);
  }, [launchPick]);
  const onMenuDismissed = useCallback(() => {
    finishMore();
    typeTrigger();
    if (focusOnDismiss.current) {
      focusOnDismiss.current = false;
      field.current?.focus();
    }
    const source = pickAfterDismiss.current;
    pickAfterDismiss.current = null;
    if (source !== null) launchPick(source);
  }, [finishMore, launchPick, typeTrigger]);

  const openPill = useCallback(
    (kind: PillKind) => {
      if (document === null) return;
      if (kind === 'model' && obj(document.modelMenu) !== null) {
        setMenu({ kind: 'model' });
        return;
      }
      if (kind === 'account') {
        if (obj(document.accountPanel) !== null) {
          setMenu({ kind: 'rows', rows: [{ accounts: document.accountPanel }] });
        }
        return;
      }
      if (kind === 'context') {
        setMenu({ kind: 'rows', rows: [{ context: document.contextMeter }] });
        return;
      }
      const rows = optionMenuRows(document, kind);
      // A plain model list leads with a Mode submenu (`mode_section.rs` on the computer).
      if (kind === 'model' && hasModeRow(document)) {
        const labels = obj(document.optionLabels);
        const glyph = modeLook(str(labels, 'modeValue'), false).mode;
        rows.unshift(
          {
            label: 'Mode',
            detail: modeName(labels) || 'Choose…',
            description: str(labels, 'modeNote'),
            iconPath: glyph === 'advance' ? 'titlebar/mode-advance.svg' : 'titlebar/mode-pause.svg',
            children: optionMenuRows(document, 'mode'),
          },
          { separator: true },
        );
      }
      if (rows.length > 0) setMenu({ kind: 'rows', rows });
    },
    [document],
  );

  const handledAccountsRequest = useRef(openAccountsRequestId);
  useEffect(() => {
    if (openAccountsRequestId === handledAccountsRequest.current) return;
    handledAccountsRequest.current = openAccountsRequestId;
    if (openAccountsRequestId > 0 && document !== null && obj(document.accountPanel) !== null) {
      setMenu({ kind: 'rows', rows: [{ accounts: document.accountPanel }] });
    }
  }, [document, openAccountsRequestId]);

  const handledModelRequest = useRef(openModelRequestId);
  useEffect(() => {
    if (openModelRequestId === handledModelRequest.current) return;
    handledModelRequest.current = openModelRequestId;
    if (openModelRequestId > 0) openPill('model');
  }, [openModelRequestId, openPill]);

  // The chat's computer by name, for the Dictate menu ("Transcribes on MacBook Pro").
  const machineLabel = useMachinesStore((state) => {
    const record = state.machines.find((entry) => entry.id === chat.machine?.id);
    return record === undefined ? null : computerName(record);
  });

  // A long press on the microphone says what transcribes on this computer, and offers Transcribe
  // previous (the newest recording that has no text yet) and the computer's Dictation settings.
  const openDictationMenu = useCallback(() => {
    void dictation.previous().then((previous) => {
      const rows = dictationMenuRows({
        voiceInMic,
        voiceLit,
        engine: dictation.engine,
        previous,
        machineLabel: machineLabel ?? 'your computer',
        onPhone: dictation.onPhone,
      });
      setMenu({ kind: 'rows', title: 'Dictate', rows });
    });
  }, [dictation, machineLabel, voiceInMic, voiceLit]);

  /**
   * CDXC:ContextMenus 2026-12-29 WHY:
   * A snapshot would go stale, but resetting the menu on every update would close a still-valid submenu.
   */
  const layout = useSessionMenuLayout();
  useWordsInUse();
  const slots = useSettingsStore((state) => (moreTarget ? state.settings.chatMenuTiles : undefined));
  const newChatsOpenIn = useSettingsStore((state) => state.settings.sessionChatDetailedView);
  const summary = useInventoryStore((state) =>
    moreTarget ? state.inventoriesByMachineId[moreTarget.machineId]?.summary : undefined,
  );
  const lastAction = useLauncherStore((state) =>
    moreTarget && slots?.includes('projectActions')
      ? state.lastActionByProject[lastActionKey(moreTarget.machineId, moreTarget.projectId)]
      : undefined,
  );
  let moreRows: MenuRow[] | null = null;
  if (moreTarget && !afterDismiss && document !== null && inView) {
    const session = summary?.sessions.find((entry) => entry.sessionId === sessionId) ?? null;
    const menuLayout = chatMenuLayout(layout, slots !== undefined);
    // Computers before 15.1 omit `sideChatParentSessionId` from `mobile-summary`, while the live chat frame already
    // carries `sideChatOf`; merge it here so a side chat's More sheet never offers Make Coordinator on 15.0.2 either.
    const sideChatOf = obj(document.sideChatOf);
    const sessionForMenu =
      session !== null && session.sideChatParentSessionId.length === 0 && sideChatOf !== null
        ? { ...session, sideChatParentSessionId: str(sideChatOf, 'parentSessionId') || 'side-chat' }
        : session;
    const places =
      machineId !== null && sessionForMenu !== null && serves('sessionMenu')
        ? sessionMenuPlaces(sessionMenuInputFromSummary(summary, sessionForMenu), menuLayout)
        : null;
    const target = { machineId: moreTarget.machineId, sessionId };
    moreRows = moreActionsRows({
      document,
      layout: menuLayout,
      chatMenuTiles: slots,
      projectActions: slots?.includes('projectActions')
        ? chatActionRow({ ...target, projectId }, summary, lastAction)
        : undefined,
      available,
      serves,
      ...(places !== null ? { sessionRows: (id: string) => sessionMenuRows(places(id), target) } : {}),
      draft: model?.text ?? '',
      voiceCallTitle,
      voiceCallGbotName,
      allFolded: compact,
      sleeping,
      delayedSend: delayedSendOnIn(summary),
      newChatsOpenIn,
      ...(onExpandedChange !== undefined ? { expanded: expanded === true } : {}),
    });
  }

  const openMore = useCallback(() => {
    if (document === null || !inView || machineId === null) return;
    if (activeMore.current) {
      setMenu(null);
      return;
    }
    const current = useInventoryStore.getState().inventoriesByMachineId[machineId]?.summary;
    const session = current?.sessions.find((entry) => entry.sessionId === sessionId);
    if (chat.machine && session && (session.isCoordinator || session.isChief)) {
      prefetchCoordinatorDetails(chat.machine, {
        projectId: session.projectId,
        sessionId: session.sessionId,
        globalRef: session.globalRef,
      });
    }
    setMenu({ kind: 'more', target: { machineId, sessionId, projectId, known: !!session } });
  }, [chat.machine, document, inView, machineId, projectId, sessionId]);

  function runMoreCommand(command: MenuRow) {
    if (!moreTarget || activeMore.current !== moreTarget || afterDismiss) return true;
    if (command.type === 'host' && (command.action === 'customizeMenu' || command.action === 'runChatAction')) {
      // Only iOS has to wait for the native window to go away.
      if (Platform.OS === 'ios') setMenu({ kind: 'more', target: moreTarget, afterDismiss: command });
      else {
        activeMore.current = null;
        setMenu(null);
        host(str(command, 'action'), command);
      }
      return true;
    }
    return runCommand(command);
  }

  /**
   * Send held: the `/` `@` `+` pickers, then Queue (Interrupt & Send while the agent works, Compact & Send while
   * the draft has text) once there is a draft. Desktop has both send rows in Send's right-click menu.
   */
  const openSendMenu = useCallback(() => {
    if (document === null || model === null) return;
    setMenu({
      kind: 'rows',
      rows: pageBox
        ? triggerRows(model.ready)
        : sendMenuRows({
        sendWillQueue: document.sendWillQueue,
        ready: model.ready,
        canQueue: document.queue.capabilities.canQueue === true,
        canStash: document.queue.capabilities.canStash === true,
        hasDraft:
          model.text.trim().length > 0 || (document.pendingAttachments ?? 0) > 0 || model.failedPictures.length > 0,
        hasText: model.text.trim().length > 0,
        working: document.working === true,
      }),
    });
  }, [document, model, pageBox]);

  /**
   * The Terminal View button's readiness light reads the agent's screen on hover or focus on
   * desktop (`terminal_ready.rs`), never on a timer. A phone has no hover, so the composer taking
   * focus reads it, at most once per `TAIL_READ_INTERVAL_MS`.
   */
  const lastTailRead = useRef(0);
  const readTerminalTail = useCallback(() => {
    if (!available('terminal') || document?.nonCliMode === true) return;
    const now = Date.now();
    if (now - lastTailRead.current < TAIL_READ_INTERVAL_MS) return;
    lastTailRead.current = now;
    dispatch({ type: 'terminalTailHover' });
  }, [available, dispatch, document?.nonCliMode]);

  const submitDraft = useCallback(
    (requested: SubmitMode, options?: { bypassCompactPrompt?: boolean }): boolean => {
      if (holdSend) return false;
      if (chat.machine !== null) markDraftTouched(attachSessionKey(chat.machine.id, sessionId));
      const from = chat.machine;
      const hasPendingMove =
        pendingTarget !== null &&
        from !== null &&
        (pendingTarget.machineId !== from.id || pendingTarget.projectId !== projectId);
      if (hasPendingMove && from !== null && input !== null) {
        if (pendingMoveInFlight) return false;
        const userPrompt = draftAt.current.text;
        const trimmed = userPrompt.trim();
        const startingCoordinator = draftCoordinatorMode && requested === 'send';
        const skillOnlyStart = startingCoordinator && trimmed.length === 0 && !opening;
        if (trimmed.length === 0 && !startingCoordinator && (document?.pendingAttachments ?? 0) === 0) {
          return false;
        }
        const to = pendingTarget.machineId === from.id ? from : machineTargetFor(pendingTarget.machineId);
        const agentId = document?.sessionAgentId ?? null;
        if (to === null || agentId === null) return false;
        const fullPrompt = (held: string) => {
          return startingCoordinator ? coordinatorFirstMessage(opening, held) : held;
        };
        const selectedOptions = obj(document?.selectedOptions);
        const agentModel = str(obj(selectedOptions?.model), 'value').trim() || null;
        const agentEffort = str(obj(selectedOptions?.effort), 'value').trim() || null;
        // Until that project is read (another computer, no Git) nothing is asked for: it starts where it remembers.
        const worktree = targetWhere === null ? {} : { mode: targetWhere };
        if (!input.holdText()) return false;
        setPendingMoveInFlight(true);
        if (startingCoordinator) setDraftCoordinatorMode(false);
        void (async () => {
          try {
            const committed = await commitPendingDraftSend({
              from,
              fromProjectId: projectId,
              fromSessionId: sessionId,
              agentId,
              to,
              toProjectId: pendingTarget.projectId,
              agentModel,
              agentEffort,
              startingCoordinator,
              skillOnlyStart,
              control,
            });
            setPendingTarget(null);
            setPendingTrayAnswer(null);
            setPendingWhere(null);
            setPendingMoveInFlight(false);
            const targetInput = committed.host?.composerInput ?? input;
            await targetInput.submitHeld(fullPrompt, requested, { ...options, worktree });
          } catch (error: unknown) {
            input.letGo();
            setPendingMoveInFlight(false);
            if (startingCoordinator) setDraftCoordinatorMode(true);
            if (reportMissingAgentError(to.id, error)) return;
            onHostAction?.('toast', {
              message: error instanceof Error ? error.message : String(error),
              level: 'error',
            });
          }
        })();
        return true;
      }
      if (!draftCoordinatorMode || requested !== 'send' || input === null) {
        return input?.submit(requested, options) ?? false;
      }
      if (from === null) return false;
      const userPrompt = draftAt.current.text.trim();
      const skillOnlyStart = userPrompt.length === 0 && !opening;
      return sendAsCoordinator(
        input,
        draftKey,
        () => promoteDraft(from, { projectId, sessionId, skillOnlyStart, control }),
        (refused) => onHostAction?.('toast', { message: refused, level: 'error' }),
        opening,
        options,
      );
    },
    [
      chat.machine,
      document?.pendingAttachments,
      document?.selectedOptions,
      document?.sessionAgentId,
      draftCoordinatorMode,
      draftKey,
      setDraftCoordinatorMode,
      control,
      opening,
      holdSend,
      input,
      onHostAction,
      pendingMoveInFlight,
      pendingTarget,
      pendingWhere,
      projectId,
      sessionId,
      targetWhere,
    ],
  );

  /**
   * CDXC:SessionChat 2026-12-11 WHY: these two hooks sit above the early `return null` below. Below it,
   * a first render with no state, input or model yet called two hooks fewer than the next one, and
   * React threw "Rendered more hooks than during the previous render" (issue #1573, Android 13.2.0).
   */
  const dispatchSuggestion = useCallback(
    (action: UserAction) => {
      if (action.type === 'suggestionPick') {
        pendingSuggestionPickRef.current = true;
        sendAfterSuggestionPickRef.current = false;
      }
      dispatch(action);
    },
    [dispatch],
  );

  const replaceSequence = model?.replaceSequence ?? 0;
  useEffect(() => {
    if (replaceSequence !== lastReplaceSequenceRef.current) {
      lastReplaceSequenceRef.current = replaceSequence;
      const picked = pendingSuggestionPickRef.current;
      pendingSuggestionPickRef.current = false;
      if (picked && sendAfterSuggestionPickRef.current) {
        sendAfterSuggestionPickRef.current = false;
        submitDraft('send');
      }
      return;
    }
    if (pendingSuggestionPickRef.current) {
      const popup = obj(document?.suggestions);
      if (popup === null || !Array.isArray(popup.rows) || popup.rows.length === 0) {
        pendingSuggestionPickRef.current = false;
        sendAfterSuggestionPickRef.current = false;
      }
    }
  }, [replaceSequence, document?.suggestions, submitDraft]);

  // ---- layout ------------------------------------------------------------------------------------

  const { fontScale } = useWindowDimensions();
  if (state === null || input === null || model === null) return null;
  // The Mode row of the merged model sheet.
  const sheetMode: ModelSheetMode | null =
    menu?.kind === 'model' && document !== null && hasModeRow(document)
      ? {
          label: modeName(obj(document.optionLabels)),
          note: str(obj(document.optionLabels), 'modeNote'),
          look: modeLook(str(obj(document.optionLabels), 'modeValue'), P.light),
          rows: optionMenuRows(document, 'mode'),
        }
      : null;
  // A picture whose upload failed counts as a draft: Send uploads it again (`RustChatHost.retryFailedPictures`).
  const hasDraft = text.trim().length > 0 || (model?.failedPictures.length ?? 0) > 0;
  const ownPlaceholder = phonePlaceholder(document?.composerPlaceholder ?? '', available('dictate'));
  // In Gx Air the hints about the buttons go; what the core says about a chat that cannot take a message stays.
  const calmPlaceholder = document?.composerPlaceholder === CORE_TOUCH_PLACEHOLDER ? GxAirCopy.message : ownPlaceholder;
  const placeholder = calm
    ? calmPlaceholder
    : ownPlaceholder.length > 0 && pageBoxHint.length > 0
      ? `${ownPlaceholder} ${pageBoxHint}`
      : ownPlaceholder;
  const statusLine = document !== null && !calm && statusLineReserved(document);
  const statusLineShown = statusLine && !compact;
  /*
   * CDXC:SessionChat 2026-10-28 DECISION:
   * User: "I should always be able to click on the send for the composer in all cases". The text field and, where the box
   * alone is too tall, the box's other parts take only the room the screen has left for it (`boxPlan`).
   */
  const measured = frame.content >= 0 && frame.field >= 0;
  // Expanded (More actions' Expand), the field takes all of that room, so the box fills the chat.
  const fillsRoom = expanded === true && room !== undefined && measured;
  const aboveShown = aboveHeight > ROOT_TOP;
  // `bottom` is the padding below the composer (the keyboard's lift or the home indicator's inset), which
  // KeyboardLiftedView hands to its child in the very render it changes, so the box is never sized for
  // the previous keyboard.
  const planFor = (bottom: number): BoxPlan | null =>
    room === undefined || !measured
      ? null
      : boxPlan(
          {
            fixed: ROOT_TOP + CARD_BORDER * 2 + (frame.content - frame.field - frame.head) + bottom,
            above: aboveShown ? aboveHeight + ABOVE_GAPS : 0,
            status: statusLineShown ? statusLineHeight : 0,
            strip: compact ? 0 : stripHeight,
            head: headHeight,
          },
          {
            room,
            most: roomMost ?? room,
            cap: fieldMaxHeight(shareRoom ?? room),
            fills: fillsRoom,
            fontScale,
          },
        );
  const inputMaxHeightFor = (plan: BoxPlan | null): number => plan?.field ?? fieldMaxHeight(shareRoom ?? room ?? CHAT_HEIGHT_ESTIMATE);

  // The compact form, Gx Air's small box and a Live page's own box keep their one line.
  const inputMinHeightFor = (plan: BoxPlan | null): number | undefined =>
    fillsRoom
      ? inputMaxHeightFor(plan)
      : fieldMinHeight(compact || calm || pageBox ? 1 : chatMinLines, inputMaxHeightFor(plan));

  const draftToggles: DraftStripToggles | null =
    document?.worktreeTray != null && document.worktreeTray.status == null
      ? {
          busy: document.worktreeTray.busy === true,
          noProject: noProjectOn,
          canToggleNoProject: homeProjectId !== null || mainHubMachineChoice() !== null,
          onToggleNoProject: toggleNoProject,
          coordinatorOn: draftCoordinatorMode,
          canToggleCoordinator: document.firstMessageCard == null,
          onToggleCoordinator: toggleCoordinator,
        }
      : null;
  const controlPanel =
    controlPanelOn &&
    controlMachine &&
    (document?.coordinatorControl || document?.firstMessageCard || draftCoordinatorMode) ? (
      <CoordinatorControl
        key={sessionId + controlMachine.id}
        machine={controlMachine}
        projectId={draftCoordinatorMode ? effectiveProjectId : projectId}
        sessionId={draftCoordinatorMode ? '' : sessionId}
        initial={draftCoordinatorMode ? control : undefined}
        onDraft={setControl}
        onAsk={(request) =>
          input?.replace(
            [
              draftAt.current.text,
              'Read ghostex coordinator panel show --json and make this change. Use ghostex coordinator panel set for a switch panel show marks as yours to change. If it refuses, do what it says. Propose thread rules, playbook text and prompts for my review with ghostex coordinator panel propose. ' + request,
            ].filter(Boolean).join('\n\n'),
          )
        }
      />
    ) : null;
  const toolbarPanel = compact || !renderStrip ? controlPanel : null;
  const expandShown = canExpand && (expanded === true || lines >= EXPAND_SHOWS_FROM_LINES);
  const options = (
                      <View
                        style={[
                          styles.options,
                          {
                            marginLeft:
                              document !== null && onClosePageBox === undefined && !calm
                                ? -optionPillsLeadIn(document, compact)
                                : 0,
                          },
                        ]}
                      >
                        {onClosePageBox !== undefined ? (
                          <ToolbarButton glyph="x" label="Close" onPress={onClosePageBox} />
                        ) : calm ? (
                          <ToolbarButton
                            glyph="plus"
                            label="Add a photo or file"
                            onPress={() => void openAttach()}
                            disabled={document === null}
                          />
                        ) : document !== null ? (
                          <OptionPills document={document} onOpen={openPill} modelOnly={compact} />
                        ) : null}
                      </View>
  );
  const toolbar = (
                      <View style={styles.toolbar}>
                        {toolbarPanel}
                        {/* Directly left of •••, or where ••• would be (desktop `toolbar.rs`, CDXC:SessionChat 2026-12-31). */}
                        {expandShown ? (
                          <ToolbarButton
                            glyph={expanded === true ? 'minimize' : 'maximize'}
                            label={expanded === true ? 'Collapse' : 'Expand'}
                            onPress={() => onExpandedChange?.(expanded !== true)}
                          />
                        ) : canExpand && !oneRow ? (
                          // Its place stays empty while it is away, so the model's name keeps its width.
                          <View pointerEvents="none" style={styles.expandPlace} />
                        ) : null}
                        {calm ? null : pageBox ? (
                          <ToolbarButton
                            glyph="paperclip"
                            label="Attach"
                            onPress={() => void openAttach()}
                            disabled={document === null}
                          />
                        ) : (
                          <ToolbarButton
                            glyph="dots"
                            label={
                              document !== null && terminalIssue(document) !== null
                                ? `More actions. Terminal problem: ${terminalIssue(document)}`
                                : 'More actions'
                            }
                            onPress={openMore}
                            disabled={document === null}
                            tint={document !== null && terminalIssue(document) !== null ? NOT_READY_TINT : null}
                          />
                        )}
                        {document !== null && !compact && !calm
                          ? COMPOSER_CONTROLS.filter(
                              (control) =>
                                available(control.id) &&
                                (control.id === 'terminal' ? terminalFixed : !overflowed(document, control.id)),
                            ).map((control) => {
                              const glyph = CONTROL_GLYPHS[control.id];
                              const pressed = control.id === 'note' && document.composerChrome.notePressed;
                              const badge = control.id === 'note' && document.composerChrome.notePresence ? '' : null;
                              // Copy Report sits right before the Terminal View glyph while it reads not ready
                              // (desktop `toolbar.rs`, CDXC:SessionChat 2026-10-25).
                              const report =
                                control.id === 'terminal' && document.terminalTail?.readiness === 'notReady' ? (
                                  <CopyReportPill key="copyReport" onPress={() => dispatch({ type: 'copyReport' })} />
                                ) : null;
                              return [
                                report,
                                <ToolbarButton
                                  key={control.id}
                                  glyph={glyph}
                                  label={control.label}
                                  pressed={pressed}
                                  badge={badge}
                                  tint={control.id === 'terminal' ? terminalReadinessTint(document) : null}
                                  onPress={() => performComposerAction(control.action)}
                                />,
                              ];
                            })
                          : null}
                        {voiceShown && !calm ? (
                          <ToolbarButton
                            glyph="headset"
                            label={voiceLit ? 'Voice mode on: open the voice agent' : 'Talk to the voice agent'}
                            tint={voiceLit ? P.accent : null}
                            onPress={() => host('voiceAgent')}
                          />
                        ) : null}
                        {available('dictate') ? (
                          <ToolbarButton
                            glyph={dictation.listening ? 'player-stop' : 'microphone'}
                            label={
                              dictation.listening
                                ? 'Stop dictating'
                                : !dictation.ready
                                  ? `Dictate isn't ready on ${machineLabel ?? 'your computer'}`
                                  : dictation.onPhone
                                    ? 'Dictate · This phone'
                                    : dictation.engine !== null
                                      ? `Dictate · ${dictation.engine.label}`
                                      : 'Dictate'
                            }
                            dimmed={!dictation.ready && !dictation.listening}
                            pressed={dictation.listening}
                            onPress={() => performComposerAction('dictate')}
                            onLongPress={openDictationMenu}
                          />
                        ) : null}
                        {calm &&
                        !hasDraft &&
                        !draftCoordinatorMode &&
                        document?.working !== true &&
                        (document?.pendingAttachments ?? 0) === 0 &&
                        voiceAgent &&
                        serves('voiceCall') ? (
                          <TalkButton color={air.color} onPress={() => host('voiceCall')} />
                        ) : (
                          <SendControl
                            document={document}
                            hasDraft={hasDraft || draftCoordinatorMode}
                            ready={model.ready && !holdSend}
                            submit={submitDraft}
                            dispatch={dispatch}
                            onHold={openSendMenu}
                          />
                        )}
                      </View>
  );
  const stripNode =
    renderStrip !== undefined
      ? renderStrip(draftToggles, controlPanel, {
          modelLabel:
            str(obj(obj(document?.modelMenu)?.pill), 'label') || str(obj(document?.optionLabels), 'modelDisplay'),
          openModel: () => openPill('model'),
          openMore,
        })
      : strip;

  // The lines and cards that come and go, drawn above the Inbox (`PassingLines.tsx`) or, on a Live page, on the box.
  const passingShown =
    attachError !== null ||
    !!document?.clearArmed ||
    dictation.phase !== 'idle' ||
    document?.note.open === true ||
    document?.catchUp?.open === true ||
    document?.compactBeforeSend?.open === true;
  const suggestionsList = document?.suggestions ? (
    <Suggestions data={document.suggestions} dispatch={dispatchSuggestion} />
  ) : null;
  const passing = !passingShown ? null : (
    <>
      {document !== null ? <NotePanel note={document.note} dispatch={dispatch} /> : null}
      {document !== null ? <CatchUpCard catchUp={document.catchUp} dispatch={dispatch} /> : null}
      {document !== null ? (
        <CompactPromptCard offer={document.compactBeforeSend} composer={input} dispatch={dispatch} />
      ) : null}
      {attachError !== null ? (
        <AttachErrorCard error={attachError} onDismiss={() => setAttachError(null)} />
      ) : null}
      {document?.clearArmed ? <ClearArmedLine line={document.clearArmed} dispatch={dispatch} /> : null}
      <DictationBar
        phase={dictation.phase}
        elapsedMs={dictation.phase === 'waiting' ? dictation.waitingMs : dictation.elapsedMs}
        failure={dictation.failure}
        retrying={dictation.retrying}
        onShare={dictation.canShare ? () => void dictation.share() : undefined}
        engine={dictation.onPhone ? 'This phone' : (dictation.engine?.label ?? null)}
        fix={dictation.fix}
        problem={unavailableProblem(dictation.unavailable, machineLabel)}
        recordingId={dictation.recordingId}
        notice={dictation.notice}
        heard={dictation.heard}
        kept={dictation.kept}
        onCancel={() => void dictation.cancel()}
        onRetry={() => void dictation.retry()}
        onFix={() => {
          // Open settings: the computer's Dictation settings, where the engine and the keys are.
          if (chat.machine !== null) host('voiceSettings', { machineId: chat.machine.id });
        }}
        onSetUpHex={setUpHex}
      />
    </>
  );

  return (
    <KeyboardLiftedView style={styles.root} padBelow={false} floating standsOn={queuePanel.height}>
      {(bottom, moves) => {
        const plan = planFor(bottom);
        const aboveRoom = plan === null ? undefined : Math.max(0, plan.above - ABOVE_GAPS);
        return (
          <>
            {/* A draft saved elsewhere is offered by the Saved draft pill in the box's pill strip (`cards/SavedDraftPill.tsx`). */}
            {/* A refused operation's error line is the card band's (`ComposerNotReadyCard`), where desktop draws it; drawing it here too showed it twice. */}
            {/* What stands on the box as part of it. Where room is short it scrolls, and goes before the box does. */}
            <ScrollView
              style={[
                styles.above,
                !aboveShown
                  ? { marginBottom: -ROOT_GAP }
                  : aboveRoom === undefined
                    ? null
                    : { maxHeight: aboveRoom, marginBottom: aboveRoom === 0 ? -ABOVE_GAPS : 0 },
              ]}
              contentContainerStyle={styles.aboveRows}
              onContentSizeChange={(_width, height) => setAboveHeight(Math.round(height))}
              alwaysBounceVertical={false}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
            >
              {document !== null ? (
                <FilesLinksCard
                  filesLinks={document.filesLinks}
                  file={chat.machine === null ? null : { machineId: chat.machine.id, projectId, sessionId }}
                  dispatch={dispatch}
                />
              ) : null}
              <PassingFromBox lines={passing} shown={passingShown} list={suggestionsList} />
              {document?.runLocation ? <RunLocationRow row={document.runLocation} dispatch={dispatch} /> : null}
              <PhoneDictationSheet
                visible={dictation.choices}
                computer={machineLabel ?? 'Your computer'}
                onClose={dictation.closeChoices}
                onUsePhone={() => void dictation.dictateOnPhone()}
                onSetUpHex={setUpHex}
              />
              <ProjectPickerSheet
                visible={projectChoices !== null}
                allComputers
                title="Choose a project"
                choices={projectChoices ?? EMPTY_CHOICES}
                computer={effectiveMachineId || null}
                onClose={() => setProjectChoices(null)}
                onPick={(choice, machineIndex) => {
                  setProjectChoices(null);
                  const picked = choice.machines[machineIndex];
                  // The chat's own project on its own computer: nothing to change. (The sheet hands over the choice
                  // with `selected` set to the picked computer, so `selected` can't tell a pick on another computer.)
                  if (picked?.machineId === effectiveMachineId && picked.projectId === effectiveProjectId) {
                    // The project's own row while one of its worktrees is picked in the Existing list: back to its own folder.
                    if (pendingTarget === null && document?.worktreeTray?.mode === 'existingWorktree') {
                      void runCommand({ type: 'setDraftWorktree', mode: 'folder' });
                    }
                    return;
                  }
                  if (picked !== undefined && picked.connected) {
                    setPendingTargetHere({
                      repoKey: choice.repoKey,
                      machineId: picked.machineId,
                      projectId: picked.projectId,
                      label: choice.label,
                      isMainHub: choice.repoKey === NO_PROJECT_REPO_KEY || isHomeProject(picked.machineId, picked.projectId),
                    });
                  }
                }}
                onPickWorktree={(choice, worktree) => {
                  setProjectChoices(null);
                  // A worktree that is no project yet is picked in the chat's Existing list; the computer makes it a
                  // project when the first message is sent.
                  if (worktree.key !== null) {
                    void runCommand({ type: 'setDraftWorktree', mode: 'existingWorktree', worktreeKey: worktree.key });
                    return;
                  }
                  const machine = choice.machines[choice.selected];
                  if (machine === undefined || !machine.connected) return;
                  if (machine.machineId === effectiveMachineId && worktree.projectId === effectiveProjectId) return;
                  setPendingTargetHere({
                    repoKey: choice.repoKey,
                    machineId: machine.machineId,
                    projectId: worktree.projectId,
                    label: choice.label,
                    isMainHub: false,
                  });
                }}
              />
              <MachinePickerSheet
                visible={machineChoice !== null}
                machines={machineChoice?.machines ?? EMPTY_MACHINES}
                currentMachineId={effectiveMachineId || null}
                onClose={() => setMachineChoice(null)}
                onPick={(picked) => {
                  const choice = machineChoice;
                  setMachineChoice(null);
                  if (choice !== null) {
                    setPendingTargetHere({
                      repoKey: choice.repoKey,
                      machineId: picked.machineId,
                      projectId: picked.projectId,
                      label: choice.label,
                      isMainHub: choice.repoKey === NO_PROJECT_REPO_KEY || isHomeProject(picked.machineId, picked.projectId),
                    });
                  }
                }}
              />
              {document?.worktreeTray && !(calm && !document.worktreeTray.busy && !document.worktreeTray.status) ? (
                <WorktreeTray
                  tray={
                    pendingTarget !== null
                      ? {
                          ...document.worktreeTray,
                          projectName: pendingTarget.label,
                          busy: pendingMoveInFlight,
                          status: null,
                          // The repos are the current project's.
                          repos: null,
                          where:
                            targetTray !== null && targetTray.worktreeName !== null && targetWhere !== 'newWorktree'
                              ? { ...wherePart('folder'), label: targetTray.worktreeName, glyph: 'stack' }
                              : targetWhere !== null || (!pendingTarget.isMainHub && pendingTarget.machineId !== chat.machine?.id)
                                ? wherePart(targetWhere)
                                : null,
                          detail:
                            targetTray !== null && targetTray.currentBranch !== null && targetWhere !== 'newWorktree'
                              ? {
                                  kind: 'branch',
                                  glyph: 'git-branch',
                                  label: targetTray.currentBranch,
                                  menu: null,
                                  placeholder: false,
                                }
                              : null,
                        }
                      : document.worktreeTray
                  }
                  openRows={(title, rows, search) => setMenu({ kind: 'rows', title, rows, search: search ?? null })}
                  runCommand={(command) => void runCommand(command)}
                  retry={() => submitDraft('send')}
                  projectLabel={projectChipLabel}
                  openProjects={() => {
                    if (effectiveMachineId.length === 0) {
                      setProjectChoices([]);
                      return;
                    }
                    // The chat's own worktree list goes under its project too: it has the worktrees that are no project yet.
                    const listed =
                      pendingTarget === null
                        ? (document?.worktreeTray?.worktrees ?? []).map((worktree) => ({
                            projectId: '',
                            label: worktree.name,
                            ...(worktree.realName !== undefined && worktree.realName.length > 0
                              ? { matchLabel: worktree.realName }
                              : {}),
                            branch: worktree.branch.length > 0 ? worktree.branch : null,
                            key: worktree.worktreeKey,
                          }))
                        : [];
                    setProjectChoices(
                      addListedWorktrees(draftProjectChoices(effectiveMachineId), effectiveMachineId, effectiveProjectId, listed),
                    );
                  }}
                  machineLabel={machineChipLabel}
                  machineShortName={machineShortName}
                  openMachines={openMachines}
                  noProject={noProjectOn}
                />
              ) : null}
            </ScrollView>
            {/*
              CDXC:SessionChat 2026-12-26 DECISION:
              User: "Can we please make the chat box not full width? I know I changed this recently, but it feels not right. It
              needs to match the inboxes' width, basically, and the roundness and all of that." The box floats as wide as the
              Inbox above it (`dockColumn` in WorkCards.tsx), with its corners, its fill and no border (the ring's colour while
              it has the caret); the status line stays inside it. Supersedes the square full-width dock of 2026-11-28.
            */}
            <Animated.View
              style={[
                styles.dock,
                focused ? styles.dockFocused : null,
                { backgroundColor: glassFills.composerBackground },
                moves ?? { marginBottom: bottom },
              ]}
            >
              <View style={styles.card}>
                {/* The chat's pills ride in a strip along the box's top edge, inside its border (`PillsStrip.tsx`); what the box holds under it is unchanged. */}
                {stripNode !== undefined && !compact ? (
                  <View
                    style={plan?.strip === false ? styles.gone : null}
                    onLayout={(event: LayoutChangeEvent) => {
                      // While it is gone its height stays known, for when it fits again.
                      if (plan?.strip !== false) setStripHeight(Math.round(event.nativeEvent.layout.height));
                    }}
                  >
                    {stripNode}
                  </View>
                ) : null}
                <View>
                  <Pressable
                    ref={contentRef}
                    accessible={false}
                    onPress={() => {
                      field.current?.focus();
                    }}
                    onLayout={(event: LayoutChangeEvent) => {
                      setFooterWidth(Math.round(event.nativeEvent.layout.width) - CARD_PADDING * 2);
                      measureContent();
                    }}
                    style={styles.cardBody}
                  >
                    <ScrollView
                      ref={headRef as never}
                      style={[
                        styles.head,
                        headHeight <= HEAD_TOP ? { marginBottom: -LIST_GAP } : null,
                        plan === null ? null : { maxHeight: plan.head },
                      ]}
                      contentContainerStyle={styles.headRows}
                      onLayout={measureContent}
                      onContentSizeChange={(_width, height) => setHeadHeight(Math.round(height))}
                      alwaysBounceVertical={false}
                      keyboardShouldPersistTaps="handled"
                      nestedScrollEnabled
                    >
                      {/* A new coordinator's first message, waiting for Start (`FirstMessageCard.tsx`); desktop draws it above the image tiles too. */}
                      {document !== null ? (
                        <FirstMessageCard document={document} dispatch={dispatch} />
                      ) : null}
                      {document !== null ? (
                        <AttachmentPreviews
                          references={references}
                          pending={document.pendingAttachments}
                          images={state.images}
                          draft={text}
                          active={activeImage}
                          dispatch={dispatch}
                          waiting={model?.heldSend != null}
                          failed={model?.failedPictures}
                          onDropFailed={chat.dropFailedPicture}
                        />
                      ) : null}
                      {document === null ? null : pageBox ? (
                        <QueueList document={document} dispatch={dispatch} />
                      ) : queueRows(document).length > 0 ? (
                        <QueueLine document={document} open={queuePanel.open} onPress={queuePanel.toggle} />
                      ) : null}
                    </ScrollView>
                    <View style={[styles.editorRow, oneRow ? styles.oneRowEditor : null]}>
                          <View
                            ref={fieldRef}
                            style={styles.grow}
                            onLayout={measureContent}
                          >
                            <ComposerInput
                              ref={field}
                              model={model}
                              input={{
                                ...input,
                                focused: () => {
                                  setFocused(true);
                                  queuePanel.focused();
                                  if (machineId !== null) chatBoxFocused(attachSessionKey(machineId, sessionId));
                                  onFocusChange?.(true);
                                  input.focused();
                                  readTerminalTail();
                                },
                                blurred: () => {
                                  setFocused(false);
                                  onFocusChange?.(false);
                                  input.blurred();
                                },
                              }}
                              references={references}
                              parsedFor={text}
                              parseAnswered={parseAnswered}
                              parse={parseDraftReferences}
                              placeholder={placeholder}
                              maxHeight={inputMaxHeightFor(plan)}
                              minHeight={inputMinHeightFor(plan)}
                              rightRoom={oneRow ? 0 : CARD_PADDING}
                              onTextChange={(next) => {
                                pendingSuggestionPickRef.current = false;
                                sendAfterSuggestionPickRef.current = false;
                                if (next.length > 0 && chat.machine !== null) {
                                  markDraftTouched(attachSessionKey(chat.machine.id, sessionId));
                                }
                                setText(next);
                              }}
                              onCaret={setCaret}
                              onHoldQuote={holdQuote}
                              onPrivatePaste={
                                document?.canAttachSecret
                                  ? (value) => {
                                      if (!privatePaste(value)) return false;
                                      offerPrivatePaste(value, (text) => field.current?.insertAtCaret(text));
                                      return true;
                                    }
                                  : undefined
                              }
                              onLongPaste={(pasted, before, start, end) => {
                                if (chat.machine !== null) markDraftTouched(attachSessionKey(chat.machine.id, sessionId));
                                chat.attachLongPaste(pasted, before, start, end);
                              }}
                              onImages={(event) => {
                                if (chat.machine !== null) markDraftTouched(attachSessionKey(chat.machine.id, sessionId));
                                receiveImages(event);
                              }}
                              enterSends={chatEnterSends && !pageBox}
                              autoList={chatAutoList}
                              onHardwareSend={() => {
                                if (pendingSuggestionPickRef.current) {
                                  sendAfterSuggestionPickRef.current = true;
                                  return;
                                }
                                const popup = obj(document?.suggestions);
                                if (popup !== null && Array.isArray(popup.rows) && popup.rows.length > 0) {
                                  if (isTrue(popup, 'sendOnEnter')) {
                                    submitDraft('send');
                                  } else {
                                    pendingSuggestionPickRef.current = true;
                                    sendAfterSuggestionPickRef.current = false;
                                    dispatch({ type: 'suggestionKey', key: 'enter' });
                                  }
                                  return;
                                }
                                if (
                                  model.ready &&
                                  !holdSend &&
                                  (hasDraft || draftCoordinatorMode || (document?.pendingAttachments ?? 0) > 0)
                                ) {
                                  submitDraft('send');
                                } else if (!chatEnterSends && !hasDraft && (document?.unsending?.length ?? 0) > 0) {
                                  // Ctrl+Return (Cmd+Return on iPhone) in the empty box sends what still waits, as on the
                                  // computer (gx-chat-core composer/unsend.rs). Only while it is the key that sends: with
                                  // Return sending, the native view reports both keys alike, and a second Return must not
                                  // skip the wait.
                                  dispatch({ type: 'sendWaitingNow' });
                                }
                              }}
                            />
                          </View>
                    </View>
                    {oneRow ? (
                      <View pointerEvents="box-none" style={[styles.footer, styles.oneRowFooter]}>
                        {options}
                        {toolbar}
                      </View>
                    ) : null}
                    {/* Quiet lines about the box itself, under its text (`BoxNotes.tsx`). */}
                    <SecretSendWarning model={model} cardOpen={secretRequestOpen(document)} />
                    {document !== null ? <BoxNotes document={document} /> : null}
                    {oneRow ? null : (
                      <View style={styles.footer}>
                        {options}
                        {toolbar}
                      </View>
                    )}
                    {/* The text and the pills at their full size, unseen: the line count and what the controls are fitted from. */}
                    <View
                      style={styles.measure}
                      pointerEvents="none"
                      accessibilityElementsHidden
                      importantForAccessibility="no-hide-descendants"
                    >
                      {shownText.length > 0 ? (
                        <Text
                          style={[
                            styles.measureText,
                            { width: Math.max(1, footerWidth - (calm ? ONE_ROW_LEFT + ONE_ROW_RIGHT : 0)) },
                          ]}
                          onLayout={(event: LayoutChangeEvent) => setTextHeight(event.nativeEvent.layout.height)}
                        >
                          {shownText}
                        </Text>
                      ) : null}
                      {document !== null ? (
                        <View
                          style={styles.measurePills}
                          onLayout={(event: LayoutChangeEvent) =>
                            setOptionsWidth(Math.round(event.nativeEvent.layout.width))
                          }
                        >
                          <OptionPills
                            document={
                              {
                                ...document,
                                composerOverflow: { overflowed: [], optionsOverflowed: false },
                              } as ChatDocument
                            }
                            onOpen={() => undefined}
                            modelOnly={compact}
                          />
                        </View>
                      ) : null}
                    </View>
                  </Pressable>
                </View>
              </View>
              {statusLineShown && document !== null ? (
                <View
                  style={[styles.statusLine, plan?.status === false ? styles.gone : null]}
                  onLayout={(event: LayoutChangeEvent) => {
                    if (plan?.status !== false) setStatusLineHeight(Math.round(event.nativeEvent.layout.height));
                  }}
                >
                  <StatusLine document={document} dispatch={dispatch} />
                </View>
              ) : null}
            </Animated.View>
            {document !== null && queuePanel.height > 0 ? (
              <View style={styles.queuePanel}>
                <QueuePanelList
                  document={document}
                  dispatch={(action) => {
                    dispatch(action);
                    // Its words go into the box, to be changed there. One with pictures stays (core `PICTURES_NOT_EDITED`).
                    if (action.type !== 'removeQueue' || action.edit !== true) return;
                    const edited = queueRows(document).find((prompt) => prompt.id === action.promptId);
                    if ((edited?.images?.length ?? 0) === 0) focusField();
                  }}
                  height={queuePanel.height}
                  bottomInset={insets.bottom}
                />
              </View>
            ) : null}
            <MenuSheet
              rows={menu?.kind === 'rows' ? menu.rows : moreRows}
              liveChat={moreTarget !== null}
              {...(menu?.kind === 'rows' && menu.title !== undefined ? { title: menu.title } : {})}
              onClose={closeMenu}
              onCommand={moreTarget ? runMoreCommand : runCommand}
              onDismissed={onMenuDismissed}
              onOpenSubmenu={(id) => {
                if (chat.machine === null || id !== 'coordinator') return;
                const summary = useInventoryStore.getState().inventoriesByMachineId[chat.machine.id]?.summary;
                const currentSession = summary?.sessions.find((entry) => entry.sessionId === sessionId) ?? null;
                if (currentSession === null || !currentSession.isCoordinator) return;
                prefetchCoordinatorPlaybook(chat.machine, currentSession.projectId);
                prefetchCoordinatorDetails(
                  chat.machine,
                  {
                    projectId: currentSession.projectId,
                    sessionId: currentSession.sessionId,
                    globalRef: currentSession.globalRef,
                  },
                  { includeStandingRules: true },
                );
              }}
              search={menu?.kind === 'rows' ? (menu.search ?? null) : null}
              {...(menu?.kind === 'rows' && menu.pasteImage === true
                ? { header: <PasteImageRow onImage={attachPastedImage} /> }
                : {})}
            />
            <ModelMenuSheet
              menu={obj(document?.modelMenu)}
              visible={menu?.kind === 'model'}
              ownProvider={str(document?.modelMenuContext, 'provider')}
              onClose={closeMenu}
              dispatch={dispatch}
              mode={sheetMode}
            />
            <ContextEditorSheet editor={obj(document?.contextEditor)} dispatch={dispatch} />
          </>
        );
      }}
    </KeyboardLiftedView>
  );
}

/** Masked attach error card: only calls `useWasmMaskedText` while an error is actually shown. */
function AttachErrorCard({ error, onDismiss }: { error: string; onDismiss: () => void }) {
  const P = useTranscriptTheme();
  // Broadcast mode: an attach error can name a path with the computer's user in it.
  const shown = useWasmMaskedText(error);
  return (
    <DictationCard
      icon="alert-circle"
      hue={toneLook('error', P.light).hue}
      title="Couldn't attach"
      text={shown}
      onDismiss={onDismiss}
      dismissLabel="Dismiss"
    />
  );
}

/** Copy Report (gx-chat-core `extras/report.rs`): the report goes to the clipboard, then Send Bug / Feedback opens. */
function CopyReportPill({ onPress }: { onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Copy Report"
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [styles.reportPill, pressed ? styles.controlPressed : null]}
    >
      <CardGlyph name="copy" size={14} color={NOT_READY_TINT} />
      <Text style={styles.reportPillLabel}>Copy Report</Text>
    </Pressable>
  );
}

function ToolbarButton({
  glyph,
  label,
  onPress,
  onLongPress,
  pressed = false,
  badge = null,
  disabled = false,
  tint = null,
  dimmed = false,
}: {
  glyph: GlyphName;
  label: string;
  onPress: () => void;
  onLongPress?: () => void;
  pressed?: boolean;
  /** Text badge (the stash count), `''` for a presence dot, null for none. */
  badge?: string | null;
  disabled?: boolean;
  /** A glyph colour that carries meaning (the Terminal View button's readiness light). */
  tint?: string | null;
  /** Greyed but still pressed: Dictate can't transcribe yet, and a press says why. */
  dimmed?: boolean;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: pressed, disabled }}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      {...(onLongPress !== undefined ? { onLongPress } : {})}
      style={({ pressed: touching }) => [
        styles.control,
        pressed || touching ? styles.controlFilledPressed : styles.controlFilled,
      ]}
    >
      <View style={dimmed ? styles.dimmed : null}>
        <Glyph name={glyph} size={18} color={tint ?? (pressed ? P.controlPrimary : P.primary)} />
      </View>
      {badge !== null ? (
        <View style={badge.length === 0 ? styles.dot : styles.badge}>
          {badge.length > 0 ? <Text style={styles.badgeText}>{badge}</Text> : null}
        </View>
      ) : null}
    </Pressable>
  );
}

const useStyles = themedStyles((P) => ({
  root: { gap: ROOT_GAP, paddingHorizontal: 10, paddingTop: ROOT_TOP, backgroundColor: 'transparent' },
  /** The rows on top of the box: as wide as the root and up to its top, so a card's round ✕ on its corner isn't cut. */
  above: { flexGrow: 0, flexShrink: 0, marginHorizontal: -10, marginTop: -ROOT_TOP },
  aboveRows: { gap: ROOT_GAP, paddingHorizontal: 10, paddingTop: ROOT_TOP },
  head: { flexGrow: 0, flexShrink: 0, marginTop: -HEAD_TOP },
  headRows: { gap: LIST_GAP, paddingTop: HEAD_TOP },
  gone: { display: 'none' },
  error: { color: P.error, fontSize: 13, paddingHorizontal: 8 },
  /** The box: the Inbox's width (12 from each side, the root's 10 and 2) and corners. */
  dock: {
    marginHorizontal: 2,
    borderWidth: CARD_BORDER,
    borderColor: 'transparent',
    borderRadius: GhostexUiScale.chat,
    overflow: 'hidden',
  },
  dockFocused: { borderColor: P.ring },
  queuePanel: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  card: { overflow: 'hidden' },
  statusLine: { paddingHorizontal: 10, paddingBottom: 4 },
  /** The box's content under the strip. */
  cardBody: {
    paddingHorizontal: CARD_PADDING,
    paddingTop: 10,
    paddingBottom: 8,
    gap: LIST_GAP,
  },
  /**
   * CDXC:SessionChat 2026-12-25 DECISION: User, of the computer's chat box: "Why is the scroll bar in the wrong spot here? It used to be always on the very right. Now it's being pushed. This is wrong." The field reaches the box's right edge, where the iPhone draws its scroll bar, and nothing ever stands beside it: its text ends in its own right padding (`rightRoom`). SEE-ALSO: `SCROLLBAR_EDGE` in apps/desktop/src/app/native_chat/composer_rows.rs.
   */
  editorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: FOOTER_GAP, marginRight: -CARD_PADDING },
  oneRowEditor: {
    alignItems: 'center',
    minHeight: ONE_ROW_HEIGHT,
    marginLeft: ONE_ROW_LEFT,
    marginRight: ONE_ROW_RIGHT,
  },
  // Up into the text's row (`cardBody`'s gap is 6).
  oneRowFooter: { height: ONE_ROW_HEIGHT, marginTop: -(ONE_ROW_HEIGHT + 6) },
  expandPlace: { width: CONTROL_WIDTH },
  grow: { flex: 1, minWidth: 0 },
  /** Pulled up to 4pt under the text (`CONTROLS_GAP` in `composer_rows.rs`), so two rows stay as low as they can. */
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: FOOTER_GAP, marginTop: -2 },
  /*
   * CDXC:SessionChat 2026-11-12 DECISION:
   * User, with layout A: "less space left of the model pill so it matches the space right of the send button". The
   * pills keep their pressed-fill padding, and the row reaches that far past the card's 14pt inset
   * (`optionPillsLeadIn`, set inline), so the leading pill's mark starts 14pt from the box's edge, as Send ends 14pt
   * from the other one.
   */
  options: { flexShrink: 1, minWidth: 0, flexDirection: 'row' },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: ACTION_GAP, marginLeft: 'auto' },
  control: {
    width: CONTROL_WIDTH,
    height: CONTROL_WIDTH,
    borderRadius: CONTROL_WIDTH / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlPressed: { backgroundColor: P.border },
  controlFilled: { backgroundColor: P.neutralFill },
  controlFilledPressed: { backgroundColor: P.neutralFillPressed },
  dimmed: { opacity: 0.38 },
  reportPill: {
    height: CONTROL_WIDTH,
    paddingHorizontal: 10,
    borderRadius: CONTROL_WIDTH / 2,
    borderWidth: 1,
    borderColor: P.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  reportPillLabel: { color: NOT_READY_TINT, fontSize: 12 },
  dot: { position: 'absolute', top: 3, right: 3, width: 6, height: 6, borderRadius: 3, backgroundColor: P.foreground },
  badge: {
    position: 'absolute',
    top: 0,
    right: 0,
    minWidth: 14,
    height: 14,
    borderRadius: 7,
    paddingHorizontal: 3,
    backgroundColor: P.foreground,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: P.background, fontSize: 11, lineHeight: 11, fontWeight: '600' },
  /** No size of its own and clipped, so what is measured in it never moves the box. */
  measure: { position: 'absolute', left: 0, top: 0, width: 0, height: 0, opacity: 0, overflow: 'hidden' },
  /** The field's own text (`ComposerInput`). */
  measureText: { position: 'absolute', color: P.foreground, fontSize: 15, lineHeight: 21 },
  measurePills: { position: 'absolute', left: 0, top: 0, width: 'auto', flexDirection: 'row' },
}));
