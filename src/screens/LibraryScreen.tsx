/**
 * The Library: every file your agents made for you, on all your computers, as thumbnails by day at first. Media Gen
 * is one tap away at the bottom right; a hold on a file has its actions.
 *
 * CDXC:Library 2026-12-30 DECISION:
 * User: "let's somehow please merge this with media gen, so we can show the media gen stuff with 1 click but hidden by default / also we need details view and thumbnails view and grouping and sorting pls". And: "we need to see list of projects to filter in but shows me field to type in to filter, and we need to show the projects by most recent". User (Q3954): "Also, please, MediaGen, not a button on the top right. I want a circle bottom right that I click to generate. It should say MediaGen or something, so it's bigger and more prominent bottom right of the file thingy." On the phone Media Gen keeps its own screen, opened from the prominent bottom-right button.
 * SEE-ALSO: apps/desktop/src/app/native_library/ in the main repo (the desktop's page).
 */

import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useWasmMaskedTexts } from '../broadcast/wasmMask';
import { Glyph } from '../chat/native/cards/icons';
import ActionSheet, { type ActionSheetItem } from '../components/common/ActionSheet';
import BottomSheet from '../components/common/BottomSheet';
import { useSheetMount } from '../components/common/useSheetMount';
import { showAlert } from '../components/common/dialog/alert';
import HeaderButton from '../components/common/HeaderButton';
import KeyboardAvoidingContainer from '../components/common/keyboard/KeyboardAvoidingContainer';
import { useKeyboardTop } from '../components/common/keyboard/keyboardFrame';
import { NoticeCard } from '../components/common/NoticeCard';
import NothingFound from '../components/common/NothingFound';
import PromptDialog from '../components/common/PromptDialog';
import { showToast } from '../components/common/toastStore';
import { useStackScreenRail } from '../components/common/verticalBar/stackRail';
import { useScrollToBarEdges } from '../components/common/verticalBar/VerticalBarArea';
import { ChevronDownGlyph, SearchGlyph, XGlyph } from '../components/sessions/icons';
import { LibraryCopy } from '../copy/library';
import { openComputerFile } from '../docs/openComputerFile';
import { SheetRow } from '../find/FindFilterSheets';
import { useFindStyles } from '../find/findStyles';
import { currentLanguage } from '../i18n';
import { useInventoryStore } from '../inventory/store';
import {
  deleteLibraryItem,
  LIBRARY_KINDS,
  putBackLibraryItem,
  renameLibraryItem,
  type LibraryCount,
  type LibraryGroup,
  type LibraryQuestion,
  type LibrarySort,
} from '../library/api';
import { downloadLibraryFile, phoneShowsLibraryFile } from '../library/file';
import LibraryFile, { createLibraryFileStyles, libraryKindName } from '../library/LibraryFile';
import type { ListedItem, Section } from '../library/order';
import { LIBRARY_GROUPS, LIBRARY_SORTS, loadLibraryPicks, pickLibrary, useLibraryPicks } from '../library/picks';
import { useLibrary } from '../library/useLibrary';
import { isMachineEnabled, machineDisplayLabel, useMachinesStore } from '../machines/store';
import type { RootStackParamList } from '../navigation/types';
import { useTerminalStore } from '../terminal/sessions';
import { useOpenMachineLink } from '../webPreview/useOpenMachineLink';
import { useAppearanceHeader } from './settings/useAppearanceHeader';

type Props = NativeStackScreenProps<RootStackParamList, 'Library'>;

const GAP = 10;
const NARROWEST_CARD = 160;
const NARROWEST_ROW = 320;
/** What the computer calls the files of chats without a project. */
const NO_PROJECT = 'No project';

type Line = { key: string } & ({ heading: string; count: number } | { files: ListedItem[] });
type Sheet = 'project' | 'type' | 'group' | 'sort' | 'file';
/** An open rename dialog. `id` tells it from one opened later for the same file. */
type Renaming = { id: number; item: ListedItem; saving: boolean; problem: string | null };

const GROUP_NAMES: Readonly<Record<LibraryGroup, 'byDay' | 'byProject' | 'byType' | 'notGrouped'>> = {
  day: 'byDay',
  project: 'byProject',
  kind: 'byType',
  none: 'notGrouped',
};
const SORT_NAMES: Readonly<Record<LibrarySort, 'newest' | 'oldest' | 'name' | 'largest'>> = {
  newest: 'newest',
  oldest: 'oldest',
  name: 'name',
  size: 'largest',
};

const kindName = (kind: LibraryQuestion['kind']): string => {
  if (kind === 'removed') return LibraryCopy.removed;
  return kind === null ? LibraryCopy.allTypes : libraryKindName(kind);
};
const projectName = (name: string): string => (name === NO_PROJECT ? LibraryCopy.noProject : name);

/** `key` is the computer's own day, `2026-12-30`. */
function dayHeading(key: string, today: number): string {
  const day = new Date(`${key}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return key;
  const ago = today - day.getTime() / 86_400_000;
  if (ago === 0) return LibraryCopy.today;
  if (ago === 1) return LibraryCopy.yesterday;
  return day.toLocaleDateString(currentLanguage(), {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(day.getUTCFullYear() === new Date(today * 86_400_000).getUTCFullYear() ? {} : { year: 'numeric' as const }),
  });
}

function linesOf(sections: readonly Section[], columns: number, headingOf: (key: string) => string): Line[] {
  return sections.flatMap(({ key, count, items }) => {
    if (items.length === 0) return [];
    const lines: Line[] = [{ key: `heading:${key}`, heading: headingOf(key), count }];
    for (let at = 0; at < items.length; at += columns) {
      const files = items.slice(at, at + columns);
      const first = files[0]!;
      lines.push({ key: `files:${first.machineId}:${first.id}`, files });
    }
    return lines;
  });
}

export default function LibraryScreen({ navigation }: Props) {
  useAppearanceHeader();
  const { appearance, styles: find } = useFindStyles();
  const fileStyles = useMemo(() => createLibraryFileStyles(appearance), [appearance]);
  const insets = useSafeAreaInsets();
  const listEdges = useScrollToBarEdges(styles.listContent);
  const keyboardOpen = useKeyboardTop() !== null;
  const openMachineLink = useOpenMachineLink();

  const saved = useMachinesStore((state) => state.machines);
  const inventories = useInventoryStore((state) => state.inventoriesByMachineId);
  // Only the computers that answered the inventory can be reached.
  const machines = useMemo(
    () =>
      saved.filter((machine) => {
        const inventory = inventories[machine.id];
        return isMachineEnabled(machine) && inventory?.hasLoaded === true && !inventory.fromCache;
      }),
    [saved, inventories],
  );
  const labelOf = useCallback(
    (machineId: string): string => {
      const machine = saved.find((entry) => entry.id === machineId);
      return machine === undefined ? '' : machineDisplayLabel(machine);
    },
    [saved],
  );

  const { ready, details, group, sort } = useLibraryPicks();
  useEffect(() => void loadLibraryPicks(), []);
  const [typed, setTyped] = useState('');
  const [project, setProject] = useState<string | null>(null);
  const [kind, setKind] = useState<LibraryQuestion['kind']>(null);
  const words = typed.trim();
  const question = useMemo<LibraryQuestion | null>(
    () => (ready ? { words, kind, project, group, sort } : null),
    [ready, words, kind, project, group, sort],
  );
  const found = useLibrary(machines, question);
  const list = useRef<FlatList<Line>>(null);
  // Other words, filters or another order: their list starts at its top.
  const { listed } = found;
  useEffect(() => list.current?.scrollToOffset({ offset: 0, animated: false }), [listed, details]);

  // What came while another screen was open.
  const { refresh } = found;
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) refresh();
      seen.current = true;
    }, [refresh]),
  );

  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [held, setHeld] = useState<ListedItem | null>(null);
  const typeSheet = useSheetMount(sheet === 'type');
  const groupSheet = useSheetMount(sheet === 'group');
  const sortSheet = useSheetMount(sheet === 'sort');
  const fileSheet = useSheetMount(sheet === 'file' && held !== null);
  const [renaming, setRenaming] = useState<Renaming | null>(null);
  const [width, setWidth] = useState(0);
  const columns = Math.max(1, Math.floor((width - 24 + GAP) / ((details ? NARROWEST_ROW : NARROWEST_CARD) + GAP)));
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const headerEntries = useMemo(
    () => [
      {
        key: 'view',
        label: details ? LibraryCopy.thumbnails : LibraryCopy.details,
        icon: (size: number) => (
          <Glyph name={details ? 'layout-grid' : 'list-details'} size={size} color={appearance.foreground} />
        ),
        onPress: () => pickLibrary({ details: !details }),
      },
    ],
    [appearance, details],
  );
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <>
          {headerEntries.map((entry) => (
            <HeaderButton key={entry.key} label={entry.label} icon={entry.icon(20)} onPress={entry.onPress} />
          ))}
        </>
      ),
    });
  }, [headerEntries, navigation]);
  useStackScreenRail(useMemo(() => ({ entries: headerEntries, reserveKeyboard: true }), [headerEntries]));

  const maskInputs = useMemo(
    () => [
      ...found.sections.flatMap(({ items }) => items.flatMap((item) => [item.name, item.project])),
      ...found.projects.map((choice) => choice.key),
      ...saved.map((machine) => machineDisplayLabel(machine)),
      held?.name ?? '',
    ],
    [found.sections, found.projects, saved, held],
  );
  const shown = useWasmMaskedTexts(maskInputs);
  const today = Math.floor((nowMs / 1000 - new Date(nowMs).getTimezoneOffset() * 60) / 86_400);
  const lines = useMemo(
    () =>
      linesOf(found.sections, columns, (key) => {
        switch (listed?.group ?? 'none') {
          case 'day':
            return dayHeading(key, today);
          case 'project':
            return key === NO_PROJECT ? LibraryCopy.noProject : shown(key);
          case 'kind':
            return libraryKindName(LIBRARY_KINDS.find((known) => known === key) ?? 'otherFiles');
          case 'none':
            return LibraryCopy[SORT_NAMES[listed?.sort ?? 'newest']];
        }
      }),
    [found.sections, columns, listed, shown, today],
  );
  const severalComputers = saved.length > 1;

  const notify = useCallback((message: string, error: boolean, title?: string) => {
    if (error || title !== undefined) showAlert(title ?? LibraryCopy.openFailed, message);
    else showToast(message);
  }, []);
  /** Any project of its computer will do for the link of a file that lies outside them all. */
  const projectIdOf = useCallback((item: ListedItem): string => {
    const known = useInventoryStore.getState().inventoriesByMachineId[item.machineId]?.summary?.projects ?? [];
    return (known.find((entry) => entry.projectId === item.projectId) ?? known[0])?.projectId ?? '';
  }, []);
  const { visualBase } = found;
  const open = useCallback(
    (item: ListedItem) => {
      if (item.pageId !== null) openMachineLink(item.machineId, `${visualBase(item.machineId)}${item.pageId}`);
      else if (item.gone) showToast(LibraryCopy.gone, { error: true });
      else if (!phoneShowsLibraryFile(item)) downloadLibraryFile(item, projectIdOf(item));
      else openComputerFile(navigation, item.machineId, item.path, { projectId: projectIdOf(item), notify });
    },
    [navigation, notify, openMachineLink, projectIdOf, visualBase],
  );
  const showMenu = useCallback((item: ListedItem) => {
    setHeld(item);
    setSheet('file');
  }, []);

  const change = async (work: () => Promise<void>, done?: () => void): Promise<void> => {
    try {
      await work();
      done?.();
    } catch (failure) {
      showAlert(LibraryCopy.failed, failure instanceof Error ? failure.message : String(failure));
    }
    refresh();
  };
  const machineOf = (item: ListedItem) => saved.find((machine) => machine.id === item.machineId);
  const askDelete = (item: ListedItem): void => {
    const machine = machineOf(item);
    if (machine === undefined) return;
    const facts = [
      LibraryCopy.deleteToTrash(labelOf(item.machineId)),
      item.pageId !== null ? LibraryCopy.pageStays : '',
      item.mediaId !== null ? LibraryCopy.leavesMediaGen : item.origin !== null ? LibraryCopy.originalStays : '',
    ];
    showAlert(LibraryCopy.deleteTitle(shown(item.name)), facts.filter((fact) => fact.length > 0).join(' '), [
      { text: LibraryCopy.cancel, style: 'cancel' },
      {
        text: LibraryCopy.deleteYes,
        style: 'destructive',
        onPress: () => void change(() => deleteLibraryItem(machine, item.id, false)),
      },
    ]);
  };
  const putBack = (item: ListedItem): void => {
    const machine = machineOf(item);
    if (machine !== undefined) void change(() => putBackLibraryItem(machine, item.id));
  };
  const remove = (item: ListedItem): void => {
    const machine = machineOf(item);
    if (machine === undefined) return;
    void change(
      () => deleteLibraryItem(machine, item.id, true),
      () => showToast(LibraryCopy.removed, { action: { label: LibraryCopy.undo, onPress: () => putBack(item) } }),
    );
  };
  const goToChat = (item: ListedItem): void => {
    const machine = machineOf(item);
    if (machine === undefined || item.sessionId === null) return;
    const sessionKey = useTerminalStore.getState().openChatTab(machine, {
      sessionId: item.sessionId,
      ...(item.projectId === null ? {} : { projectId: item.projectId }),
      title: item.chatTitle,
    });
    navigation.navigate('Terminal', { sessionKey, machineId: machine.id, title: item.chatTitle });
  };
  const lastRename = useRef(0);
  /** The file being renamed: a second tap on Save, or a new dialog for the same file, waits for the first. */
  const savingName = useRef<ReadonlySet<string>>(new Set());
  const askRename = (item: ListedItem): void =>
    setRenaming({ id: ++lastRename.current, item, saving: false, problem: null });
  const rename = async ({ id, item }: Renaming, name: string): Promise<void> => {
    const machine = machineOf(item);
    const file = `${item.machineId}\n${item.id}`;
    if (machine === undefined || savingName.current.has(file)) return;
    // Only this dialog hears of it: it may be closed by then and another one open.
    const tell = (change: (open: Renaming) => Renaming | null): void =>
      setRenaming((open) => (open?.id === id ? change(open) : open));
    savingName.current = new Set([...savingName.current, file]);
    tell((open) => ({ ...open, saving: true, problem: null }));
    try {
      await renameLibraryItem(machine, item.id, name);
      tell(() => null);
    } catch (failure) {
      const problem = failure instanceof Error ? failure.message : String(failure);
      tell((open) => ({ ...open, saving: false, problem }));
    } finally {
      savingName.current = new Set([...savingName.current].filter((other) => other !== file));
      // After a refusal too: the file isn't what the list says.
      refresh();
    }
  };

  const actionsOf = (item: ListedItem): ActionSheetItem[] => {
    const then = (work: () => void) => () => {
      setSheet(null);
      work();
    };
    const inFolder = item.place === 'folder';
    return [
      { key: 'open', label: LibraryCopy.open, disabled: item.gone && item.pageId === null, onPress: then(() => open(item)) },
      ...(item.sessionId === null
        ? []
        : [{ key: 'chat', label: LibraryCopy.goToChat, onPress: then(() => goToChat(item)) }]),
      {
        key: 'download',
        label: LibraryCopy.download,
        disabled: item.gone,
        onPress: then(() => downloadLibraryFile(item, projectIdOf(item))),
      },
      { key: 'path', label: LibraryCopy.copyPath, onPress: then(() => void Clipboard.setStringAsync(item.path)) },
      ...(inFolder && !item.gone
        ? [
            {
              key: 'rename',
              label: LibraryCopy.rename,
              onPress: then(() => askRename(item)),
            },
          ]
        : []),
      ...(inFolder || item.mediaId !== null
        ? [{ key: 'delete', label: LibraryCopy.delete, disabled: item.gone, destructive: true, onPress: then(() => askDelete(item)) }]
        : [
            item.removed
              ? { key: 'putBack', label: LibraryCopy.putBack, onPress: then(() => putBack(item)) }
              : {
                  key: 'remove',
                  label: LibraryCopy.remove,
                  detail: LibraryCopy.fileStays,
                  onPress: then(() => remove(item)),
                },
          ]),
    ];
  };

  const names = (ids: readonly string[]): string => ids.map((id) => shown(labelOf(id))).join(', ');
  const chip = (label: string, active: boolean, title: string, onPress: () => void, opens = true) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label === title ? title : `${title}: ${label}`}
      accessibilityState={{ selected: active }}
      hitSlop={{ top: 6, bottom: 6 }}
      style={({ pressed }) => [find.chip, active ? find.chipActive : null, pressed ? find.chipPressed : null]}
      onPress={onPress}
    >
      <Text style={[find.chipLabel, styles.chipLabel, active ? find.chipLabelActive : null]} numberOfLines={1}>
        {label}
      </Text>
      {opens ? <ChevronDownGlyph size={14} color={appearance.mutedGlyph} /> : null}
    </Pressable>
  );
  const filtered = words.length > 0 || project !== null || kind !== null;

  const note = (text: string) => <Text style={[styles.note, { color: appearance.muted }]}>{text}</Text>;
  const footer = (
    <View>
      {(found.loading && lines.length === 0) || found.more ? (
        <ActivityIndicator style={styles.spinner} color={appearance.mutedGlyph} />
      ) : null}
      {found.left > 0 ? note(LibraryCopy.comingIn(found.left)) : null}
      {found.waiting.map(({ machineId, count }) => (
        <View key={machineId}>{note(LibraryCopy.fullDisk(shown(labelOf(machineId)), count))}</View>
      ))}
      {found.older.length > 0 ? note(LibraryCopy.older(names(found.older))) : null}
      {found.overSsh.length > 0 ? note(LibraryCopy.overSsh(names(found.overSsh))) : null}
      {found.silent.length > 0 ? (
        <NoticeCard
          tone="error"
          style={styles.notice}
          title={LibraryCopy.silentTitle}
          detail={LibraryCopy.silent(names(found.silent))}
          action={{ label: LibraryCopy.retry, onPress: refresh }}
          alreadyMasked
        />
      ) : null}
    </View>
  );
  const answered = found.older.length + found.overSsh.length + found.silent.length < machines.length;
  const empty =
    machines.length === 0 ? (
      <NoticeCard style={styles.notice} title={LibraryCopy.noComputerTitle} detail={LibraryCopy.noComputer} />
    ) : found.loading || found.more || !answered ? null : filtered ? (
      <NothingFound title={LibraryCopy.nothingTitle} detail={LibraryCopy.nothing} />
    ) : (
      <NoticeCard icon="folders" style={styles.notice} title={LibraryCopy.emptyTitle} detail={LibraryCopy.empty} />
    );
  const pick = (work: () => void) => () => {
    work();
    setSheet(null);
  };

  return (
    <KeyboardAvoidingContainer style={[find.page, { paddingBottom: keyboardOpen ? 0 : insets.bottom }]}>
      <View style={[find.toolbar, styles.toolbar]}>
        <View style={[find.field, styles.field]}>
          <SearchGlyph size={16} color={appearance.mutedGlyph} />
          <TextInput
            keyboardAppearance={appearance.light ? 'light' : 'dark'}
            value={typed}
            onChangeText={setTyped}
            placeholder={LibraryCopy.placeholder}
            placeholderTextColor={appearance.muted}
            style={find.input}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            returnKeyType="search"
            submitBehavior="blurAndSubmit"
            accessibilityLabel={LibraryCopy.placeholder}
          />
          {typed.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={LibraryCopy.clear}
              hitSlop={8}
              onPress={() => setTyped('')}
            >
              <XGlyph size={16} color={appearance.mutedGlyph} />
            </Pressable>
          ) : null}
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.chips}
        >
          {chip(
            project === null ? LibraryCopy.allProjects : project === NO_PROJECT ? LibraryCopy.noProject : shown(project),
            project !== null,
            LibraryCopy.project,
            () => setSheet('project'),
          )}
          {chip(kindName(kind), kind !== null, LibraryCopy.type, () =>
            setSheet('type'),
          )}
          {chip(LibraryCopy[GROUP_NAMES[group]], false, LibraryCopy.group, () => setSheet('group'))}
          {chip(LibraryCopy[SORT_NAMES[sort]], false, LibraryCopy.sort, () => setSheet('sort'))}
        </ScrollView>
      </View>
      <FlatList
        ref={list}
        style={[styles.list, listEdges.scroll]}
        contentContainerStyle={[styles.listContent, details ? styles.rows : null, listEdges.content]}
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
        data={width === 0 ? [] : lines}
        keyExtractor={(line) => line.key}
        renderItem={({ item: line, index }) =>
          'heading' in line ? (
            <View style={styles.heading}>
              <Text style={[styles.headingText, { color: appearance.muted }]} accessibilityRole="header">
                {line.heading}
              </Text>
              <Text style={[styles.count, { color: appearance.muted }]}>
                {LibraryCopy.files(index === 0 && listed?.group === 'none' ? found.total : line.count)}
              </Text>
            </View>
          ) : (
            <View style={styles.row}>
              {line.files.map((item) => (
                <LibraryFile
                  key={`${item.machineId}:${item.id}`}
                  item={item}
                  computer={severalComputers ? labelOf(item.machineId) : ''}
                  details={details}
                  shown={shown}
                  nowMs={nowMs}
                  styles={fileStyles}
                  onOpen={open}
                  onMenu={showMenu}
                />
              ))}
              {/* Empty places keep the last row's files as wide as the others. */}
              {Array.from({ length: columns - line.files.length }, (_unused, at) => (
                <View key={at} style={styles.space} />
              ))}
            </View>
          )
        }
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={8}
        windowSize={5}
        onEndReachedThreshold={0.8}
        onEndReached={found.loadMore}
        refreshControl={
          <RefreshControl
            refreshing={found.loading && lines.length > 0 && words.length === 0}
            onRefresh={refresh}
            tintColor={appearance.mutedGlyph}
            colors={[appearance.foreground]}
            progressBackgroundColor={appearance.card}
          />
        }
        ListEmptyComponent={empty ?? undefined}
        ListFooterComponent={footer}
      />

      {!keyboardOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={LibraryCopy.mediaGen}
          onPress={() => navigation.navigate('MediaGen')}
          style={({ pressed }) => [
            styles.mediaFab,
            {
              backgroundColor: appearance.accent,
              right: Math.max(insets.right, 16) + 4,
              bottom: Math.max(insets.bottom, 16) + 12,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          <Glyph name="wand" size={18} color={appearance.accentForeground} />
          <Text style={[styles.mediaFabLabel, { color: appearance.accentForeground }]}>{LibraryCopy.mediaGen}</Text>
        </Pressable>
      ) : null}

      <ProjectSheet
        visible={sheet === 'project'}
        projects={found.projects}
        picked={project}
        shown={shown}
        onPick={(name) => pick(() => setProject(name))()}
        onClose={() => setSheet(null)}
      />
      {typeSheet.mounted ? (
        <ActionSheet
          visible={sheet === 'type'}
          title={LibraryCopy.type}
          items={[null, ...LIBRARY_KINDS, ...(found.removed > 0 || kind === 'removed' ? ['removed' as const] : [])].map((value) => ({
            key: value ?? 'all',
            label: kindName(value),
            selected: value === kind,
            onPress: pick(() => setKind(value)),
          }))}
          onClose={() => setSheet(null)}
          onClosed={typeSheet.done}
        />
      ) : null}
      {groupSheet.mounted ? (
        <ActionSheet
          visible={sheet === 'group'}
          title={LibraryCopy.group}
          items={LIBRARY_GROUPS.map((value) => ({
            key: value,
            label: LibraryCopy[GROUP_NAMES[value]],
            selected: value === group,
            onPress: pick(() => pickLibrary({ group: value })),
          }))}
          onClose={() => setSheet(null)}
          onClosed={groupSheet.done}
        />
      ) : null}
      {sortSheet.mounted ? (
        <ActionSheet
          visible={sheet === 'sort'}
          title={LibraryCopy.sort}
          items={LIBRARY_SORTS.map((value) => ({
            key: value,
            label: LibraryCopy[SORT_NAMES[value]],
            selected: value === sort,
            onPress: pick(() => pickLibrary({ sort: value })),
          }))}
          onClose={() => setSheet(null)}
          onClosed={sortSheet.done}
        />
      ) : null}
      {fileSheet.mounted ? (
        <ActionSheet
          visible={sheet === 'file' && held !== null}
          title={held?.name ?? ''}
          subtitle={held === null ? '' : [projectName(held.project), labelOf(held.machineId)].join(' · ')}
          items={held === null ? [] : actionsOf(held)}
          onClose={() => setSheet(null)}
          onClosed={fileSheet.done}
        />
      ) : null}
      <PromptDialog
        visible={renaming !== null}
        title={LibraryCopy.renameTitle}
        // The chat shows the file the agent made; only one written straight into the folder is that file itself.
        body={
          renaming !== null && renaming.item.origin === null && renaming.item.sessionId !== null
            ? LibraryCopy.renameWarning
            : ''
        }
        placeholder={renaming?.item.name ?? ''}
        initialValue={renaming?.item.name ?? ''}
        error={renaming?.problem ?? null}
        busy={renaming?.saving ?? false}
        confirmLabel={LibraryCopy.save}
        onSubmit={(name) => {
          if (renaming !== null) void rename(renaming, name);
        }}
        onCancel={() => setRenaming(null)}
      />
    </KeyboardAvoidingContainer>
  );
}

/** The project filter: a field to type in, and the projects, the one worked in last first. */
function ProjectSheet(props: {
  visible: boolean;
  projects: readonly LibraryCount[];
  picked: string | null;
  shown: (text: string) => string;
  onPick: (name: string | null) => void;
  onClose: () => void;
}) {
  const { mounted, done } = useSheetMount(props.visible);
  if (!mounted) return null;
  return <ProjectSheetBody {...props} onClosed={done} />;
}

function ProjectSheetBody({
  visible,
  projects,
  picked,
  shown,
  onPick,
  onClose,
  onClosed,
}: {
  visible: boolean;
  projects: readonly LibraryCount[];
  picked: string | null;
  shown: (text: string) => string;
  onPick: (name: string | null) => void;
  onClose: () => void;
  onClosed: () => void;
}) {
  const { appearance, styles: find } = useFindStyles();
  const [typed, setTyped] = useState('');
  const needle = typed.trim().toLowerCase();
  const listed = projects.filter(({ key }) => projectName(key).toLowerCase().includes(needle));
  const pick = (name: string | null): void => {
    setTyped('');
    onPick(name);
  };
  return (
    <BottomSheet
      visible={visible}
      onClose={() => {
        setTyped('');
        onClose();
      }}
      onClosed={onClosed}
    >
      <Text style={find.sheetTitle}>{LibraryCopy.project}</Text>
      <TextInput
        keyboardAppearance={appearance.light ? 'light' : 'dark'}
        value={typed}
        onChangeText={setTyped}
        placeholder={LibraryCopy.projectsPlaceholder}
        placeholderTextColor={appearance.muted}
        style={find.sheetField}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        accessibilityLabel={LibraryCopy.projectsPlaceholder}
      />
      {needle.length === 0 ? (
        <SheetRow checked={picked === null} label={LibraryCopy.allProjects} onPress={() => pick(null)} />
      ) : null}
      {listed.map(({ key, count }) => (
        <SheetRow
          key={key}
          checked={picked === key}
          label={key === NO_PROJECT ? LibraryCopy.noProject : shown(key)}
          detail={LibraryCopy.files(count)}
          onPress={() => pick(key)}
        />
      ))}
      {listed.length === 0 ? <Text style={find.empty}>{LibraryCopy.noProjects}</Text> : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  toolbar: { paddingHorizontal: 0 },
  field: { marginHorizontal: 12 },
  chips: { gap: 6, paddingHorizontal: 12 },
  chipLabel: { maxWidth: 200 },
  list: { flex: 1 },
  listContent: { flexGrow: 1, paddingHorizontal: 12, paddingBottom: 96, gap: GAP },
  mediaFab: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 52,
    paddingHorizontal: 20,
    borderRadius: 26,
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  mediaFabLabel: { fontSize: 15, fontWeight: '600' },
  rows: { gap: 2, paddingHorizontal: 4 },
  row: { flexDirection: 'row', gap: GAP, alignItems: 'stretch' },
  space: { flex: 1 },
  heading: { flexDirection: 'row', alignItems: 'baseline', gap: 12, paddingTop: 10, paddingHorizontal: 8 },
  headingText: { flex: 1, fontSize: 12, fontWeight: '600' },
  count: { fontSize: 12, fontVariant: ['tabular-nums'] },
  note: { fontSize: 12.5, lineHeight: 18, textAlign: 'center', paddingHorizontal: 16, paddingVertical: 10 },
  notice: { marginVertical: 12 },
  spinner: { paddingVertical: 16 },
});
