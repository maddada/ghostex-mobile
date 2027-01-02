/**
 * A chat in the Sessions page's project list, under both tops of the page (Settings › Sessions, `sessionsPageTop`): its
 * icon, its name, and at the right end its status dot or its age. What it draws follows the same rules as `SessionRow`,
 * which the Unified sidebar and the GBots keep: this row only places it more calmly.
 *
 * CDXC:Sessions 2026-12-27 DECISION: Every chat is always exactly one line. The user: "I don't like when they are up to
 * two sometimes and sometimes they are one", and between always two and always one they picked "Always one line". So
 * nothing may add a line to a row: a name that does not fit ends in "…", and a long press shows it whole.
 *
 * CDXC:Sessions 2026-12-28 DECISION: The user, with a picture of the list from before the calmer one: "please make the
 * sessions list part look like this from the old one just bit more space between sessions and no machine icon on the
 * lines", and "please dont show the link ids on the session list items at all". So names are large and light again and
 * never turn semibold for an unseen answer, a coordinator's arrow stands before its name, and neither a computer's nor a
 * box's icon nor a link, a pull request's number included, stands on a row. This supersedes, for this list, the names
 * in normal weight and the mark of another computer (both 2026-12-27). "we should show the machine for each session and
 * full name when i hold on it": the menu's top has both (screens/sessions-screen/SessionsScreenOverlays.tsx).
 */

import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, I18nManager, Pressable, StyleSheet, Text, View, type ViewInstance } from 'react-native';
import Reanimated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { AGENT_ICONS } from '../../assets/agentIcons.generated';
import { useWasmMaskedText } from '../../broadcast/wasmMask';
import { GHOSTEX_AI_STATUS_WORDS, type GhostexAiStatus } from '../../contract/ghostexAiElsewhere';
import { CHIEF_LABEL } from '../../contract/chief';
import { isWorker, showsWorkerWorkingDot } from '../../contract/coordinatorTree';
import { gbotChatSign } from '../../contract/gbots';
import { resolveGitHostProvider } from '../../contract/gitProvider';
import type { SessionItem } from '../../contract/grouping';
import {
  agentIconColor,
  hasQuestion,
  resolveAgentArtId,
  type GhostexCustomSessionTags,
} from '../../contract/mobileSummary';
import { resolveSessionTag } from '../../contract/sessionTags';
import { SessionCopy } from '../../copy';
import { SessionsPageCopy } from '../../copy/sessionsPage';
import { useRowOpen } from '../../inventory/openPanes';
import { useComputerTabIcon } from '../../machines/computerIcons';
import { PLAIN_COMPUTER } from '../../machines/computerLook';
import { useSettingsStore } from '../../settings/store';
import { mixHexColors, SidebarPalette } from '../../theme/palette';
import { useReduceMotion } from '../common/reduceMotion';
import { useAway, useAwayOpacity, useAwayValue } from './AwayMark';
import { ComputerIconGlyph } from './ComputerIconGlyph';
import type { MenuAnchor } from './ContextMenu';
import { crewTint } from './CoordinatorBadgeView';
import {
  ChevronRightGlyph,
  ClockGlyph,
  CoordinatorGlyph,
  CrewGlyph,
  CrownGlyph,
  FlowerGlyph,
  HeadsetGlyph,
  PencilGlyph,
} from './icons';
import { FOLD_MOTION } from '../common/fold/motion';
import MergedPrSheet from './MergedPrSheet';
import { OPEN_DOT_SIZE, OpenDot } from './OpenDot';
import { sameSessionItem } from './projectListRows';
import { ds, inkStyleSheets, inkWash, STATUS_DOT_SIZE, useSidebarInk } from './rows';
import { looksAsleep, useCompletionFlash, useRenameShake, useRowLabelClock } from './SessionRow';
import {
  isAwaitingApproval,
  quotaBadgeAccessibilityLabel,
  quotaCountdownBadge,
  sessionRowIndicator,
  rowClockKind,
  shownFoldedStatus,
  timerTrailingLabel,
  unsentDotLabel,
} from './sessionStatus';
import StatusDotStack, { GhostexAiDot } from './StatusDotStack';
import { useShortSessionId } from './ShortSessionId';
import { ChipGlyph, type WorkChipActions } from './WorkChips';

/** The list's side margin, where a project's arrow stands. */
export const LIST_MARGIN = 16;
/** The arrow of a project, a group or a coordinator. */
export const LIST_ARROW = 16;
export const LIST_ICON = 20;
/** Between an arrow, an icon and the words beside them. */
export const LIST_GAP = 8;
/** Where a project's own rows start: one step in from its icon, so they read as its rows. */
export const LIST_EDGE = LIST_MARGIN + LIST_ARROW + LIST_GAP + LIST_GAP;
/** How far a thread stands in from its coordinator, and a group's chats from the group. */
export const LIST_STEP = LIST_ICON + LIST_GAP;
/** Threads of threads stop moving in here, so a name keeps its room. */
const DEEPEST = 3;
/** The minimum height of a row. */
export const CHAT_ROW_HEIGHT = 50;
const ROW_PADDING = 10;

export type ChatRowProps = {
  item: SessionItem;
  /** On Ghostex AI's one row: another computer's dot, in place of its own (contract/ghostexAiElsewhere.ts). */
  elsewhere?: GhostexAiStatus | null;
  /** The chat that is open. */
  active: boolean;
  /** The computer whose list this is; the chat itself may run on another one (`item.machineId`). */
  listMachineId: string;
  /** Where its icon starts, from the screen's side. */
  edge: number;
  /** The page's own colour, which overlapping status dots are ringed in. */
  surface: string;
  customSessionTags?: GhostexCustomSessionTags;
  dimSleeping: boolean;
  voiceCall: boolean;
  /** Its computer can answer a merged PR's Clean up / Keep offer. */
  answersOffers: boolean;
  /** Stable over the list's life, so a draw of the page does not draw every row again. */
  actions: ChatRowActions;
};

export type ChatRowActions = {
  open: (item: SessionItem) => void;
  menu: (item: SessionItem, anchor: MenuAnchor) => void;
  /** `listMachineId`: the computer whose list this is, which keeps the folds of every computer's chats in it. */
  toggleThreads: (item: SessionItem, listMachineId: string) => void;
  work: (item: SessionItem) => WorkChipActions | undefined;
};

/** "5m", "3h", "6d". */
function shortAge(atIso: string, nowMs: number): string | null {
  const at = Date.parse(atIso);
  if (Number.isNaN(at)) return null;
  const minutes = Math.floor(Math.max(0, nowMs - at) / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)}m`;
  return minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
}

/** The arrow of whatever folds: it points at the words beside it while closed, and turns down as it opens. */
export function FoldArrow({ collapsed }: { collapsed: boolean }) {
  const ink = useSidebarInk();
  const reduceMotion = useReduceMotion();
  const turn = useSharedValue(collapsed ? 0 : 1);
  const drawn = useRef(collapsed);
  useEffect(() => {
    if (drawn.current === collapsed) return;
    drawn.current = collapsed;
    const to = collapsed ? 0 : 1;
    turn.value = reduceMotion ? to : withTiming(to, FOLD_MOTION);
  }, [collapsed, reduceMotion, turn]);
  const turned = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value * 90}deg` }] }));
  return (
    <View style={I18nManager.isRTL ? styles.mirrored : null}>
      <Reanimated.View style={turned}>
        <ChevronRightGlyph size={LIST_ARROW} color={ink.muted} />
      </Reanimated.View>
    </View>
  );
}

const DOT_COLOR = {
  approval: SidebarPalette.ROW_APPROVAL,
  failed: SidebarPalette.ROW_FAILED,
  working: SidebarPalette.ROW_WORKING,
  attention: SidebarPalette.ROW_ATTENTION,
  backgroundWork: SidebarPalette.ROW_BACKGROUND_WORK,
} as const;

function ChatRow(props: ChatRowProps) {
  const { item, active, listMachineId, edge, surface, dimSleeping, voiceCall, answersOffers, actions } = props;
  const { session, capabilities, nesting, machineId } = item;
  const rowRef = useRef<ViewInstance | null>(null);
  const openOnComputer = useRowOpen(machineId, session.sessionId, nesting?.collapsed === true);
  const ink = useSidebarInk();
  const inkStyle = inkStyles(ink);
  const nowMs = useRowLabelClock(session);
  const unsentLabel = unsentDotLabel(session);
  const flash = useCompletionFlash(session);
  const away = useAway(machineId);
  const awayOpacity = useAwayOpacity(away);
  const awayValue = useAwayValue(machineId, away);
  const elsewhere = props.elsewhere ?? null;
  const spokenValue =
    elsewhere === null
      ? awayValue
      : {
          text: [`${GHOSTEX_AI_STATUS_WORDS[elsewhere]} on another computer`, awayValue?.text]
            .filter(Boolean)
            .join(', '),
        };
  const opacity = useMemo(() => Animated.multiply(flash, awayOpacity), [flash, awayOpacity]);
  const shake = useRenameShake(session);
  const showAge = useSettingsStore((state) => state.settings.sessionsShowLastActive);
  const gbotSign = gbotChatSign(session);
  const showAgentIcon = useSettingsStore((state) => state.settings.sessionsShowAgentIcons);
  const boldCoordinator = useSettingsStore((state) => state.settings.sessionsBoldCoordinatorTitle);

  // The status, by SessionRow's rules: a worker shows only that it works, its coordinator says what needs the user.
  const quiet = isWorker(session) || session.muted === true;
  const working = !session.muted && showsWorkerWorkingDot(session);
  const approval = !quiet && isAwaitingApproval(session);
  const folded = quiet ? undefined : shownFoldedStatus(session, nesting?.foldedStatus ?? nesting?.teamStatus);
  const question =
    !quiet &&
    !approval &&
    folded === undefined &&
    hasQuestion(session.pendingQuestionCount, capabilities.awaitingAnswer && session.awaitingAnswer);
  const indicator = working
    ? 'working'
    : quiet || question || folded !== undefined
      ? null
      : sessionRowIndicator(session);
  const quota = !quiet && !question && !approval && folded === undefined ? quotaCountdownBadge(session, nowMs) : null;

  const look = useComputerTabIcon(machineId) ?? PLAIN_COMPUTER;
  /** What the row reads in place of its chat's title. */
  const fixedName = item.chiefRow === true ? CHIEF_LABEL : item.machineFold?.machineLabel;
  // The row under a GBot's name is what it said last, as on the desktop (native_sidebar/gbots_rows.rs `bot_line`).
  const said = session.gbotsChat?.main === true ? session.gbotsChat.lastMessage?.text.trim() : undefined;
  const name =
    fixedName ??
    (said || undefined) ??
    (session.displayTitle.length > 0 ? session.displayTitle : SessionCopy.fallbackTitle);
  const merged =
    !session.linksHidden &&
    session.work?.offerCleanup === true &&
    nesting?.cleanupInBanner !== true &&
    answersOffers;

  const timer = timerTrailingLabel(session, nowMs);
  const clock = rowClockKind(session);
  const idle =
    !question && !approval && indicator === null && folded === undefined && quota === null && timer === null;
  const age = idle && showAge ? shortAge(session.lastInteractionAt, nowMs) : null;
  const maskedName = useWasmMaskedText(name);
  // Ghostex AI's name and a computer's own name stay real.
  const shownName = fixedName === undefined ? maskedName : name;
  const id = useShortSessionId(item.chiefRow === true ? '' : session.sessionId, ink);

  const tag = resolveSessionTag(session, props.customSessionTags);
  const iconId = resolveAgentArtId(session.agentIcon, session.agentName.length > 0 ? session.agentName : session.agent);
  const AgentIcon = AGENT_ICONS[iconId] ?? AGENT_ICONS.terminal;
  const draft =
    clock === null &&
    !(tag?.Icon !== undefined && tag.color !== null) &&
    session.isDraft === true &&
    iconId !== 'browser';
  const asleep = looksAsleep(session);
  const lead: ReactNode =
    item.chiefRow === true ? (
      <FlowerGlyph size={LIST_ICON} color={ink.muted} />
    ) : item.machineFold !== undefined ? (
      <ComputerIconGlyph look={look} size={17} color={ink.muted} />
    ) : clock !== null ? (
      <ClockGlyph
        size={20}
        color={
          clock === 'delayedSend' ? SidebarPalette.ROW_DELAYED_SEND_CLOCK : SidebarPalette.ROW_CLOSE_AFTER_DONE_CLOCK
        }
      />
    ) : tag?.Icon !== undefined && tag.color !== null ? (
      <tag.Icon size={18} color={tag.color} strokeWidth={1.9} />
    ) : draft ? (
      <PencilGlyph size={18} color={ink.muted} />
    ) : session.isCoordinator && nesting?.containsActive === true ? (
      <View style={[styles.ring, { borderColor: ink.activeRing }]} />
    ) : gbotSign === 'byGhostexAi' ? (
      <View accessible accessibilityLabel="Opened by Ghostex AI">
        <FlowerGlyph size={LIST_ICON} color={ink.muted} />
      </View>
    ) : session.isCoordinator && session.isChief ? (
      <CrownGlyph size={17} color={ink.crown} />
    ) : session.isCoordinator && gbotSign === undefined ? (
      <CoordinatorGlyph size={19} color={session.isMainCoordinator ? ink.mainCrown : ink.crown} />
    ) : showAgentIcon ? (
      <AgentIcon size={17} color={agentIconColor(iconId, ink.light, ink.text)} />
    ) : null;

  const [sheet, setSheet] = useState(false);
  // Mounted from the first open on, so the sheet still slides away when the answer takes the offer away.
  const [sheetUsed, setSheetUsed] = useState(false);
  const prNumber = session.work?.pullRequestNumber ?? null;
  const provider = resolveGitHostProvider({
    provider: session.work?.pullRequestProvider,
    prUrl: session.work?.pullRequestUrl,
  });
  const answer = (choice: 'cleanUp' | 'keep'): void => {
    actions.work(item)?.answerCleanup(choice);
    setSheet(false);
  };

  const status =
    elsewhere !== null ? (
      <GhostexAiDot status={elsewhere} size={ds(STATUS_DOT_SIZE)} />
    ) : folded !== undefined ? (
      <View style={styles.stack}>
        <StatusDotStack
          questionCount={folded.question ? 1 : 0}
          workingCount={folded.working ? 1 : 0}
          attentionCount={folded.attention ? 1 : 0}
          backgroundWorkCount={folded.backgroundWork ? 1 : 0}
          approvalCount={folded.approval ? 1 : 0}
          ringColor={surface}
        />
      </View>
    ) : question && (session.activity === 'working' || session.activity === 'attention') ? (
      <View style={styles.stack}>
        <StatusDotStack
          questionCount={1}
          workingCount={session.activity === 'working' ? 1 : 0}
          attentionCount={session.activity === 'attention' ? 1 : 0}
          backgroundWorkCount={0}
          ringColor={surface}
        />
      </View>
    ) : question || indicator !== null ? (
      <View
        style={[
          styles.dot,
          indicator === 'news'
            ? { borderWidth: 1.5, borderColor: SidebarPalette.ROW_ATTENTION }
            : { backgroundColor: indicator === null ? SidebarPalette.ROW_QUESTION : DOT_COLOR[indicator] },
        ]}
      />
    ) : null;

  const amber = ink.light ? '#B45309' : '#FBBF24';
  const threads = nesting?.threadCount ?? 0;
  const folds = threads > 0;
  // Its threads at work or waiting, in their colour; at rest the arrow says enough.
  const badge = item.coordinatorBadge?.tone === 'idle' ? undefined : item.coordinatorBadge;
  /** What stands at the row's right, before its status. */
  const marks = (
    <>
      {merged ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={SessionCopy.mergedPrTitle(prNumber, provider)}
          accessibilityHint={SessionCopy.mergedPrBadgeHint}
          hitSlop={{ top: 16, bottom: 16, left: 14, right: 12 }}
          onPress={(event) => {
            event.stopPropagation();
            setSheetUsed(true);
            setSheet(true);
          }}
        >
          <ChipGlyph glyph="merged" color={SidebarPalette.WORK_MERGED} size={16} />
        </Pressable>
      ) : null}
      {voiceCall ? (
        <View accessible accessibilityLabel="Voice call about this session">
          <HeadsetGlyph size={15} color={SidebarPalette.WORK_OPEN} />
        </View>
      ) : null}
      {badge !== undefined ? (
        <View style={styles.pair}>
          <CrewGlyph size={14} color={crewTint(badge.tone)} />
          {badge.count > 0 ? <Text style={[styles.small, { color: crewTint(badge.tone) }]}>{badge.count}</Text> : null}
        </View>
      ) : null}
    </>
  );
  const depth = Math.min(nesting?.depth ?? 0, DEEPEST);
  const indent = edge + depth * LIST_STEP;
  const nameText = (
    <Animated.Text
      style={[
        styles.name,
        boldCoordinator && session.isCoordinator ? styles.nameBold : null,
        active || session.isCoordinator ? inkStyle.nameStrong : depth > 0 ? inkStyle.nameThread : inkStyle.name,
        {
          transform: [{ translateX: shake }],
        },
      ]}
      numberOfLines={1}
      ellipsizeMode="tail"
    >
      {shownName}
    </Animated.Text>
  );
  const openMenu = (): void =>
    rowRef.current?.measureInWindow((x, y, width, height) => actions.menu(item, { x, y, width, height }));
  return (
    <Animated.View style={{ opacity: dimSleeping && asleep ? 0.5 : opacity }}>
      <Pressable
        // Android keeps the last spoken words when label and value go away; a new view starts without any.
        key={spokenValue === undefined ? 'plain' : 'spoken'}
        ref={rowRef}
        accessibilityRole="button"
        // On Android a value alone would take the place of the words in the row.
        accessibilityLabel={spokenValue === undefined ? undefined : id ? `${shownName}, ${id.spoken}` : shownName}
        accessibilityValue={spokenValue}
        onPress={() => actions.open(item)}
        onLongPress={openMenu}
        style={({ pressed }) => [
          styles.row,
          { paddingLeft: indent },
          active ? inkStyle.active : pressed ? inkStyle.pressed : null,
        ]}
      >
        {/* Beside the icons of the outermost rows, so a thread's dot stands under its coordinator's. */}
        {openOnComputer && !active ? (
          <OpenDot left={Math.max(LIST_GAP, edge - LIST_GAP) - OPEN_DOT_SIZE} middle={CHAT_ROW_HEIGHT / 2} />
        ) : null}
        {Array.from({ length: depth }, (_, level) => (
          <View
            key={level}
            pointerEvents="none"
            style={[styles.threadLine, inkStyle.threadLine, { left: edge + LIST_ICON / 2 + level * LIST_STEP }]}
          />
        ))}
        <View
          accessible={session.claudeCloud !== undefined}
          accessibilityLabel={session.claudeCloud !== undefined ? SessionCopy.claudeCloud : undefined}
          style={styles.lead}
        >
          <View
            style={
              active || clock !== null || tag !== undefined || session.isCoordinator
                ? null
                : asleep || draft
                  ? styles.leadAsleep
                  : styles.leadAwake
            }
          >
            {lead}
          </View>
          {session.sessionNote.length > 0 ? <View style={[styles.noteDot, { backgroundColor: ink.noteDot }]} /> : null}
          {unsentLabel !== null ? (
            <View
              accessible
              accessibilityLabel={unsentLabel}
              style={[styles.draftDot, { backgroundColor: ink.unsentDot }]}
            />
          ) : null}
        </View>
        {folds ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              nesting?.collapsed === true ? SessionsPageCopy.showThreads(threads) : SessionsPageCopy.hideThreads(threads)
            }
            accessibilityState={{ expanded: nesting?.collapsed !== true }}
            onPress={() => actions.toggleThreads(item, listMachineId)}
            onLongPress={openMenu}
            style={({ pressed }) => [styles.foldButton, pressed ? styles.foldPressed : null]}
          >
            <FoldArrow collapsed={nesting?.collapsed === true} />
          </Pressable>
        ) : null}
        {nameText}
        <View style={styles.end}>
          {marks}
          {id?.chip}
          {quota !== null ? (
            <View accessible accessibilityLabel={quotaBadgeAccessibilityLabel(quota)} style={styles.pair}>
              <ClockGlyph size={14} color={amber} />
              {quota.label !== null ? <Text style={[styles.small, { color: amber }]}>{quota.label}</Text> : null}
            </View>
          ) : null}
          {status}
          {timer !== null ? (
            <Text style={[styles.age, { color: ink.muted }]}>{timer}</Text>
          ) : status === null && age !== null ? (
            <Text style={[styles.age, { color: ink.muted }]}>{age}</Text>
          ) : null}
        </View>
      </Pressable>
      {sheetUsed ? (
        <MergedPrSheet
          visible={sheet && merged}
          prNumber={prNumber}
          prUrl={session.work?.pullRequestUrl ?? ''}
          prProvider={session.work?.pullRequestProvider ?? null}
          branch={(session.work?.branch ?? '').length > 0 ? (session.work?.branch ?? '') : (item.worktree ?? '')}
          onOpenPr={() => {
            const url = session.work?.pullRequestUrl ?? '';
            if (url.length > 0) actions.work(item)?.openLink(url);
            setSheet(false);
          }}
          onKeep={() => answer('keep')}
          onCleanUp={() => answer('cleanUp')}
          onClose={() => setSheet(false)}
          onClosed={() => {
            setSheet(false);
            setSheetUsed(false);
          }}
        />
      ) : null}
    </Animated.View>
  );
}

/** The list builds its items anew with every read of a computer, most of them saying what they said before. */
export default memo(ChatRow, (before, after) =>
  (Object.keys(after) as (keyof ChatRowProps)[]).every((key) =>
    key === 'item'
      ? sameSessionItem(before.item, after.item)
      : Object.is(before[key], after[key]),
  ),
);

const styles = StyleSheet.create({
  row: {
    minHeight: CHAT_ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: LIST_GAP,
    paddingRight: LIST_MARGIN,
    paddingVertical: ROW_PADDING,
  },
  mirrored: { transform: [{ scaleX: -1 }] },
  /**
   * The arrow's own place to tap, as high as the row and from the crown's left edge to the name (52 wide). It is this
   * size itself, over the crown and the gaps: a `hitSlop` would lose what reaches over the name to the row on Android.
   */
  foldButton: {
    alignSelf: 'stretch',
    minHeight: CHAT_ROW_HEIGHT,
    marginVertical: -ROW_PADDING,
    marginStart: -LIST_STEP,
    paddingStart: LIST_STEP,
    marginEnd: -LIST_GAP,
    paddingEnd: LIST_GAP,
    justifyContent: 'center',
  },
  foldPressed: { opacity: 0.5 },
  threadLine: { position: 'absolute', top: 0, bottom: 0, width: 1 },
  lead: { width: LIST_ICON, height: LIST_ICON, alignItems: 'center', justifyContent: 'center' },
  /** The user's 70% for an awake chat's icon and the 48% of a sleeping one (CDXC:Sidebar 2026-10-24, SessionRow.tsx). */
  leadAwake: { opacity: 0.7 },
  leadAsleep: { opacity: 0.48 },
  ring: { width: 11, height: 11, borderRadius: 6, borderWidth: 2 },
  noteDot: { position: 'absolute', left: -7, width: 5, height: 5, borderRadius: 3 },
  draftDot: {
    position: 'absolute',
    top: -2,
    right: -3,
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  /** The size and weight the list had before (SessionRow.tsx `title`). */
  name: { flex: 1, minWidth: 0, fontSize: ds(15.5), lineHeight: ds(20), fontWeight: '300' },
  nameBold: { fontWeight: '600' },
  small: { fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
  age: { fontSize: ds(13.55), lineHeight: ds(20), fontWeight: '300', fontVariant: ['tabular-nums'] },
  /** The stack's dots carry a ring of 1, which stands outside the list's edge. */
  stack: { marginRight: -ds(1) },
  dot: { width: ds(STATUS_DOT_SIZE), height: ds(STATUS_DOT_SIZE), borderRadius: ds(STATUS_DOT_SIZE) },
  pair: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  end: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 },
});

const inkStyles = inkStyleSheets((ink) =>
  StyleSheet.create({
    active: { backgroundColor: ink.selected },
    pressed: { backgroundColor: inkWash(ink, 0.06) },
    threadLine: { backgroundColor: ink.threadLine },
    name: { color: ink.text },
    nameStrong: { color: ink.selectedText },
    nameThread: { color: mixHexColors(ink.text, ink.muted, 55) },
  }),
);
