/**
 * Live pages: every page your agents made, with its picture, by day. A search goes through the words on the pages and
 * your typed answers; the filters under it narrow the list by project, answered or not, starred or not, and with a
 * video.
 *
 * CDXC:LivePages 2026-12-29 DECISION:
 * User, on a place for Live pages: "yes put it as an icon in the rail but i really want to be able to searhc my typed answers and all the text in those and filter by projects in a dropdown and filter for answered or not and filter by starred or not etc". On the phone it opens from the ☰ menu, under the Inbox.
 * SEE-ALSO: apps/desktop/src/app/native_live_pages/ in the main repo (the desktop's page).
 */

import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useWasmMaskedTexts } from '../broadcast/wasmMask';
import ActionSheet from '../components/common/ActionSheet';
import BottomSheet from '../components/common/BottomSheet';
import { useSheetMount } from '../components/common/useSheetMount';
import KeyboardAvoidingContainer from '../components/common/keyboard/KeyboardAvoidingContainer';
import { useKeyboardTop } from '../components/common/keyboard/keyboardFrame';
import { NoticeCard } from '../components/common/NoticeCard';
import NothingFound from '../components/common/NothingFound';
import { useScrollToBarEdges } from '../components/common/verticalBar/VerticalBarArea';
import { ChevronDownGlyph, SearchGlyph, XGlyph } from '../components/sessions/icons';
import { LivePagesCopy } from '../copy/livePages';
import { SheetRow } from '../find/FindFilterSheets';
import { dayKeyOf, formatDayHeader } from '../find/findFormat';
import { useFindStyles } from '../find/findStyles';
import { useInventoryStore } from '../inventory/store';
import PageCard, { createPageCardStyles } from '../livePages/PageCard';
import type { Only } from '../livePages/search';
import { useLivePages, type ListedPage, type LivePagesFilter, type ProjectChoice } from '../livePages/useLivePages';
import { isMachineEnabled, machineDisplayLabel, useMachinesStore } from '../machines/store';
import type { RootStackParamList } from '../navigation/types';
import { Matcher } from '../search/match';
import { useBroadcastMode } from '../settingsSync/broadcastMode';
import { useOpenMachineLink } from '../webPreview/useOpenMachineLink';
import { useAppearanceHeader } from './settings/useAppearanceHeader';

type Props = NativeStackScreenProps<RootStackParamList, 'LivePages'>;

const GAP = 10;
const NARROWEST_CARD = 160;
const NO_FILTER: LivePagesFilter = { query: '', project: null, answered: null, starred: null, video: false };

type Line = { key: string } & ({ heading: string } | { cards: ListedPage[] });

/** The user's own day of a time, as the headings count days. */
function localDay(ms: number): number {
  return dayKeyOf(Math.floor(ms / 1000) - new Date(ms).getTimezoneOffset() * 60);
}

function linesOf(pages: readonly ListedPage[], columns: number, headingOf: (page: ListedPage) => string): Line[] {
  const lines: Line[] = [];
  let heading: string | null = null;
  let cards: ListedPage[] = [];
  for (const page of pages) {
    const own = headingOf(page);
    if (own !== heading) {
      heading = own;
      cards = [];
      lines.push({ key: `heading:${own}`, heading: own });
    }
    if (cards.length === 0 || cards.length === columns) {
      cards = [];
      lines.push({ key: `cards:${page.machineId}:${page.id}`, cards });
    }
    cards.push(page);
  }
  return lines;
}

export default function LivePagesScreen(_: Props) {
  useAppearanceHeader();
  const { appearance, styles: find } = useFindStyles();
  const cardStyles = useMemo(() => createPageCardStyles(appearance), [appearance]);
  const insets = useSafeAreaInsets();
  const listEdges = useScrollToBarEdges(styles.listContent);
  const keyboardOpen = useKeyboardTop() !== null;
  const openMachineLink = useOpenMachineLink();
  const broadcastMode = useBroadcastMode();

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

  const [typed, setTyped] = useState('');
  const [narrowed, setNarrowed] = useState<Omit<LivePagesFilter, 'query'>>(NO_FILTER);
  const query = typed.trim();
  const { project, answered, starred, video } = narrowed;
  const filter = useMemo(() => ({ query, project, answered, starred, video }), [query, project, answered, starred, video]);
  const found = useLivePages(machines, filter);
  const list = useRef<FlatList<Line>>(null);
  // Other words or filters: their list starts at its top.
  useEffect(() => list.current?.scrollToOffset({ offset: 0, animated: false }), [filter]);
  const [sheet, setSheet] = useState<'project' | 'answered' | 'starred' | null>(null);
  const answeredSheet = useSheetMount(sheet === 'answered');
  const starredSheet = useSheetMount(sheet === 'starred');
  const [width, setWidth] = useState(0);
  const columns = Math.max(1, Math.floor((width - 24 + GAP) / (NARROWEST_CARD + GAP)));
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const today = localDay(nowMs);
  const lines = useMemo(
    () =>
      linesOf(found.pages, columns, (page) =>
        // The headings are for now's day, which `formatDayHeader` takes as the time a day starts at.
        query.length > 0 ? LivePagesCopy.best : formatDayHeader(localDay(page.at), today * 86_400),
      ),
    [found.pages, columns, query, today],
  );
  const matcher = useMemo(
    () => (broadcastMode || query.length === 0 ? null : Matcher.ofPages(found.terms)),
    [broadcastMode, query, found.terms],
  );
  const severalComputers = saved.length > 1;
  const maskInputs = useMemo(
    () => [
      ...found.pages.flatMap((page) => [page.title, page.snippet, page.project]),
      ...found.projects.map((choice) => choice.name),
      ...saved.map((machine) => machineDisplayLabel(machine)),
    ],
    [found.pages, found.projects, saved],
  );
  const shown = useWasmMaskedTexts(maskInputs);
  const open = useCallback(
    (page: ListedPage) => openMachineLink(page.machineId, page.url),
    [openMachineLink],
  );

  const narrow = (change: Partial<typeof narrowed>): void => {
    setNarrowed((before) => ({ ...before, ...change }));
    setSheet(null);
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
  const answeredLabel = { yes: LivePagesCopy.answeredYes, no: LivePagesCopy.answeredNo, both: LivePagesCopy.answeredBoth };
  const starredLabel = { yes: LivePagesCopy.starredYes, no: LivePagesCopy.starredNo, both: LivePagesCopy.starredBoth };
  const choices = (
    labels: Readonly<Record<'both' | 'yes' | 'no', string>>,
    picked: Only,
    pick: (value: Only) => void,
  ) =>
    (['both', 'yes', 'no'] as const).map((key) => ({
      key,
      label: labels[key],
      selected: (picked ?? 'both') === key,
      onPress: () => pick(key === 'both' ? null : key),
    }));
  const filtered = query.length > 0 || project !== null || answered !== null || starred !== null || video;

  const footer = (
    <View>
      {found.loading && lines.length === 0 ? (
        <ActivityIndicator style={styles.spinner} color={appearance.mutedGlyph} />
      ) : null}
      {found.more ? <ActivityIndicator style={styles.spinner} color={appearance.mutedGlyph} /> : null}
      {found.building !== null ? (
        <Text style={[styles.note, { color: appearance.muted }]}>
          {LivePagesCopy.building(found.building.checked, found.building.total)}
        </Text>
      ) : null}
      {found.older.length > 0 ? (
        <Text style={[styles.note, { color: appearance.muted }]}>{LivePagesCopy.older(names(found.older))}</Text>
      ) : null}
      {found.overSsh.length > 0 ? (
        <Text style={[styles.note, { color: appearance.muted }]}>{LivePagesCopy.overSsh(names(found.overSsh))}</Text>
      ) : null}
      {found.silent.length > 0 ? (
        <NoticeCard
          tone="error"
          style={styles.notice}
          title={LivePagesCopy.silentTitle}
          detail={LivePagesCopy.silent(names(found.silent))}
          action={{ label: LivePagesCopy.retry, onPress: found.refresh }}
          alreadyMasked
        />
      ) : null}
    </View>
  );
  const listed = found.older.length + found.overSsh.length + found.silent.length < machines.length;
  const empty =
    machines.length === 0 ? (
      <NoticeCard style={styles.notice} title={LivePagesCopy.noComputerTitle} detail={LivePagesCopy.noComputer} />
    ) : found.loading || !listed ? null : filtered ? (
      <NothingFound title={LivePagesCopy.nothingTitle} detail={LivePagesCopy.nothing} />
    ) : (
      <NoticeCard icon="file-type-html" style={styles.notice} title={LivePagesCopy.emptyTitle} detail={LivePagesCopy.empty} />
    );

  return (
    <KeyboardAvoidingContainer style={[find.page, { paddingBottom: keyboardOpen ? 0 : insets.bottom }]}>
      <View style={[find.toolbar, styles.toolbar]}>
        <View style={[find.field, styles.field]}>
          <SearchGlyph size={16} color={appearance.mutedGlyph} />
          <TextInput
            keyboardAppearance={appearance.light ? 'light' : 'dark'}
            value={typed}
            onChangeText={setTyped}
            placeholder={LivePagesCopy.placeholder}
            placeholderTextColor={appearance.muted}
            style={find.input}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            returnKeyType="search"
            submitBehavior="blurAndSubmit"
            accessibilityLabel={LivePagesCopy.placeholder}
          />
          {typed.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={LivePagesCopy.clear}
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
            project === null ? LivePagesCopy.allProjects : shown(project.name),
            project !== null,
            LivePagesCopy.project,
            () => setSheet('project'),
          )}
          {chip(answeredLabel[answered ?? 'both'], answered !== null, LivePagesCopy.answeredTitle, () =>
            setSheet('answered'),
          )}
          {chip(starredLabel[starred ?? 'both'], starred !== null, LivePagesCopy.starredTitle, () =>
            setSheet('starred'),
          )}
          {chip(LivePagesCopy.video, video, LivePagesCopy.video, () => narrow({ video: !video }), false)}
        </ScrollView>
      </View>
      <FlatList
        ref={list}
        style={[styles.list, listEdges.scroll]}
        contentContainerStyle={[styles.listContent, listEdges.content]}
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
        data={width === 0 ? [] : lines}
        keyExtractor={(line) => line.key}
        renderItem={({ item, index }) =>
          'heading' in item ? (
            <View style={styles.heading}>
              <Text style={[styles.headingText, { color: appearance.muted }]} accessibilityRole="header">
                {item.heading}
              </Text>
              {index === 0 && !found.loading ? (
                <Text style={[styles.count, { color: appearance.muted }]} accessibilityLiveRegion="polite">
                  {LivePagesCopy.count(found.total)}
                </Text>
              ) : null}
            </View>
          ) : (
            <View style={styles.row}>
              {item.cards.map((page) => (
                <PageCard
                  key={`${page.machineId}:${page.id}`}
                  page={page}
                  computer={severalComputers ? labelOf(page.machineId) : ''}
                  matcher={matcher}
                  shown={shown}
                  nowMs={nowMs}
                  styles={cardStyles}
                  onOpen={open}
                />
              ))}
              {/* Empty places keep the last row's cards as wide as the others. */}
              {Array.from({ length: columns - item.cards.length }, (_unused, at) => (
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
            refreshing={found.loading && lines.length > 0 && query.length === 0}
            onRefresh={found.refresh}
            tintColor={appearance.mutedGlyph}
            colors={[appearance.foreground]}
            progressBackgroundColor={appearance.card}
          />
        }
        ListEmptyComponent={empty ?? undefined}
        ListFooterComponent={footer}
      />

      <ProjectSheet
        visible={sheet === 'project'}
        projects={found.projects}
        picked={project}
        shown={shown}
        onPick={(choice) => narrow({ project: choice })}
        onClose={() => setSheet(null)}
      />
      {answeredSheet.mounted ? (
        <ActionSheet
          visible={sheet === 'answered'}
          title={LivePagesCopy.answeredTitle}
          items={choices(answeredLabel, answered, (value) => narrow({ answered: value }))}
          onClose={() => setSheet(null)}
          onClosed={answeredSheet.done}
        />
      ) : null}
      {starredSheet.mounted ? (
        <ActionSheet
          visible={sheet === 'starred'}
          title={LivePagesCopy.starredTitle}
          items={choices(starredLabel, starred, (value) => narrow({ starred: value }))}
          onClose={() => setSheet(null)}
          onClosed={starredSheet.done}
        />
      ) : null}
    </KeyboardAvoidingContainer>
  );
}

/** The project filter: the projects that have Live pages, the ones with the most first. */
function ProjectSheet(props: {
  visible: boolean;
  projects: readonly ProjectChoice[];
  picked: ProjectChoice | null;
  shown: (text: string) => string;
  onPick: (choice: ProjectChoice | null) => void;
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
  projects: readonly ProjectChoice[];
  picked: ProjectChoice | null;
  shown: (text: string) => string;
  onPick: (choice: ProjectChoice | null) => void;
  onClose: () => void;
  onClosed: () => void;
}) {
  const { appearance, styles: find } = useFindStyles();
  const [typed, setTyped] = useState('');
  const needle = typed.trim().toLowerCase();
  const listed = projects.filter((choice) => choice.name.toLowerCase().includes(needle));
  const close = (): void => {
    setTyped('');
    onClose();
  };
  const pick = (choice: ProjectChoice | null): void => {
    setTyped('');
    onPick(choice);
  };
  return (
    <BottomSheet visible={visible} onClose={close} onClosed={onClosed}>
      <Text style={find.sheetTitle}>{LivePagesCopy.project}</Text>
      <TextInput
        keyboardAppearance={appearance.light ? 'light' : 'dark'}
        value={typed}
        onChangeText={setTyped}
        placeholder={LivePagesCopy.projectsPlaceholder}
        placeholderTextColor={appearance.muted}
        style={find.sheetField}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        accessibilityLabel={LivePagesCopy.projectsPlaceholder}
      />
      {needle.length === 0 ? (
        <SheetRow checked={picked === null} label={LivePagesCopy.allProjects} onPress={() => pick(null)} />
      ) : null}
      {listed.map((choice) => (
        <SheetRow
          key={Object.entries(choice.ids).join()}
          checked={picked !== null && picked.name === choice.name}
          label={shown(choice.name)}
          detail={LivePagesCopy.count(choice.count)}
          onPress={() => pick(choice)}
        />
      ))}
      {listed.length === 0 ? <Text style={find.empty}>{LivePagesCopy.noProjects}</Text> : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  toolbar: { paddingHorizontal: 0 },
  field: { marginHorizontal: 12 },
  chips: { gap: 6, paddingHorizontal: 12 },
  chipLabel: { maxWidth: 200 },
  list: { flex: 1 },
  listContent: { flexGrow: 1, paddingHorizontal: 12, paddingBottom: 24, gap: GAP },
  row: { flexDirection: 'row', gap: GAP, alignItems: 'stretch' },
  space: { flex: 1 },
  heading: { flexDirection: 'row', alignItems: 'baseline', gap: 12, paddingTop: 10, paddingHorizontal: 2 },
  headingText: { flex: 1, fontSize: 12, fontWeight: '600' },
  count: { fontSize: 12, fontVariant: ['tabular-nums'] },
  note: { fontSize: 12.5, lineHeight: 18, textAlign: 'center', paddingHorizontal: 16, paddingVertical: 10 },
  notice: { marginVertical: 12 },
  spinner: { paddingVertical: 16 },
});
