/**
 * The Inbox of every project (`inbox/list.ts`): what waits for the user in every chat on every computer, grouped by
 * project, with what an agent has stopped for on top (Urgent), the finished work folded under a project's pings and
 * what is snoozed or muted at the end. Drawn as the desktop's Inbox page (`apps/desktop/src/app/native_inbox/` in the
 * main repo; the user's decisions are there), with touch in place of its buttons: a tap opens the item and Catch up
 * goes on from it (`inbox/`), a long press on an item or a project opens what else can be done with it. An approval's
 * menu shows what it would allow above Allow and Deny.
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
import { useWasmMaskedTexts } from '../broadcast/wasmMask';
import { answeredColor } from '../chat/native/cards/askCard';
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
import { ChevronDownGlyph, ChevronRightGlyph, FilterGlyph } from '../components/sessions/icons';
import { InboxCopy } from '../copy';
import { inboxMark } from '../inbox/mark';
import { inboxMenu, menuAnswer } from '../inbox/menu';
import { openInboxChat, openInboxItem } from '../inbox/open';
import {
  inboxItemKey,
  needsReply,
  urgentIn,
  type InboxEntry,
  type InboxItem,
  type InboxList,
  type InboxProject,
  type InboxSnoozed,
} from '../inbox/list';
import type { InboxPart } from '../inbox/run';
import {
  answeredOutside,
  answerInboxItem,
  leaveOutInboxProject,
  muteInboxProject,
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
import { GhostexRadii, GhostexStrokeWidth, SidebarPalette, colorWithOpacity } from '../theme/palette';
import { ScreenArtBackdrop, useHasScreenArtBackdrop } from '../theme/ScreenArtBackdrop';
import { readableSecondaryText } from '../theme/sidebarAppearance';
import { useAppearance, useAppearanceIsLight, type Appearance } from '../theme/useAppearance';
import { InboxCounts, InboxProjectIcon, UrgentTile } from './inbox/parts';
import StartSheet from './inbox/StartSheet';
import { useAppearanceHeader } from './settings/useAppearanceHeader';

type Props = NativeStackScreenProps<RootStackParamList, 'Inbox'>;

/** How often the rows' "5m" moves on while the list is on screen. */
const CLOCK_TICK_MS = 30_000;

type Entry =
  | { type: 'urgent'; key: string; count: number; folded: boolean }
  | { type: 'project'; key: string; project: InboxProject; pings: number; folded: boolean }
  | { type: 'item'; key: string; project: InboxProject; item: InboxItem; urgent: boolean }
  | { type: 'fold'; key: string; label: string; icon: GlyphName; finished: boolean; open: boolean }
  | { type: 'snoozed'; key: string; project: InboxProject; item: InboxSnoozed }
  | { type: 'muted'; key: string; project: InboxProject }
  | { type: 'line'; key: string };

type Menu =
  | { kind: 'projects'; frame: MenuAnchor }
  | { kind: 'project'; project: InboxProject; frame: MenuAnchor }
  | { kind: 'item'; project: InboxProject; item: InboxItem; frame: MenuAnchor };

/** The list as rows; `flipped` holds the folds that are not as they start (projects open, the rest folded). */
function entriesOf(inbox: InboxList, flipped: ReadonlySet<string>): Entry[] {
  const entries: Entry[] = [];
  const rows = (project: InboxProject, items: readonly InboxItem[], urgent = false): void => {
    for (const item of items) {
      entries.push({ type: 'item', key: inboxItemKey(project.machineId, item), project, item, urgent });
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
    entries.push({ type: 'fold', key, label, icon: 'circle-check', finished: true, open });
    if (open) rows(project, project.finished);
  }
  const snoozed = inbox.projects
    .filter((project) => !project.muted && !project.leftOut)
    .flatMap((project) => project.snoozed.map((item) => ({ project, item })));
  const muted = inbox.projects.filter((project) => project.muted);
  if (snoozed.length + muted.length > 0) entries.push({ type: 'line', key: 'line:foot' });
  if (snoozed.length > 0) {
    const open = flipped.has('snoozed');
    const label = InboxCopy.snoozed(snoozed.length);
    entries.push({ type: 'fold', key: 'snoozed', label, icon: 'clock', finished: false, open });
    if (open) {
      for (const { project, item } of snoozed) {
        entries.push({ type: 'snoozed', key: `snoozed:${inboxItemKey(project.machineId, item)}`, project, item });
      }
    }
  }
  if (muted.length > 0) {
    const open = flipped.has('muted');
    const label = InboxCopy.muted(muted.length);
    entries.push({ type: 'fold', key: 'muted', label, icon: 'alarm-off', finished: false, open });
    if (open) for (const project of muted) entries.push({ type: 'muted', key: `muted:${project.key}`, project });
  }
  return entries;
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

/** A row that opens a menu where it stands when held. */
function HeldRow({
  label,
  hint,
  expanded,
  style,
  onPress,
  onHold,
  pressedFill,
  children,
}: {
  label: string;
  hint?: string;
  expanded?: boolean;
  style: object;
  onPress: () => void;
  onHold: (frame: MenuAnchor) => void;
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
      onPress={onPress}
      onLongPress={() => measureInWindow(ref, onHold)}
      style={({ pressed }) => [style, pressed && { backgroundColor: pressedFill }]}
    >
      {children}
    </Pressable>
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
  const severalComputers = useMachinesStore((state) => state.machines.length > 1);
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  const [menu, setMenu] = useState<Menu | null>(null);
  const [snoozing, setSnoozing] = useState<InboxEntry | null>(null);
  const snoozeNext = useRef<InboxEntry | null>(null);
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
  const masked = useWasmMaskedTexts(
    useMemo(
      () =>
        inbox.projects.flatMap((project) => [
          project.name,
          ...[...project.pings, ...project.review, ...project.finished].flatMap((item) => [
            item.title,
            item.from,
            item.detail,
            item.copies,
            item.refused,
            item.allows?.code ?? '',
            item.allows?.path ?? '',
            item.allows?.why ?? '',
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
  const pressedFill = colorWithOpacity(appearance.foreground, 7);

  /** The menu, from the list as it is now: a row that left closes it, a changed one shows what it offers now. */
  const menuItems = useMemo((): ContextMenuItem[] => {
    if (menu === null) return [];
    const row = (key: string, label: string, run: () => void, more: { suffix?: string } = {}): ContextMenuItem => ({
      kind: 'item',
      key,
      label,
      ...more,
      onPress: () => {
        setMenu(null);
        run();
      },
    });
    if (menu.kind === 'projects') {
      return inbox.projects.map((project) => ({
        kind: 'item',
        key: project.key,
        label: masked(project.name),
        selected: !project.muted && !project.leftOut,
        disabled: project.muted,
        suffix: project.muted ? InboxCopy.mutedMark : severalComputers ? machineNameById(project.machineId) : undefined,
        onPress: () => leaveOutInboxProject(project, !project.leftOut),
      }));
    }
    if (menu.kind === 'project') {
      return [
        row('mute', InboxCopy.mute, () => muteInboxProject(menu.project, true)),
        { kind: 'note', key: 'mute-note', label: InboxCopy.muteNote },
      ];
    }
    const { project } = menu;
    const item = answeredOutside(project, menu.item) ? { ...menu.item, busy: true } : menu.item;
    const items: ContextMenuItem[] = [];
    if (item.allows !== null) {
      const { code, path, more, why } = item.allows;
      for (const [key, words] of Object.entries({ path, code, more, why })) {
        if (words.length > 0) items.push({ kind: 'note', key, label: masked(words) });
      }
      items.push({ kind: 'separator', key: 'allows-line' });
    }
    if (!item.finished && !item.busy && item.answers !== null) {
      item.answers.forEach((answer, index) => {
        const words = `${answer.label}: ${masked(item.title)}`;
        items.push(
          row(
            `answer-${index}`,
            answer.label,
            () => {
              // An answer that goes on in its chat opens it, so there is no Undo to wait out.
              void answerInboxItem(project, item, answer.command, answer.opensChat === true ? null : words);
              if (answer.opensChat === true) openInboxChat(project, item);
            },
            answer.recommended === true ? { suffix: InboxCopy.recommended } : {},
          ),
        );
      });
      items.push({ kind: 'separator', key: 'answers-line' });
    }
    const write = (writing: InboxWrite) => (): void => {
      openInInboxRun({ item: inboxItemKey(project.machineId, item) }, writing);
      navigation.navigate('InboxCatchUp');
    };
    const does = (action: string): (() => void) => {
      const answer = menuAnswer(action, item);
      if (answer !== null) {
        const words = `${answer.label}: ${masked(item.title)}`;
        return () => void answerInboxItem(project, item, answer.command(item), words);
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
    for (const { action, label } of inboxMenu(item, { onScreen: false })) {
      if (action === null) items.push({ kind: 'heading', key: `heading-${label}`, label });
      else if (action === 'snooze') {
        const more = row(action, label, () => {
          // Two sheets at once can't be up on an iPhone: the second waits for the first to be gone.
          if (Platform.OS === 'ios') snoozeNext.current = { project, item };
          else setSnoozing({ project, item });
        });
        items.push({ ...more, submenu: true } as ContextMenuItem);
      } else items.push(row(action, label, does(action)));
    }
    return items;
  }, [menu, inbox, masked, navigation, severalComputers]);

  const menuTitle =
    menu === null || menu.kind === 'projects'
      ? InboxCopy.projects
      : masked(menu.kind === 'project' ? menu.project.name : menu.item.title);
  const menuSubtitle = menu?.kind === 'item' && menu.item.from.length > 0 ? masked(menu.item.from) : undefined;

  const age = (at: number | null): string => (at === null ? '' : ageLabel(now, at));

  const renderEntry = ({ item: entry }: { item: Entry }) => {
    switch (entry.type) {
      case 'line':
        return <View style={[styles.line, { backgroundColor: appearance.border }]} />;
      case 'urgent': {
        const Chevron = entry.folded ? ChevronRightGlyph : ChevronDownGlyph;
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${InboxCopy.urgent}, ${entry.count}`}
            accessibilityState={{ expanded: !entry.folded }}
            testID="inbox-urgent"
            onPress={() => flip(entry.key)}
            style={({ pressed }) => [styles.project, pressed && { backgroundColor: pressedFill }]}
          >
            <Chevron size={16} color={muted} />
            <UrgentTile light={appearance.light} />
            <Text style={[styles.projectName, { color: appearance.foreground }]}>{InboxCopy.urgent}</Text>
            {entry.folded ? (
              <InboxCounts pings={entry.count} review={0} finished={0} light={appearance.light} />
            ) : null}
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
            style={styles.project}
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
          </HeldRow>
        );
      }
      case 'item': {
        const { project, item, urgent } = entry;
        const mark = inboxMark(item, appearance.light);
        const title = masked(item.title);
        // What is to review reads like a ping until it was opened.
        const quiet = item.finished && item.review?.opened !== false;
        return (
          <HeldRow
            label={[title, item.review?.pill ?? '', masked(item.from), urgent ? masked(project.name) : '', age(item.at)]
              .filter((part) => part.length > 0)
              .join('. ')}
            style={styles.item}
            pressedFill={pressedFill}
            onPress={() => {
              openInInboxRun({ item: entry.key });
              navigation.navigate('InboxCatchUp');
            }}
            onHold={(frame) => setMenu({ kind: 'item', project, item, frame })}
          >
            <Glyph name={mark.name} size={18} color={mark.color} />
            <View style={styles.itemText}>
              <Text numberOfLines={1} style={[styles.itemTitle, { color: quiet ? muted : appearance.foreground }]}>
                {title}
              </Text>
              {urgent ? (
                <Text numberOfLines={1} style={[styles.small, { color: muted }]}>
                  {masked(project.name)}
                </Text>
              ) : null}
              {item.review !== null ? (
                <Text numberOfLines={1} style={[styles.small, { color: muted }]}>
                  {item.review.pill}
                </Text>
              ) : null}
              {item.kind === 'savedAnswer' ? (
                <Text numberOfLines={3} style={[styles.small, { color: muted }]}>
                  {masked(item.detail)}{'\n'}{masked(item.copies)}
                </Text>
              ) : null}
              {item.refused.length > 0 ? (
                <Text numberOfLines={2} style={[styles.small, { color: danger }]}>
                  {masked(item.refused)}
                </Text>
              ) : null}
            </View>
            {item.kind === 'savedAnswer' ? (
              <Pressable accessibilityRole="button" hitSlop={6} onPress={() => void Clipboard.setStringAsync(item.copies)}>
                <Text style={[styles.age, { color: appearance.foreground }]}>{coreText('Copy answer')}</Text>
              </Pressable>
            ) : (
              <Text style={[styles.age, { color: muted }]}>{item.busy ? InboxCopy.sending : age(item.at)}</Text>
            )}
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
              entry.finished && styles.foldInProject,
              pressed && { backgroundColor: pressedFill },
            ]}
          >
            <Glyph name={entry.icon} size={18} color={entry.finished ? green : muted} />
            <Text style={[styles.itemTitle, { color: muted }]}>{entry.label}</Text>
            <ChevronDownGlyph size={16} color={muted} rotated={entry.open} />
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
                onPress={() => void answerInboxItem(project, item, item.unsnooze, null)}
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
  const choices = inbox.projects.filter((project) => !project.muted);
  const ticked = choices.filter((project) => !project.leftOut).length;
  const top = (
    <>
      <View style={styles.top}>
        <Text accessibilityRole="header" numberOfLines={1} style={[styles.title, { color: appearance.foreground }]}>
          {InboxCopy.title}
        </Text>
        {inbox.pings + inbox.review + inbox.finished > 0 ? (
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
            renderItem={renderEntry}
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
        items={menuItems}
        onClose={() => setMenu(null)}
        onDismissed={() => {
          if (snoozeNext.current !== null) setSnoozing(snoozeNext.current);
          snoozeNext.current = null;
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
          void answerInboxItem(snoozing.project, snoozing.item, command, words);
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
  line: { height: StyleSheet.hairlineWidth, marginHorizontal: 8, marginVertical: 6 },
  project: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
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
  itemText: { flex: 1, minWidth: 0, gap: 2 },
  itemTitle: { fontSize: 15.5 },
  small: { fontSize: 13, lineHeight: 18 },
  age: { fontSize: 13, fontVariant: ['tabular-nums'] },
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
