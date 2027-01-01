/**
 * The Inbox of every project (`inbox/list.ts`): what waits for the user in every chat on every computer, grouped by
 * project, with what an agent has stopped for on top (Urgent) and the suggestions at the end, the finished work folded
 * under a project's pings and what is snoozed or muted at the end. Drawn as the desktop's Inbox page (`apps/desktop/src/app/native_inbox/` in the
 * main repo; the user's decisions are there), with touch in place of its buttons: a tap opens the item and Catch up
 * goes on from it (`inbox/`), a long press on an item or a project opens what else can be done with it. An approval's
 * menu shows what it would allow above Allow and Deny. What takes all of a section's rows at once (`inbox/clearAll.ts`)
 * stands at the right of its heading: the one action a section has as a button, several of them under one ⋯.
 */

import { coreText } from '../i18n/coreText';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { useHeaderHeight } from '@react-navigation/elements';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Clipboard from 'expo-clipboard';
import { FlatList, Platform, Pressable, RefreshControl, StyleSheet, Text, View, type ViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ComputerIconGlyph } from '../components/sessions/ComputerIconGlyph';
import { useComputerLook } from '../machines/computerIcons';
import { inboxAnswerSignsIn } from '../accounts/relayedSignIn';
import { useWasmMaskedTexts } from '../broadcast/wasmMask';
import { AgentMark } from '../chat/native/cards/agentMark';
import { stepTargets, stepTexts } from '../chat/native/cards/PlainStep';
import { useAnswerGuard } from '../chat/native/cards/AnswerGuard';
import { useScreenGlassFills } from '../chat/native/transcript/glassFills';
import { answeredColor, RecommendedStar } from '../chat/native/cards/askCard';
import { Glyph, type GlyphName } from '../chat/native/cards/icons';
import { PageAnswersWaitingNotices } from '../chat/native/cards/PageAnswersWaiting';
import { useWaitingPages } from '../chat/native/cards/pageAnswers';
import { ageLabel } from '../chat/native/cards/questionAge';
import { MenuSheet } from '../chat/native/composer/MenuSheet';
import { FoldListFrame } from '../components/common/foldGap';
import { measureInWindow } from '../components/common/measureInWindow';
import { useLaptopFold } from '../components/common/verticalBar/laptopFold';
import { useScrollToBarEdges } from '../components/common/verticalBar/VerticalBarArea';
import ContextMenu, { type ContextMenuItem, type MenuAnchor } from '../components/sessions/ContextMenu';
import { ChevronDownGlyph, ChevronRightGlyph, DotsGlyph, FilterGlyph } from '../components/sessions/icons';
import { InboxCopy } from '../copy';
import { BellOffGlyph } from '../notifications/icons';
import { suggestionIcon } from '../chat/native/cards/InboxStatuses';
import { foldAll, foldAllLook, type FoldSection } from '../inbox/foldAll';
import { inboxMark } from '../inbox/mark';
import { inboxMenu, menuAnswer, onThisPhone } from '../inbox/menu';
import { runPageAction } from '../inbox/pageActions';
import { supportsShareLinks } from '../sharing/api';
import { canSendToClaude } from '../sharing/sendToClaude';
import { openInboxChat, openInboxItem, openInboxSender } from '../inbox/open';
import { ratingWords, repeatWords } from '../inbox/rating';
import { ageWidth, RatingMark, RepeatMark } from '../inbox/RatingMark';
import { restMark } from '../inbox/restMark';
import {
  canClearFinished,
  clearFinished,
  removeAnswers,
  sectionActions,
  suggestionActions,
  type SectionAction,
} from '../inbox/clearAll';
import {
  inboxItemKey,
  itemsOf,
  mainCount,
  needsReply,
  plainTitle,
  projectLines,
  suggestionsIn,
  urgentIn,
  type InboxEntry,
  type InboxItem,
  type InboxList,
  type InboxProject,
  type InboxSnoozed,
  suggestionDismiss,
  type InboxAnswer,
} from '../inbox/list';
import { snoozable, snoozeAll, snoozeAllRows } from '../inbox/snoozeAll';
import type { InboxPart } from '../inbox/run';
import {
  answeredOutside,
  answerInboxItem,
  leaveOutInboxProjects,
  muteInboxProject,
  rateSuggestion,
  refreshEveryInbox,
  useInbox,
} from '../inbox/store';
import {
  changeInboxRun,
  inboxRun,
  openInInboxRun,
  startInboxRun,
  stopInboxRun,
  useInboxRunStore,
  type InboxWrite,
} from '../inbox/runStore';
import { machineNameById, useMachinesStore } from '../machines/store';
import type { RootStackParamList } from '../navigation/types';
import { GhostexRadii, GhostexStrokeWidth, GhostexUiScale, SidebarPalette, colorWithOpacity } from '../theme/palette';
import { ScreenArtBackdrop, useHasScreenArtBackdrop } from '../theme/ScreenArtBackdrop';
import { readableSecondaryText } from '../theme/sidebarAppearance';
import { useAppearance, useAppearanceIsLight, type Appearance } from '../theme/useAppearance';
import { InboxCounts, InboxProjectIcon, SuggestionsTile, UrgentTile } from './inbox/parts';
import { approvalMenuItems } from './inbox/approvalMenuItems';
import StartSheet from './inbox/StartSheet';
import { useAppearanceHeader } from './settings/useAppearanceHeader';

type Props = NativeStackScreenProps<RootStackParamList, 'Inbox'>;

/** How often the rows' "5m" moves on while the list is on screen. */
const CLOCK_TICK_MS = 30_000;

type Entry =
  | { type: 'urgent' | 'suggestions'; key: string; count: number; folded: boolean }
  | { type: 'project'; key: string; project: InboxProject; pings: number; folded: boolean }
  | { type: 'item'; key: string; project: InboxProject; item: InboxItem; named: boolean }
  | { type: 'fold'; key: string; label: string; icon: GlyphName; finished: InboxProject | null; open: boolean }
  | { type: 'snoozed'; key: string; project: InboxProject; item: InboxSnoozed }
  | { type: 'muted'; key: string; project: InboxProject }
  | { type: 'line'; key: string };

/** The rows of a page's own menu that this list runs itself. */
const PAGE_ICONS: Partial<Record<string, GlyphName>> = {
  takeBack: 'arrow-back-up',
  putBack: 'circle-check',
  shareLink: 'link',
  star: 'star-outline',
  exportPage: 'file-down',
  sendToClaude: 'send',
  importAnswers: 'file-up',
};

/** What `more` holds while an item's menu shows its ratings. */
const RATING = 'rating';

type Menu =
  | { kind: 'projects'; frame: MenuAnchor }
  | { kind: 'all'; frame: MenuAnchor }
  | { kind: 'suggestions'; frame: MenuAnchor }
  | { kind: 'project'; project: InboxProject; frame: MenuAnchor }
  | { kind: 'item'; project: InboxProject; item: InboxItem; frame: MenuAnchor };

/** What stands under a project's own heading: its pings, without those in Urgent on top, and what is to review. */
function projectEntries(inbox: InboxList, project: InboxProject): InboxEntry[] {
  const led = urgentIn(inbox).length > 0;
  const pings = led ? project.pings.filter((item) => !item.urgent) : project.pings;
  return [...pings, ...project.review].map((item) => ({ project, item }));
}

/** The list as rows; `flipped` holds the folds that are not as they start (projects open, the rest folded). */
function entriesOf(inbox: InboxList, flipped: ReadonlySet<string>): Entry[] {
  const entries: Entry[] = [];
  const rows = (project: InboxProject, items: readonly InboxItem[], named = false): void => {
    for (const item of items) {
      entries.push({ type: 'item', key: inboxItemKey(project.machineId, item), project, item, named });
    }
  };
  const urgent = urgentIn(inbox);
  if (urgent.length > 0) {
    const folded = flipped.has('urgent');
    entries.push({ type: 'urgent', key: 'urgent', count: urgent.length, folded });
    if (!folded) for (const { project, item } of urgent) rows(project, [item], true);
  }
  for (const project of inbox.shown) {
    // What is urgent stands in the group on top.
    const pings = urgent.length > 0 ? project.pings.filter((item) => !item.urgent) : project.pings;
    if (pings.length + project.review.length + project.finished.length === 0) continue;
    if (entries.length > 0) entries.push({ type: 'line', key: `line:${project.key}` });
    const folded = flipped.has(project.key);
    entries.push({ type: 'project', key: project.key, project, pings: pings.filter(needsReply).length, folded });
    if (folded) continue;
    rows(project, pings);
    // Never folded away with the finished work.
    rows(project, project.review);
    if (project.finished.length === 0) continue;
    const key = `finished:${project.key}`;
    const open = flipped.has(key);
    const label = InboxCopy.finished(project.finished.length);
    entries.push({ type: 'fold', key, label, icon: 'circle-check', finished: project, open });
    if (open) rows(project, project.finished);
  }
  const suggestions = suggestionsIn(inbox);
  if (suggestions.length > 0) {
    if (entries.length > 0) entries.push({ type: 'line', key: 'line:suggestions' });
    const folded = flipped.has('suggestions');
    entries.push({ type: 'suggestions', key: 'suggestions', count: suggestions.length, folded });
    if (!folded) for (const { project, item } of suggestions) rows(project, [item], true);
  }
  const snoozed = inbox.projects
    .filter((project) => !project.muted && !project.leftOut)
    .flatMap((project) => project.snoozed.map((item) => ({ project, item })));
  const muted = projectLines(inbox.projects.filter((project) => project.muted));
  if (snoozed.length + muted.length > 0) entries.push({ type: 'line', key: 'line:foot' });
  if (snoozed.length > 0) {
    const open = flipped.has('snoozed');
    const label = InboxCopy.snoozed(snoozed.length);
    entries.push({ type: 'fold', key: 'snoozed', label, icon: 'clock', finished: null, open });
    if (open) {
      for (const { project, item } of snoozed) {
        entries.push({ type: 'snoozed', key: `snoozed:${inboxItemKey(project.machineId, item)}`, project, item });
      }
    }
  }
  if (muted.length > 0) {
    const open = flipped.has('muted');
    const label = InboxCopy.muted(muted.length);
    entries.push({ type: 'fold', key: 'muted', label, icon: 'alarm-off', finished: null, open });
    if (open) for (const [project] of muted) entries.push({ type: 'muted', key: `muted:${project!.key}`, project: project! });
  }
  return entries;
}

/** The sections as the list shows them now; what finished in a project folds on its own. */
function foldSections(entries: readonly Entry[]): FoldSection[] {
  return entries.flatMap((entry): FoldSection[] => {
    if (entry.type === 'fold') return entry.finished === null ? [{ key: entry.key, open: entry.open }] : [];
    if (entry.type === 'urgent' || entry.type === 'suggestions' || entry.type === 'project') {
      return [{ key: entry.key, open: !entry.folded }];
    }
    return [];
  });
}

function SmallButton({
  label,
  appearance,
  onPress,
  children,
  testID,
}: {
  label: string;
  appearance: Appearance;
  onPress: () => void;
  children?: ReactNode;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={{ top: 8, bottom: 8 }}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          borderColor: colorWithOpacity(appearance.foreground, 12),
          backgroundColor: colorWithOpacity(appearance.foreground, pressed ? 16 : 8),
        },
      ]}
    >
      {children}
      <Text numberOfLines={1} style={[styles.buttonText, { color: appearance.foreground }]}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A round button at the end of a heading, wide enough for a thumb. */
function IconButton({
  label,
  appearance,
  onPress,
  children,
  testID,
}: {
  label: string;
  appearance: Appearance;
  onPress: (frame: MenuAnchor) => void;
  children: ReactNode;
  testID?: string;
}) {
  const ref = useRef<ViewInstance | null>(null);
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      onPress={() => measureInWindow(ref, onPress)}
      style={({ pressed }) => [
        styles.iconButton,
        pressed && { backgroundColor: colorWithOpacity(appearance.foreground, 12) },
      ]}
    >
      {children}
    </Pressable>
  );
}

/** A row that opens a menu where it stands when held. */
function HeldRow({
  label,
  hint,
  expanded,
  style,
  onPress,
  onHold,
  pressOpensMenu = false,
  pressedFill,
  children,
}: {
  label: string;
  hint?: string;
  expanded?: boolean;
  style: object;
  onPress: () => void;
  onHold: (frame: MenuAnchor) => void;
  /** A tap does what holding does: the row has nothing else to open. */
  pressOpensMenu?: boolean;
  pressedFill: string;
  children: ReactNode;
}) {
  const ref = useRef<ViewInstance | null>(null);
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      onPress={pressOpensMenu ? () => measureInWindow(ref, onHold) : onPress}
      onLongPress={() => measureInWindow(ref, onHold)}
      style={({ pressed }) => [style, pressed && { backgroundColor: pressedFill }]}
    >
      {children}
    </Pressable>
  );
}

/**
 * A suggestion's Queue it and Dismiss at its row's end, as in the chat's Inbox (chat/native/cards/InboxStatuses.tsx).
 *
 * CDXC:Inbox 2026-12-26 DECISION: User: "i dont want queue it as a word button it should be icon button always pls and
 * dismiss also should be there" (main repo, apps/desktop/src/app/native_chat/suggestion_queue.rs).
 */
function SuggestionButtons({
  project,
  item,
  title,
  chat,
  onComment,
  appearance,
}: {
  project: InboxProject;
  item: InboxItem;
  title: string;
  /** Its chat's name, which has the queue it goes to. */
  chat: string;
  /** Opens its card with the box for the words that go with it. */
  onComment: () => void;
  appearance: Appearance;
}) {
  const queue = item.busy ? undefined : item.answers?.find((answer) => answer.queues === true);
  if (queue === undefined) return null;
  const dismiss = suggestionDismiss(item);
  const button = (icon: GlyphName, label: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${title}`}
      hitSlop={{ top: 6, bottom: 6 }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.rowButton,
        { backgroundColor: pressed ? appearance.neutralFillPressed : appearance.neutralFill },
      ]}
    >
      <Glyph name={icon} size={16} color={appearance.foreground} />
    </Pressable>
  );
  const answer = ({ label, command }: InboxAnswer, undo: string) => (): void =>
    void answerInboxItem(project, item, command, label, `${undo}: ${title}`);
  return (
    <View style={styles.rowButtons}>
      {button('playlist-add', queue.label, answer(queue, InboxCopy.queuedIn(chat)))}
      {item.pause === null
        ? null
        : button('player-pause', item.pause.label, answer(item.pause, InboxCopy.queuedIn(chat)))}
      {item.comment === null ? null : button('message-plus', InboxCopy.replyAndHandle, onComment)}
      {dismiss === undefined ? null : button('x', dismiss.label, answer(dismiss, InboxCopy.dismissed))}
    </View>
  );
}

/** The computer's own icon before its name, as the desktop's Inbox draws it. */
function InboxComputerIcon({ machineId, color }: { machineId: string; color: string }) {
  return <ComputerIconGlyph look={useComputerLook(machineId)} size={13} color={color} />;
}

export default function InboxScreen({ navigation }: Props) {
  const light = useAppearanceIsLight();
  const overArt = useHasScreenArtBackdrop(light);
  const page = useAppearanceHeader({ overArt });
  const appearance = useAppearance();
  const headerHeight = useHeaderHeight();
  const edges = useScrollToBarEdges(styles.content);
  const laptopFold = useLaptopFold();
  const inbox = useInbox();
  const machines = useMachinesStore((state) => state.machines);
  const severalComputers = machines.length > 1;
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  const [menu, setMenu] = useState<Menu | null>(null);
  const [snoozing, setSnoozing] = useState<InboxEntry | null>(null);
  const snoozeNext = useRef<InboxEntry | null>(null);
  /** What Snooze all's sheet is open over. */
  const [snoozingAll, setSnoozingAll] = useState<InboxEntry[] | null>(null);
  /** What waits for the menu to be gone, on an iPhone. */
  const afterMenu = useRef<(() => void) | null>(null);
  /** The item whose menu shows More's rows. */
  const [more, setMore] = useState<string | null>(null);
  const [pulling, setPulling] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const projectsButton = useRef<ViewInstance | null>(null);

  // The title stands beside the buttons (the user's 2026-12-24 decision in the main repo's native_inbox/render.rs).
  useLayoutEffect(() => {
    navigation.setOptions({ headerTitle: '' });
  }, [navigation]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  // The list is read again whenever it comes into view, so it is current on arrival.
  useFocusEffect(
    useCallback(() => {
      void refreshEveryInbox();
    }, []),
  );
  const pull = useCallback(() => {
    setPulling(true);
    void refreshEveryInbox().finally(() => setPulling(false));
  }, []);
  const run = useInboxRunStore((state) => state.run);
  const catchUp = (): void => {
    // One thing to go through opens right away; more show the start first.
    if (startInboxRun() && inboxRun()?.phase === 'item') navigation.navigate('InboxCatchUp');
  };
  /** The quieter Catch up over what is finished: of one project from its heading, else of all of them. */
  const catchUpFinished = (project: InboxProject | null): void => {
    if (startInboxRun('finished', project?.key ?? null)) navigation.navigate('InboxCatchUp');
  };
  const begin = (part: InboxPart | null): void => {
    changeInboxRun((next) => next.begin(part));
    navigation.navigate('InboxCatchUp');
  };
  // Everything was answered somewhere else while the start was open.
  useEffect(() => {
    if (run?.phase === 'end' && navigation.isFocused()) stopInboxRun();
  }, [navigation, run]);
  const flip = useCallback((key: string) => {
    setFlipped((folds) => {
      const next = new Set(folds);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);

  const entries = useMemo(() => entriesOf(inbox, flipped), [inbox, flipped]);
  const sections = useMemo(() => foldSections(entries), [entries]);
  /** The sections that were open when all were folded. */
  const openBefore = useRef<readonly string[]>([]);
  const flipAll = useCallback(() => {
    const { flip: keys, previous } = foldAll(sections, openBefore.current);
    openBefore.current = previous;
    keys.forEach(flip);
  }, [flip, sections]);
  const masked = useWasmMaskedTexts(
    useMemo(
      () =>
        inbox.projects.flatMap((project) => [
          project.name,
          ...itemsOf(project).flatMap((item) => [
            item.title,
            item.answeredBy,
            item.chat,
            item.notice,
            item.from,
            item.detail,
            item.copies,
            item.refused,
            item.allows?.code ?? '',
            item.allows?.path ?? '',
            item.allows?.why ?? '',
            ...stepTexts(item.step),
          ]),
          ...project.snoozed.map((item) => item.title),
        ]),
      [inbox],
    ),
  );
  const muted = useMemo(
    () => readableSecondaryText(appearance.muted, appearance.foreground, [appearance.background, appearance.card]),
    [appearance],
  );
  const danger = useMemo(
    () => readableSecondaryText(SidebarPalette.MENU_DANGER, appearance.foreground, [appearance.background]),
    [appearance],
  );
  const green = answeredColor(appearance.light);
  const screenFills = useScreenGlassFills(appearance.light);
  const panelFill = (overArt ? screenFills.glass : screenFills.solid).userBubble;
  const pressedFill = colorWithOpacity(appearance.foreground, 7);

  /** The menu, from the list as it is now: a row that left closes it, a changed one shows what it offers now. */
  const menuItems = useMemo((): ContextMenuItem[] => {
    if (menu === null) return [];
    const row = (
      key: string,
      label: string,
      run: () => void,
      icon: GlyphName | null = null,
      more: Pick<Extract<ContextMenuItem, { kind: 'item' }>, 'trailingIcon' | 'trailingIconBright' | 'trailingIconLabel'> = {},
    ): ContextMenuItem => {
      const onPress = (): void => {
        setMenu(null);
        run();
      };
      const item = { kind: 'item', key, label, ...more, onPress } as const;
      return icon === null ? item : { ...item, icon: <Glyph name={icon} size={14} color={muted} /> };
    };
    /** A row that turns the open menu to its page `to`, or back to its first with null. */
    const turn = (key: string, label: string, to: string | null, icon: GlyphName): ContextMenuItem =>
      ({ ...row(key, label, () => {}, icon), onPress: () => setMore(to), submenu: to !== null }) as ContextMenuItem;
    const doing = (actions: readonly SectionAction[]): ContextMenuItem[] =>
      actions.flatMap(({ key, label, icon, note, run }) => [
        row(key, label, run, icon),
        ...(note === undefined ? [] : [{ kind: 'note', key: `${key}-note`, label: note } as const]),
      ]);
    if (menu.kind === 'all') {
      const { label, icon } = foldAllLook(sections);
      return [...(sections.length > 0 ? [row('fold-all', label, flipAll, icon)] : []), ...doing(sectionActions(inbox.shown))];
    }
    if (menu.kind === 'suggestions') return doing(suggestionActions(inbox.shown));
    if (menu.kind === 'projects') {
      return projectLines(inbox.projects).map((line): ContextMenuItem => {
        const project = line[0]!;
        // A copy that is muted by itself keeps its mute: the line acts on the others.
        const choices = line.filter((copy) => !copy.muted);
        const silent = choices.length === 0;
        const ticked = !silent && choices.every((copy) => !copy.leftOut);
        const computer = severalComputers && line.length === 1 ? project.machineId : null;
        return {
          kind: 'item',
          key: project.key,
          label: masked(project.name),
          selected: ticked,
          disabled: silent,
          suffix: silent ? InboxCopy.mutedMark : computer !== null ? machineNameById(computer) : undefined,
          ...(computer === null ? {} : { trailingIcon: <InboxComputerIcon machineId={computer} color={muted} /> }),
          onPress: () => leaveOutInboxProjects(choices, ticked),
        };
      });
    }
    if (menu.kind === 'project') {
      const project = inbox.shown.find((shown) => shown.key === menu.project.key);
      // Its Finished line has the two check marks, unless it is folded away with the project.
      const actions = (project === undefined ? [] : sectionActions([project])).filter(
        ({ key }) => key !== 'clear-finished' || flipped.has(menu.project.key),
      );
      const own = project === undefined ? [] : snoozable(projectEntries(inbox, project));
      const snoozeRow = row('snooze-all', InboxCopy.snoozeAll, () => {
        // Two sheets at once can't be up on an iPhone: the second waits for the first to be gone.
        if (Platform.OS === 'ios') afterMenu.current = () => setSnoozingAll(own);
        else setSnoozingAll(own);
      }, 'moon');
      return [
        ...(own.length > 0 ? [{ ...snoozeRow, submenu: true } as ContextMenuItem] : []),
        ...doing(actions),
        ...(actions.length + own.length > 0 ? [{ kind: 'separator', key: 'mute-line' } as const] : []),
        {
          ...row('mute', InboxCopy.mute, () => muteInboxProject(menu.project, true)),
          icon: <BellOffGlyph size={14} color={muted} />,
        } as ContextMenuItem,
      ];
    }
    const { project } = menu;
    const item = answeredOutside(project, menu.item) ? { ...menu.item, busy: true } : menu.item;
    const items: ContextMenuItem[] = [];
    if (item.kind === 'savedAnswer') {
      // The whole answer, which its one line may cut.
      items.push({ kind: 'note', key: 'answer', label: masked(item.copies) });
      items.push({ kind: 'note', key: 'why', label: masked(item.detail) });
      items.push({ kind: 'separator', key: 'answer-line' });
    }
    if (item.allows !== null) {
      items.push(...approvalMenuItems(item.allows, masked, item.step));
    }
    if (!item.finished && !item.busy && item.answers !== null) {
      item.answers.forEach((answer, index) => {
        const said = answer.queues === true ? InboxCopy.queuedIn(masked(item.chat)) : answer.label;
        const words = `${said}: ${masked(item.title)}`;
        items.push(
          row(
            `answer-${index}`,
            answer.label,
            () => {
              if (inboxAnswerSignsIn(project, item, answer.command)) return;
              // An answer that goes on in its chat opens it, so there is no Undo to wait out.
              const undo = answer.opensChat === true ? null : words;
              void answerInboxItem(project, item, answer.command, answer.label, undo);
              if (answer.opensChat === true) openInboxChat(project, item);
            },
            null,
            answer.recommended === true
              ? {
                  trailingIcon: <RecommendedStar color={appearance.foreground} />,
                  trailingIconBright: true,
                  trailingIconLabel: InboxCopy.recommended,
                }
              : {},
          ),
        );
        // What an approval's answer covers, so it is never picked by its name alone.
        if (item.kind === 'approval' && (answer.description ?? '').length > 0) {
          items.push({ kind: 'note', key: `answer-${index}-note`, label: masked(answer.description ?? '') });
        }
      });
      items.push({ kind: 'separator', key: 'answers-line' });
    }
    const write = (writing: InboxWrite) => (): void => {
      if (openInInboxRun({ item: inboxItemKey(project.machineId, item) }, writing)) navigation.navigate('InboxCatchUp');
    };
    const does = (action: string): (() => void) => {
      const answer = menuAnswer(action, item);
      if (answer !== null) {
        const words = `${answer.label}: ${masked(item.title)}`;
        return () => void answerInboxItem(project, item, answer.command(item), answer.label, words);
      }
      switch (action) {
        case 'reply':
        case 'askForChanges':
          return write(action);
        case 'copyReference':
          return () => void Clipboard.setStringAsync(item.reference);
        case 'copyCommand':
          return () => void Clipboard.setStringAsync(item.copies);
        default:
          return () => openInboxItem(project, item);
      }
    };
    const { pageMenu } = item;
    const machine = machines.find((one) => one.id === project.machineId);
    const shares = supportsShareLinks(machine);
    const claude = canSendToClaude(machine);
    /** A row of the page's own menu; its sheet or picker waits for this one to be gone. */
    const pageRow = (action: string, label: string): ContextMenuItem | null => {
      const icon = PAGE_ICONS[action];
      if (pageMenu === null || icon === undefined) return null;
      const from = { projectId: project.projectId, sessionId: item.sessionId };
      const run = (): void => void runPageAction(action, project.machineId, from, pageMenu);
      const starred = action === 'star' && pageMenu.starred;
      return row(
        action,
        label,
        () => {
          if (Platform.OS === 'ios') afterMenu.current = run;
          else run();
        },
        starred ? 'star' : icon,
      );
    };
    if (more === null && item.sender !== null) {
      // First in the menu, by name. Made here and not in the item's own menu, where a phone from before it would draw a
      // row that does nothing.
      const { title, agent } = item.sender;
      const sender = row('openSender', InboxCopy.goTo(masked(title)), () => {
        void openInboxSender(project, item).then((opened) => {
          if (!opened) openInboxChat(project, item);
        });
      });
      items.unshift({ ...sender, icon: <AgentMark icon={agent} size={14} /> } as ContextMenuItem);
    }
    if (item.ratings.length > 0 && !item.busy) {
      // Made here too, for the same reason.
      if (more === RATING) {
        return [
          turn('back', InboxCopy.rating, null, 'chevron-left'),
          ...item.ratings.map(
            ({ id, label, checked }): ContextMenuItem => ({
              kind: 'item',
              key: `rating-${id}`,
              label,
              selected: checked,
              onPress: () => {
                setMenu(null);
                setMore(null);
                void rateSuggestion(project, item, id);
              },
            }),
          ),
        ];
      }
      const rating = turn('rating', InboxCopy.rating, RATING, 'arrows-sort');
      const words = ratingWords(item.rating);
      const notes = [words, repeatWords(item.count)].filter((note) => note !== '');
      const own: ContextMenuItem[] = [rating, ...notes.map((label, at) => ({ kind: 'note' as const, key: `rating-words-${at}`, label }))];
      items.splice(items.findIndex(({ key }) => key === 'openSender') + 1, 0, ...own);
    }
    const under = more === null ? null : inboxMenu(item, { onScreen: false }).find(({ rows }) => rows !== undefined);
    if (under !== null && under !== undefined) {
      const back = turn('back', under.label, null, 'chevron-left');
      const own = onThisPhone(under.rows ?? [], shares, claude).map(({ action, label }) => pageRow(action ?? '', label));
      return [back, ...own.filter((one) => one !== null)];
    }
    for (const { action, label, rows } of onThisPhone(inboxMenu(item, { onScreen: false }), shares, claude)) {
      if (action === null && label.length === 0) items.push({ kind: 'separator', key: 'page-line' });
      else if (action === null) items.push({ kind: 'heading', key: `heading-${label}`, label });
      else if (rows !== undefined) {
        items.push(turn(action, label, item.id, 'dots'));
      } else if (action !== 'copyReference' && pageRow(action, label) !== null) {
        items.push(pageRow(action, label) as ContextMenuItem);
      }
      else if (action === 'snooze') {
        const more = row(action, label, () => {
          // Two sheets at once can't be up on an iPhone: the second waits for the first to be gone.
          if (Platform.OS === 'ios') snoozeNext.current = { project, item };
          else setSnoozing({ project, item });
        });
        items.push({ ...more, submenu: true } as ContextMenuItem);
      } else items.push(row(action, label, does(action)));
    }
    // CDXC:Inbox 2026-12-26 DECISION: Q2982, an answer whose chat was deleted is one row like the others, with Copy and
    // Remove in its menu and no buttons of its own (the computer's gxserver, inbox_list/read.rs).
    if (item.removable) items.push(row('remove', InboxCopy.removeAnswer, () => removeAnswers([{ project, item }])));
    return items;
  }, [flipAll, flipped, sections, machines, menu, more, inbox, masked, muted, navigation, severalComputers]);
  // Merge, a ping's answers and Merge everything wait from when they show in the open menu, also again; its other rows
  // answer nothing.
  const answers = (entry: ContextMenuItem) =>
    (menu?.kind === 'item' && /^(approve$|answer-)/u.test(entry.key)) || entry.key.startsWith('merge-all:');
  const guard = useAnswerGuard(JSON.stringify(menuItems.filter(answers).map((one) => one.key)), [], menu !== null);
  const guardedItems = menuItems.map((entry) =>
    entry.kind === 'item' && answers(entry) ? { ...entry, onPress: guard.press(entry.onPress) } : entry,
  );

  const menuTitle =
    menu === null || menu.kind === 'projects'
      ? InboxCopy.projects
      : menu.kind === 'all'
        ? InboxCopy.title
        : menu.kind === 'suggestions'
          ? InboxCopy.suggestions
          : menu.kind === 'item' && menu.item.kind === 'savedAnswer'
            ? coreText('Answer not sent')
            : masked(menu.kind === 'project' ? menu.project.name : menu.item.title);
  const menuSubtitle = menu?.kind === 'item' && menu.item.from.length > 0 ? masked(menu.item.from) : undefined;

  const age = (at: number | null): string => (at === null ? '' : ageLabel(now, at));

  /** Snooze all on a heading, folded or not: a clock that opens the lengths; null with nothing to snooze. */
  const snoozeAllButton = (entries: readonly InboxEntry[], testID: string) =>
    snoozable(entries).length === 0 ? null : (
      <IconButton
        label={InboxCopy.snoozeAll}
        appearance={appearance}
        testID={testID}
        onPress={() => setSnoozingAll([...entries])}
      >
        <Glyph name="clock" size={17} color={muted} />
      </IconButton>
    );

  const renderEntry = ({ item: entry }: { item: Entry }) => {
    switch (entry.type) {
      case 'line':
        return <View style={styles.line} />;
      case 'urgent':
      case 'suggestions': {
        const urgent = entry.type === 'urgent';
        const name = urgent ? InboxCopy.urgent : InboxCopy.suggestions;
        const Chevron = entry.folded ? ChevronRightGlyph : ChevronDownGlyph;
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${name}, ${entry.count}`}
            accessibilityState={{ expanded: !entry.folded }}
            testID={`inbox-${entry.type}`}
            onPress={() => flip(entry.key)}
            style={({ pressed }) => [styles.project, styles.heading, pressed && { backgroundColor: pressedFill }]}
          >
            <Chevron size={16} color={muted} />
            {urgent ? <UrgentTile light={appearance.light} /> : <SuggestionsTile light={appearance.light} />}
            <Text style={[styles.projectName, { color: appearance.foreground }]}>{name}</Text>
            {entry.folded && urgent ? (
              <InboxCounts pings={entry.count} review={0} finished={0} light={appearance.light} />
            ) : entry.folded ? (
              <Text style={[styles.age, { color: muted }]}>{entry.count}</Text>
            ) : null}
            {urgent && snoozable(urgentIn(inbox)).length > 0 ? (
              <View style={styles.atEnd}>{snoozeAllButton(urgentIn(inbox), 'inbox-urgent-snooze')}</View>
            ) : null}
            {urgent || suggestionActions(inbox.shown).length === 0 ? null : (
              <View style={styles.atEnd}>
                <IconButton
                  label={InboxCopy.suggestionActions}
                  appearance={appearance}
                  testID="inbox-suggestions-more"
                  onPress={(frame) => setMenu({ kind: 'suggestions', frame })}
                >
                  <DotsGlyph size={18} color={muted} />
                </IconButton>
              </View>
            )}
          </Pressable>
        );
      }
      case 'project': {
        const { project, pings, folded } = entry;
        const name = masked(project.name);
        const Chevron = folded ? ChevronRightGlyph : ChevronDownGlyph;
        return (
          <HeldRow
            label={InboxCopy.projectLabel(name, pings, project.finished.length, project.review.length)}
            expanded={!folded}
            style={[styles.project, styles.heading]}
            pressedFill={pressedFill}
            onPress={() => flip(entry.key)}
            onHold={(frame) => setMenu({ kind: 'project', project, frame })}
          >
            <Chevron size={16} color={muted} />
            <InboxProjectIcon project={project} title={name} />
            <Text numberOfLines={1} style={[styles.projectName, { color: appearance.foreground }]}>
              {name}
            </Text>
            {severalComputers ? <InboxComputerIcon machineId={project.machineId} color={muted} /> : null}
            {severalComputers ? (
              <Text numberOfLines={1} style={[styles.computer, { color: muted }]}>
                {machineNameById(project.machineId)}
              </Text>
            ) : null}
            {folded ? (
              <InboxCounts
                pings={pings}
                review={project.review.length}
                finished={project.finished.length}
                light={appearance.light}
              />
            ) : null}
            <View style={styles.atEnd}>
              {snoozeAllButton(projectEntries(inbox, project), `inbox-project-snooze-${project.projectId}`)}
              <IconButton
                label={InboxCopy.projectActions(name)}
                appearance={appearance}
                testID={`inbox-project-more-${project.projectId}`}
                onPress={(frame) => setMenu({ kind: 'project', project, frame })}
              >
                <DotsGlyph size={18} color={muted} />
              </IconButton>
            </View>
          </HeldRow>
        );
      }
      case 'item': {
        const { project, item, named } = entry;
        const mark = inboxMark(item, appearance.light);
        // What a held step touches stands beside its question, as on a waiting approval's row.
        const touches = item.notice ? [] : stepTargets(item.step).map(masked);
        const title = [masked(item.notice || plainTitle(item)), touches.join(', ')].filter(Boolean).join(' ');
        // CDXC:Inbox 2026-12-29 WHY: A suggestion's icon alone says what it is about here: with the word, its rating, its project and two buttons, a phone's row had room for one word of the title. The word is in its menu, in Catch up and in what a screen reader says.
        // CDXC:Inbox 2026-12-26 DECISION: User: "i want every item in the inbox to just be 1 line item pls". So who answered and its project stand beside the title, never under it (desktop native_inbox/rows.rs).
        const answered = item.answeredBy === '' ? '' : InboxCopy.answeredBy(masked(item.answeredBy));
        const beside = [answered, named ? masked(project.name) : ''].filter((part) => part.length > 0).join(' · ');
        const asks = item.busy ? '' : restMark(item);
        // What is to review reads like a ping until it was opened.
        const quiet =
          item.kind === 'suggestion' || item.kind === 'savedAnswer'
            ? false
            : item.finished
              ? item.review?.opened !== false
              : !item.unread;
        return (
          <HeldRow
            label={[title, repeatWords(item.count), ratingWords(item.rating), answered, masked(item.refused), asks, masked(item.from), named ? masked(project.name) : '', age(item.at)]
              .filter((part) => part.length > 0)
              .join('. ')}
            style={styles.item}
            pressedFill={pressedFill}
            pressOpensMenu={item.kind === 'savedAnswer'}
            onPress={() => {
              if (openInInboxRun({ item: entry.key })) navigation.navigate('InboxCatchUp');
            }}
            onHold={(frame) => setMenu({ kind: 'item', project, item, frame })}
          >
            <Glyph name={mark.name} size={18} color={mark.color} />
            <View style={styles.itemLine}>
              <Text
                numberOfLines={1}
                style={[styles.itemTitle, styles.itemWords, { color: quiet ? muted : appearance.foreground }]}
              >
                {title}
                {item.refused.length > 0 ? <Text style={{ color: danger }}>{`  ${masked(item.refused)}`}</Text> : null}
              </Text>
              {beside.length > 0 ? (
                <Text
                  numberOfLines={1}
                  style={[styles.small, styles.beside, item.suggestion !== null && styles.besideShort, { color: muted }]}
                >
                  {beside}
                </Text>
              ) : null}
            </View>
            {asks.length > 0 ? (
              <Text
                numberOfLines={1}
                style={[styles.asks, { color: appearance.foreground }]}
              >
                {asks}
              </Text>
            ) : null}
            <RepeatMark count={item.count} muted={muted} />
            <RatingMark rating={item.rating} light={appearance.light} muted={muted} />
            <Text style={[styles.age, { color: muted, minWidth: ageWidth(13) }]}>
              {item.busy ? InboxCopy.sending : age(item.at)}
            </Text>
            <SuggestionButtons
              project={project}
              item={item}
              title={title}
              chat={masked(item.chat)}
              onComment={() => {
                if (openInInboxRun({ item: inboxItemKey(project.machineId, item) }, 'comment'))
                  navigation.navigate('InboxCatchUp');
              }}
              appearance={appearance}
            />
          </HeldRow>
        );
      }
      case 'fold':
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: entry.open }}
            onPress={() => flip(entry.key)}
            style={({ pressed }) => [
              styles.fold,
              entry.finished !== null && styles.foldInProject,
              pressed && { backgroundColor: pressedFill },
            ]}
          >
            <Glyph name={entry.icon} size={18} color={entry.finished !== null ? green : muted} />
            <Text style={[styles.itemTitle, { color: muted }]}>{entry.label}</Text>
            <ChevronDownGlyph size={16} color={muted} rotated={entry.open} />
            {entry.finished !== null ? (
              <View style={styles.atEnd}>
                <IconButton
                  label={InboxCopy.catchUpFinished}
                  appearance={appearance}
                  testID="inbox-finished-catch-up"
                  onPress={() => catchUpFinished(entry.finished)}
                >
                  <Glyph name="player-play" size={15} color={muted} />
                </IconButton>
                {canClearFinished([entry.finished]) ? (
                  <IconButton
                    label={InboxCopy.clearAll}
                    appearance={appearance}
                    testID="inbox-finished-clear"
                    onPress={() => entry.finished !== null && clearFinished([entry.finished])}
                  >
                    <Glyph name="checks" size={18} color={muted} />
                  </IconButton>
                ) : null}
              </View>
            ) : null}
          </Pressable>
        );
      case 'snoozed': {
        const { project, item } = entry;
        return (
          <View style={styles.foot}>
            <View style={styles.itemText}>
              <Text numberOfLines={1} style={[styles.itemTitle, { color: appearance.foreground }]}>
                {masked(item.title)}
              </Text>
              <Text numberOfLines={1} style={[styles.small, { color: muted }]}>
                {[masked(project.name), item.back].filter((part) => part.length > 0).join(' · ')}
              </Text>
            </View>
            {item.unsnooze !== null ? (
              <SmallButton
                label={InboxCopy.bringBack}
                appearance={appearance}
                onPress={() => void answerInboxItem(project, item, item.unsnooze, InboxCopy.bringBack, null)}
              />
            ) : null}
          </View>
        );
      }
      case 'muted': {
        const { project } = entry;
        const waits = InboxCopy.notCounted(project.pings.filter(needsReply).length, project.finished.length, project.review.length);
        return (
          <View style={styles.foot}>
            <View style={styles.itemText}>
              <Text numberOfLines={1} style={[styles.itemTitle, { color: appearance.foreground }]}>
                {masked(project.name)}
              </Text>
              {waits.length > 0 ? (
                <Text numberOfLines={1} style={[styles.small, { color: muted }]}>
                  {waits}
                </Text>
              ) : null}
            </View>
            <SmallButton
              label={InboxCopy.unmute}
              appearance={appearance}
              onPress={() => muteInboxProject(project, false)}
            />
          </View>
        );
      }
    }
  };

  const pagesWait = useWaitingPages((state) => state.pages.length > 0);
  const choices = projectLines(inbox.projects.filter((project) => !project.muted));
  const ticked = choices.filter((line) => line.every((project) => !project.leftOut)).length;
  const top = (
    <>
      <View style={styles.top}>
        <Text accessibilityRole="header" numberOfLines={1} style={[styles.title, { color: appearance.foreground }]}>
          {InboxCopy.title}
        </Text>
        {sections.length > 0 || sectionActions(inbox.shown).length > 0 ? (
          <IconButton
            label={InboxCopy.allActions}
            appearance={appearance}
            testID="inbox-more"
            onPress={(frame) => setMenu({ kind: 'all', frame })}
          >
            <DotsGlyph size={18} color={appearance.foreground} />
          </IconButton>
        ) : null}
        {mainCount(inbox) > 0 ? (
          <SmallButton
            label={InboxCopy.catchUp}
            appearance={appearance}
            testID="inbox-catch-up"
            onPress={catchUp}
          >
            <Glyph name="player-play" size={12} color={appearance.foreground} />
          </SmallButton>
        ) : null}
        {inbox.projects.length > 0 ? (
          <View ref={projectsButton} collapsable={false}>
            <SmallButton
              label={InboxCopy.projectsShown(ticked, choices.length)}
              appearance={appearance}
              testID="inbox-projects"
              onPress={() => measureInWindow(projectsButton, (frame) => setMenu({ kind: 'projects', frame }))}
            >
              <FilterGlyph size={14} color={appearance.foreground} />
            </SmallButton>
          </View>
        ) : null}
      </View>
      {mainCount(inbox) === 0 && inbox.finished > 0 ? (
        <Pressable
          accessibilityRole="button"
          testID="inbox-only-finished"
          onPress={() => catchUpFinished(null)}
          style={({ pressed }) => [styles.onlyFinished, pressed && { backgroundColor: pressedFill }]}
        >
          <Text style={[styles.itemTitle, { color: appearance.foreground }]}>{InboxCopy.emptyTitle}</Text>
          <Text numberOfLines={1} style={[styles.small, styles.itemText, { color: muted }]}>
            {InboxCopy.finishedToSee(inbox.finished)}
          </Text>
          <ChevronRightGlyph size={16} color={muted} />
        </Pressable>
      ) : null}
      <PageAnswersWaitingNotices />
      {inbox.offline.length > 0 ? (
        <Text style={[styles.offline, { color: muted }]}>{InboxCopy.offline(inbox.offline)}</Text>
      ) : inbox.shown.length === 0 && !pagesWait ? (
        <View style={styles.empty}>
          <Text style={[styles.emptyTitle, { color: appearance.foreground }]}>
            {inbox.loaded ? InboxCopy.emptyTitle : InboxCopy.loading}
          </Text>
          {inbox.loaded ? <Text style={[styles.small, { color: muted }]}>{InboxCopy.emptyText}</Text> : null}
        </View>
      ) : null}
    </>
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: page.background }]} edges={['bottom']}>
      <ScreenArtBackdrop baseColor={page.background} area="sidebar" lightOverride={page.light} />
      <View style={[styles.container, overArt ? { paddingTop: headerHeight } : null]}>
        <FoldListFrame fold={laptopFold}>
          <FlatList
            data={entries}
            keyExtractor={(entry) => `${entry.type}:${entry.key}`}
            renderItem={(row) => {
              const drawn = renderEntry(row);
              if (row.item.type === 'line') return drawn;
              const { index } = row;
              return (
                <View
                  style={[
                    { backgroundColor: panelFill },
                    entries[index - 1]?.type === 'line' || index === 0 ? styles.panelTop : null,
                    entries[index + 1]?.type === 'line' || index === entries.length - 1 ? styles.panelBottom : null,
                  ]}
                >
                  {drawn}
                </View>
              );
            }}
            initialNumToRender={24}
            ListHeaderComponent={top}
            style={[styles.container, edges.scroll]}
            contentContainerStyle={[styles.content, edges.content]}
            refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} tintColor={appearance.mutedGlyph} />}
          />
        </FoldListFrame>
      </View>
      <StartSheet run={run} onStart={begin} onClose={stopInboxRun} />
      <ContextMenu
        visible={menu !== null}
        title={menuTitle}
        subtitle={menuSubtitle}
        items={guardedItems}
        onClose={() => {
          setMenu(null);
          setMore(null);
        }}
        onDismissed={() => {
          if (snoozeNext.current !== null) setSnoozing(snoozeNext.current);
          snoozeNext.current = null;
          afterMenu.current?.();
          afterMenu.current = null;
        }}
        rowAnchor={menu?.frame}
      />
      <MenuSheet
        title={InboxCopy.snooze}
        rows={snoozing?.item.snooze ?? null}
        onClose={() => setSnoozing(null)}
        onCommand={(command) => {
          setSnoozing(null);
          if (snoozing === null) return;
          const words = `${InboxCopy.snoozedMark}: ${masked(snoozing.item.title)}`;
          void answerInboxItem(snoozing.project, snoozing.item, command, InboxCopy.snooze, words);
        }}
      />
      <MenuSheet
        title={InboxCopy.snoozeAllFor(snoozable(snoozingAll ?? []).length)}
        rows={snoozingAll === null ? null : snoozeAllRows(snoozingAll)}
        onClose={() => setSnoozingAll(null)}
        onCommand={(command) => {
          setSnoozingAll(null);
          if (snoozingAll !== null) snoozeAll(snoozingAll, command);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, overflow: 'hidden' },
  content: { paddingHorizontal: 8, paddingBottom: 28, flexGrow: 1 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingLeft: 8, paddingRight: 4 },
  title: { flex: 1, fontSize: 22, fontWeight: '700' },
  offline: { fontSize: 13, lineHeight: 18, paddingHorizontal: 8, paddingBottom: 10 },
  // Each project, Urgent and the foot stand on a panel of their own, with the look of a sent message (`glassFills.ts`).
  line: { height: 10 },
  panelTop: { paddingTop: 4, borderTopLeftRadius: GhostexUiScale.chat, borderTopRightRadius: GhostexUiScale.chat },
  panelBottom: {
    paddingBottom: 6,
    borderBottomLeftRadius: GhostexUiScale.chat,
    borderBottomRightRadius: GhostexUiScale.chat,
  },
  project: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 8,
    borderRadius: GhostexRadii.card,
  },
  heading: { paddingRight: 0 },
  /** What a heading does, at its right end. */
  atEnd: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 2 },
  iconButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  onlyFinished: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minHeight: 44,
    paddingHorizontal: 8,
    borderRadius: GhostexRadii.card,
  },
  projectName: { flexShrink: 1, fontSize: 16, fontWeight: '600' },
  computer: { flexShrink: 1, fontSize: 13 },
  // Its mark stands under the project's tile and its title under the project's name.
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minHeight: 44,
    paddingVertical: 6,
    paddingLeft: 33,
    paddingRight: 8,
    borderRadius: GhostexRadii.card,
  },
  itemLine: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  itemWords: { flex: 1, minWidth: 0 },
  beside: { flexShrink: 0, maxWidth: '38%' },
  besideShort: { maxWidth: '27%' },
  itemText: { flex: 1, minWidth: 0, gap: 2 },
  itemTitle: { fontSize: 15.5 },
  small: { fontSize: 13, lineHeight: 18 },
  asks: { flexShrink: 0, fontSize: 13 },
  age: { fontSize: 13, textAlign: 'right', fontVariant: ['tabular-nums'] },
  rowButtons: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowButton: { width: 34, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  fold: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 44,
    paddingHorizontal: 8,
    borderRadius: GhostexRadii.card,
  },
  foldInProject: { paddingLeft: 33, gap: 9 },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingLeft: 38, paddingRight: 8 },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 32,
    paddingHorizontal: 11,
    borderRadius: GhostexRadii.card,
    borderWidth: GhostexStrokeWidth,
  },
  buttonText: { fontSize: 13.5, fontWeight: '500' },
  empty: { alignItems: 'center', gap: 4, paddingTop: 96, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 16, fontWeight: '600' },
});
