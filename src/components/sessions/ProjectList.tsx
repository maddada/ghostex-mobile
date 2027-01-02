/**
 * The Sessions page's project list: projects, their headings and chats as flat rows (`projectListRows`), drawn the same
 * under both tops of the page. Every action goes back to SessionsScreen through `ProjectListActions`.
 *
 * On the session wall (`tileColumns`) each run of chats is a row of tiles (`screens/wall/`); the other rows stay.
 *
 * CDXC:Sessions 2026-12-28 DECISION: The user, of the calmer list of 2026-12-27: "There is no way to separate pinned
 * from sessions from parked, for example, so all of them are expanded all the time", and "I cannot tell that these
 * sessions are under that project". Of four looks they picked "Arrows": an arrow in front of a project, a group and a
 * coordinator, always a heading over each part of a project, and a project's rows moved in under its name. The rows look
 * like the ones before the calmer list (ChatRow.tsx) and "the title row of each project" stays as the calmer list had it.
 * This supersedes the one left edge and the one text size of 2026-12-27, headings that left while they were open, and a
 * project without a header because the page's title named it.
 *
 * CDXC:Sessions 2026-12-29 DECISION: The headings lost their arrow: "for the words 'pinned sessions parked' (like these
 * labels), remove the chevron for them. We don't need the chevron there." A tap on the word still folds what is under it.
 *
 * CDXC:Sessions 2026-12-29 DECISION: A closed project or project group says how its chats are, not how many it has:
 * "same for number of sessions on the right for project", of a number called useless under the page's title.
 *
 * CDXC:Sessions 2026-12-27 DECISION: An open project's header has two buttons, ⋯ and a + with everything that can be
 * started in it. The user picked "Terminal button in the + menu", which supersedes the header's own terminal button
 * (2026-10-20) and the agent button beside its menu (2026-10-08) for the phone's project list.
 */

import { BellOffGlyph } from '../../notifications/icons';
import { createContext, memo, useContext, useMemo, useRef, type ReactElement, type ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';

import { useWasmMaskedText } from '../../broadcast/wasmMask';
import type { GlyphName } from '../../chat/native/cards/icons';
import { CHATS_LABEL, CHATS_SPOKEN_LABEL } from '../../contract/chief';
import type {
  CollectionHeaderItem,
  GroupHeaderItem,
  ProjectHeaderItem,
  SessionItem,
  SessionKindLabelItem,
  StateCardItem,
  TileStatusCounts,
} from '../../contract/grouping';
import type { GhostexAgentLauncher, GhostexMobileSummary } from '../../contract/mobileSummary';
import { SessionsPageCopy } from '../../copy/sessionsPage';
import { t } from '../../i18n';
import SessionTile from '../../screens/wall/SessionTile';
import WallTileRow from '../../screens/wall/WallTileRow';
import { useSettingsStore, useWordsInUse } from '../../settings/store';
import { colorWithOpacity } from '../../theme/palette';
import type { SidebarAppearance } from '../../theme/sidebarAppearance';
import { NoticeCard } from '../common/NoticeCard';
import { useAllAway, useAwayOpacity, useAwayValue, withAwayWords } from './AwayMark';
import ChatRow, {
  CHAT_ROW_HEIGHT,
  FoldArrow,
  LIST_EDGE,
  LIST_GAP,
  LIST_ICON,
  LIST_MARGIN,
  LIST_STEP,
  type ChatRowActions,
} from './ChatRow';
import { ChiefPlaceholderRow } from './ChiefRow';
import type { MenuAnchor } from './ContextMenu';
import {
  FolderGlyph,
  LaptopOffGlyph,
  MessageGlyph,
  MoreGlyph,
  PlusGlyph,
} from './icons';
import { GbotTile } from './GbotFace';
import { ListLoading } from './ListLoading';
import { noteLongPress } from './longPressHint';
import { ProjectFolderRows, ProjectFoldersChip } from './ProjectFolders';
import { FILLERS, isFiller } from './listFold/FoldCell';
import type { ProjectListRow } from './projectListRows';
import { collectionHeaderTint, inkStyleSheets, inkWash, ProjectIcon, projectRailColor, useSidebarInk } from './rows';
import { SectionActiveRing } from './SectionKindLabelRow';
import StatusDotStack from './StatusDotStack';
import type { WorkChipActions } from './WorkChips';

export type ProjectListActions = {
  toggleProject: (machineId: string, header: ProjectHeaderItem) => void;
  toggleCollection: (machineId: string, header: CollectionHeaderItem) => void;
  toggleGroup: (machineId: string, item: GroupHeaderItem) => void;
  toggleSessionKind: (machineId: string, item: SessionKindLabelItem) => void;
  /** `machineId`: the computer whose list this is, not the one the coordinator runs on. */
  toggleCoordinator: (machineId: string, item: SessionItem) => void;
  toggleCoordinatorOlder: (machineId: string, coordinatorKey: string) => void;
  /** The folder chip: a project's folder rows; on a closed project it opens the project with them. */
  toggleFolders: (machineId: string, header: ProjectHeaderItem) => void;
  openSession: (machineId: string, item: SessionItem) => void;
  sessionMenu: (machineId: string, item: SessionItem, anchor: MenuAnchor) => void;
  projectMenu: (machineId: string, header: ProjectHeaderItem) => void;
  collectionMenu: (machineId: string, header: CollectionHeaderItem) => void;
  groupMenu: (machineId: string, item: GroupHeaderItem) => void;
  /** Only the Parked heading has a menu. */
  parkedMenu: (machineId: string, item: SessionKindLabelItem) => void;
  launchPrimary: (machineId: string, header: ProjectHeaderItem, agent: GhostexAgentLauncher) => void;
  createProjectTerminal: (machineId: string, header: ProjectHeaderItem) => void;
  createGroupTerminal: (machineId: string, item: GroupHeaderItem) => void;
  agentMenu: (machineId: string, header: ProjectHeaderItem) => void;
  /** The slashed computer of a project whose folder is missing: its sheet (contract/folderProblem.ts). */
  folderMark: (machineId: string, header: ProjectHeaderItem) => void;
  /** A GBot's name: its main chat, made when it has none. */
  openGbot: (machineId: string, header: ProjectHeaderItem) => void;
  /** A GBot's +: another chat with it. */
  newGbotChat: (machineId: string, header: ProjectHeaderItem) => void;
  /** A press on one of a project's folder rows (ProjectFolders.tsx): its menu; null is the main folder. */
  folderMenu: (machineId: string, header: ProjectHeaderItem, folder: string | null) => void;
  /** Ghostex AI's "Ask anything" row: starts the computer's Ghostex AI on its default agent. */
  openHomeChief: (machineId: string) => void;
  /** Its long press: opens Earlier Chats even while no chat is open. */
  openHomeChiefMenu: (machineId: string) => void;
  /** A state card's main button (its label is the item's `actionHint`). */
  stateCard: (machineId: string, item: StateCardItem) => void;
  /** An empty list's Try again: reads the computer again. */
  stateCardRetry: (machineId: string) => void;
  workChipActions: (machineId: string, item: SessionItem) => WorkChipActions | undefined;
};

export type ProjectListInput = {
  /** The open session's attachSessionKey (`<machineId>:<sessionId>`). */
  selectedSessionKey: string | null;
  appearance: SidebarAppearance;
  groupsOpacityPercent: number;
  summaryOf: (machineId: string) => GhostexMobileSummary | null;
  /** The session a voice call on the phone is about right now, if any. */
  voiceCallSessionKey: string | null;
  primaryAgent: (header: ProjectHeaderItem) => GhostexAgentLauncher | null;
  /** A failure card the page's line about computers already says is drawn as nothing. */
  hideStateCard: (machineId: string, item: StateCardItem) => boolean;
  actions: ProjectListActions;
  /** The session wall: sessions as tiles, this many side by side; null for rows. */
  tileColumns: number | null;
  /** The open Space's tile shows its first project's icon, so no project header draws one (spaces/firstProjectIcon.ts). */
  hideProjectIcons: boolean;
};

const countsOf = (header: TileCounts): TileCounts => ({
  workingCount: header.workingCount,
  attentionCount: header.attentionCount,
  questionCount: header.questionCount,
  approvalCount: header.approvalCount,
  backgroundWorkCount: header.backgroundWorkCount,
});
type TileCounts = Pick<
  TileStatusCounts,
  'workingCount' | 'attentionCount' | 'questionCount' | 'approvalCount' | 'backgroundWorkCount'
>;
const anyOf = (counts: TileCounts): boolean => Object.values(countsOf(counts)).some((count) => count > 0);

type DrawRow = (row: ProjectListRow) => ReactElement | null;

/** How a row is drawn now. It changes with every drawing of the page, and not when something in the list folds. */
export const DrawRowContext = createContext<DrawRow>(() => null);

const Row = memo(function Row({ row }: { row: ProjectListRow }) {
  return useContext(DrawRowContext)(row);
});

/** What the list is given: its rows, and the empty ones after them (listFold/FoldCell.tsx `FILLERS`). */
export type ProjectListEntry = ProjectListRow | { kind: 'filler'; machineId: ''; key: string };
const FILLER_ROWS = FILLERS.map((key): ProjectListEntry => ({ kind: 'filler', machineId: '', key }));

export const withFillers = (rows: readonly ProjectListRow[]): ProjectListEntry[] => [...rows, ...FILLER_ROWS];
export const projectListKey = (row: ProjectListEntry): string =>
  isFiller(row.key) ? row.key : `${row.machineId}:${row.key}`;
export const renderProjectListRow = ({ item }: { item: ProjectListEntry }): ReactElement | null =>
  item.kind === 'filler' ? null : <Row row={item} />;

/** Draws a row with what the page knows; `input` is a new one with every drawing of the page. */
export function useDrawRow(input: ProjectListInput): DrawRow {
  const words = useWordsInUse();
  // The rows keep one set of callbacks, which read what the page last drew with.
  const latest = useRef(input);
  latest.current = input;
  const chat = useMemo(
    (): ChatRowActions => ({
      open: (item) => latest.current.actions.openSession(item.machineId, item),
      menu: (item, anchor) => {
        noteLongPress();
        latest.current.actions.sessionMenu(item.machineId, item, anchor);
      },
      toggleThreads: (item, listMachineId) => latest.current.actions.toggleCoordinator(listMachineId, item),
      work: (item) => latest.current.actions.workChipActions(item.machineId, item),
    }),
    [],
  );
  return useMemo(
    (): DrawRow => (row) => {
      const { selectedSessionKey, appearance, voiceCallSessionKey, actions, summaryOf, groupsOpacityPercent } = input;
      // A group's own rows stand one step further in.
      const edge = LIST_EDGE + (row.inGroup === true ? LIST_STEP : 0);
      const drawn = ((): ReactElement | null => {
        switch (row.kind) {
          case 'chief':
          case 'chat': {
            const { item } = row;
            const elsewhere = row.kind === 'chief' ? row.elsewhere : null;
            if (item === null) {
              return (
                <ChiefPlaceholderRow
                  elsewhere={elsewhere}
                  onPress={() => actions.openHomeChief(row.machineId)}
                  onLongPress={() => actions.openHomeChiefMenu(row.machineId)}
                />
              );
            }
            const key = `${item.machineId}:${item.session.sessionId}`;
            const summary = summaryOf(item.machineId);
            return (
              <ChatRow
                item={item}
                elsewhere={elsewhere}
                active={selectedSessionKey === key || item.nesting?.containsActive === true}
                listMachineId={row.machineId}
                // Ghostex AI stands where a project's name does, so its flower is under the projects' icons.
                edge={row.kind === 'chief' ? LIST_EDGE - LIST_GAP : edge}
                surface={appearance.background}
                customSessionTags={summary?.customSessionTags}
                dimSleeping={summary?.dimSleepingSessions === true}
                voiceCall={voiceCallSessionKey === key}
                answersOffers={
                  item.session.work?.offerCleanup === true &&
                  actions.workChipActions(item.machineId, item) !== undefined
                }
                actions={chat}
              />
            );
          }
          case 'project':
            return <ProjectHeader row={row} input={input} />;
          case 'underHeader':
            return <UnderHeader row={row} actions={actions} />;
          case 'group':
            return <GroupHeader row={row} actions={actions} surface={appearance.background} />;
          case 'collection':
            return <CollectionHeader row={row} actions={actions} appearance={appearance} />;
          case 'heading':
            return (
              <Heading
                row={row}
                edge={edge}
                surface={appearance.background}
                active={row.item.status.sessionIds.some((id) => `${row.machineId}:${id}` === selectedSessionKey)}
                actions={actions}
              />
            );
          case 'older':
            return (
              <QuietRow
                text={row.item.label}
                indent={edge + (row.item.depth + 2) * LIST_STEP}
                onPress={() => actions.toggleCoordinatorOlder(row.machineId, row.item.coordinatorKey)}
              />
            );
          case 'empty': {
            const { header } = row;
            if (header === null) return <QuietRow text={row.text} indent={LIST_MARGIN} />;
            if (header.gbot !== undefined) {
              const open = (): void => actions.openGbot(...acting(row.machineId, header));
              return <QuietRow text={SessionsPageCopy.sayHi} indent={edge} onPress={open} />;
            }
            // The project's remembered agent (GitHub #1426); a terminal only when no agent is offered.
            const [machineId, target] = acting(row.machineId, header);
            return (
              <QuietRow
                text={row.text}
                indent={edge}
                lead={<PlusGlyph size={18} color={appearance.muted} />}
                onPress={() => {
                  const agent = latest.current.primaryAgent(header);
                  if (agent !== null) actions.launchPrimary(machineId, target, agent);
                  else actions.createProjectTerminal(machineId, target);
                }}
              />
            );
          }
          case 'tiles':
            return (
              <View style={styles.tiles}>
                <WallTileRow firstKey={row.items[0]!.key} columns={row.columns}>
                  {row.items.map((item) => (
                    <SessionTile
                      key={item.key}
                      item={item}
                      sessionKey={`${item.machineId}:${item.session.sessionId}`}
                      appearance={appearance}
                      onPress={() => chat.open(item)}
                      onMenu={(anchor) => chat.menu(item, anchor)}
                    />
                  ))}
                </WallTileRow>
              </View>
            );
          case 'state':
            return input.hideStateCard(row.machineId, row.item) ? null : (
              <StateCard row={row} actions={actions} />
            );
        }
      })();
      if (drawn === null || row.rail === undefined) return drawn;
      const tint = row.kind === 'collection' ? collectionHeaderTint : projectRailColor;
      const rail = colorWithOpacity(projectRailColor(row.rail, appearance.background), groupsOpacityPercent);
      return (
        <View
          style={
            row.kind === 'collection'
              ? { backgroundColor: colorWithOpacity(tint(row.rail, appearance.background), groupsOpacityPercent) }
              : null
          }
        >
          {drawn}
          <View pointerEvents="none" style={[styles.rail, { backgroundColor: rail }]} />
        </View>
      );
    },
    // `words` is the language the rows speak.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chat, input, words],
  );
}

/**
 * Where a header's creating actions go: in the one list of every computer, the copy of the entry a session last
 * started in (`actionTarget`, contract/mergedComputers.ts), as the desktop's header does; else the list's own.
 */
function acting<H extends ProjectHeaderItem | GroupHeaderItem>(machineId: string, header: H): [string, H] {
  return header.actionTarget === undefined
    ? [machineId, header]
    : [header.actionTarget.machineId, { ...header, projectId: header.actionTarget.projectId }];
}

/** A header button: as tall as its row, wide enough for a finger. */
function HeaderButton({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed ? styles.buttonPressed : null]}
    >
      {children}
    </Pressable>
  );
}

/** What a project, a session group and a project group share: an arrow, an icon, the name, what stands at its right. */
function HeaderRow({
  title,
  spoken,
  lead,
  collapsed,
  containsActive,
  counts,
  surface,
  first = false,
  small = false,
  muted = false,
  away = false,
  value,
  onToggle,
  onOpen,
  onMenu,
  beside,
  buttons,
}: {
  title: string;
  /** What a screen reader says in place of the title. */
  spoken?: string;
  lead: ReactNode;
  collapsed: boolean;
  /** Closed with the open session inside. */
  containsActive: boolean;
  counts: TileCounts;
  surface: string;
  first?: boolean;
  /** A group inside a project. */
  small?: boolean;
  muted?: boolean;
  /** None of its chats' computers can be reached, so what a closed one says of them is dim like they are. */
  away?: boolean;
  value?: { text: string };
  onToggle: () => void;
  /** What a tap on the name opens, which leaves folding to the arrow. */
  onOpen?: () => void;
  onMenu: () => void;
  beside?: ReactNode;
  buttons?: ReactNode;
}) {
  const ink = useSidebarInk();
  const inkStyle = inkStyles(ink);
  const shownTitle = useWasmMaskedText(title);
  const endOpacity = useAwayOpacity(away);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={withAwayWords(spoken ?? shownTitle, value)}
      accessibilityState={{ expanded: !collapsed }}
      onPress={onOpen ?? onToggle}
      onLongPress={() => {
        noteLongPress();
        onMenu();
      }}
      style={({ pressed }) => [
        styles.header,
        small ? styles.group : null,
        first ? null : styles.headerApart,
        containsActive ? inkStyle.active : pressed ? inkStyle.pressed : null,
      ]}
    >
      {onOpen === undefined ? (
        <View style={small ? styles.lead : null}>
          <FoldArrow collapsed={collapsed} />
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={collapsed ? SessionsPageCopy.showChats : SessionsPageCopy.hideChats}
          accessibilityState={{ expanded: !collapsed }}
          hitSlop={{ top: 12, bottom: 12, left: LIST_EDGE, right: 6 }}
          onPress={onToggle}
        >
          <FoldArrow collapsed={collapsed} />
        </Pressable>
      )}
      {lead === null ? null : <View style={[styles.lead, muted ? styles.muted : null]}>{lead}</View>}
      <Text
        style={[
          styles.headerName,
          small ? styles.groupName : null,
          { color: ink.selectedText },
          muted ? styles.muted : null,
        ]}
        numberOfLines={2}
      >
        {shownTitle}
      </Text>
      {muted ? <BellOffGlyph size={16} color={ink.muted} /> : null}
      {beside}
      {collapsed ? (
        <Animated.View style={[styles.end, styles.headerEnd, { opacity: endOpacity }]}>
          {anyOf(counts) ? <StatusDotStack {...countsOf(counts)} ringColor={surface} /> : null}
        </Animated.View>
      ) : (
        <View style={styles.buttons}>{buttons}</View>
      )}
    </Pressable>
  );
}

function ProjectHeader({
  row,
  input,
}: {
  row: Extract<ProjectListRow, { kind: 'project' }>;
  input: ProjectListInput;
}) {
  const { header, machineId } = row;
  const { actions, hideProjectIcons, appearance } = input;
  const ink = useSidebarInk();
  const showIcons = useSettingsStore((state) => state.settings.sessionsShowProjectIcons);
  const chats = header.isNoProject === true;
  const bot = header.gbot;
  const title = chats ? t(CHATS_LABEL) : header.title;
  const shownTitle = useWasmMaskedText(title);
  const menu = (): void => actions.projectMenu(...acting(machineId, header));
  const problem = header.folderProblem;
  // An open project's chats say it themselves.
  const computers = header.chatsOn ?? header.machineIds ?? [acting(machineId, header)[0]];
  const away = useAllAway(computers) && (header.collapsed || header.sessionCount === 0);
  const awayValue = useAwayValue(computers[0], away);
  // A GBot's face always shows: it is what tells a bot from a project.
  const lead = bot !== undefined ? (
    <GbotTile bot={bot} size={LIST_ICON} />
  ) : hideProjectIcons ? null : chats ? (
    <MessageGlyph size={LIST_ICON} color={ink.muted} />
  ) : showIcons ? (
    <ProjectIcon icon={header.icon} title={shownTitle} size={LIST_ICON} />
  ) : null;
  return (
    <HeaderRow
      title={title}
      spoken={chats ? t(CHATS_SPOKEN_LABEL) : undefined}
      lead={lead}
      muted={header.muted}
      away={away}
      value={awayValue}
      collapsed={header.collapsed}
      containsActive={header.containsActive}
      counts={header}
      surface={appearance.background}
      first={row.first}
      onToggle={() => actions.toggleProject(machineId, header)}
      onOpen={bot === undefined ? undefined : () => actions.openGbot(...acting(machineId, header))}
      onMenu={menu}
      beside={
        <>
          {chats || bot !== undefined ? null : (
            <ProjectFoldersChip
              machineId={machineId}
              header={header}
              onToggle={() => actions.toggleFolders(machineId, header)}
            />
          )}
          {problem === undefined ? null : (
            <View style={styles.besideButton}>
              <HeaderButton
                label={problem.quiet ? `${shownTitle}: drive not connected` : `${shownTitle}: folder missing, fix it`}
                onPress={() => actions.folderMark(machineId, header)}
              >
                {/* Amber, apart from the soft red of an offline computer (desktop folder_mark.rs); grey while its drive is away. */}
                <LaptopOffGlyph size={18} color={problem.quiet ? ink.muted : ink.light ? '#b8650a' : '#e8a33d'} />
              </HeaderButton>
            </View>
          )}
        </>
      }
      buttons={
        <>
          <HeaderButton label={SessionsPageCopy.options(shownTitle)} onPress={menu}>
            <MoreGlyph size={18} color={ink.muted} />
          </HeaderButton>
          <HeaderButton
            label={bot === undefined ? SessionsPageCopy.startIn(shownTitle) : SessionsPageCopy.newChat}
            onPress={() => (bot === undefined ? actions.agentMenu : actions.newGbotChat)(...acting(machineId, header))}
          >
            <PlusGlyph size={20} color={ink.text} />
          </HeaderButton>
        </>
      }
    />
  );
}

function GroupHeader({
  row,
  actions,
  surface,
}: {
  row: Extract<ProjectListRow, { kind: 'group' }>;
  actions: ProjectListActions;
  surface: string;
}) {
  const { item, machineId } = row;
  const ink = useSidebarInk();
  const shownTitle = useWasmMaskedText(item.title);
  const menu = (): void => actions.groupMenu(...acting(machineId, item));
  return (
    <HeaderRow
      title={item.title}
      lead={<FolderGlyph size={18} color={ink.muted} />}
      small
      collapsed={item.collapsed}
      containsActive={item.containsActive}
      counts={item.status}
      surface={surface}
      onToggle={() => actions.toggleGroup(machineId, item)}
      onMenu={menu}
      buttons={
        <>
          <HeaderButton label={SessionsPageCopy.options(shownTitle)} onPress={menu}>
            <MoreGlyph size={18} color={ink.muted} />
          </HeaderButton>
          <HeaderButton
            label={`New terminal in ${shownTitle}`}
            onPress={() => actions.createGroupTerminal(...acting(machineId, item))}
          >
            <PlusGlyph size={20} color={ink.text} />
          </HeaderButton>
        </>
      }
    />
  );
}

function CollectionHeader({
  row,
  actions,
  appearance,
}: {
  row: Extract<ProjectListRow, { kind: 'collection' }>;
  actions: ProjectListActions;
  appearance: SidebarAppearance;
}) {
  const { header, machineId } = row;
  return (
    <HeaderRow
      title={header.title}
      lead={null}
      collapsed={header.collapsed}
      containsActive={header.containsActive}
      counts={header}
      surface={appearance.background}
      first
      onToggle={() => actions.toggleCollection(machineId, header)}
      onMenu={() => actions.collectionMenu(machineId, header)}
    />
  );
}

/** A project's folders while their chip is open. */
function UnderHeader({
  row,
  actions,
}: {
  row: Extract<ProjectListRow, { kind: 'underHeader' }>;
  actions: ProjectListActions;
}) {
  const { header, machineId } = row;
  // The folders are this list's own copy's, so their menu acts there, not on `actionTarget`.
  return (
    <ProjectFolderRows
      machineId={machineId}
      header={header}
      onMenu={(folder) => actions.folderMenu(machineId, { ...header, actionTarget: undefined }, folder)}
    />
  );
}

/** Pinned, Sessions, Drafts, Parked, Snoozed, Working or Browser: a tap folds it, a hold on Parked opens its menu. */
function Heading({
  row,
  edge,
  surface,
  active,
  actions,
}: {
  row: Extract<ProjectListRow, { kind: 'heading' }>;
  edge: number;
  surface: string;
  active: boolean;
  actions: ProjectListActions;
}) {
  const { item, machineId } = row;
  const ink = useSidebarInk();
  const { collapsed, status } = item;
  const label = t(item.label);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: !collapsed }}
      accessibilityLabel={collapsed ? `${label}, ${status.count}` : label}
      onPress={() => actions.toggleSessionKind(machineId, item)}
      onLongPress={
        item.section !== 'parked'
          ? undefined
          : () => {
              noteLongPress();
              actions.parkedMenu(machineId, item);
            }
      }
      style={({ pressed }) => [styles.heading, { paddingLeft: edge }, pressed ? inkStyles(ink).pressed : null]}
    >
      <Text style={[styles.headingText, { color: ink.muted }]}>{label}</Text>
      {collapsed && active ? <SectionActiveRing /> : null}
      {collapsed ? (
        <View style={[styles.end, styles.headingEnd]}>
          {anyOf(status) ? <StatusDotStack {...countsOf(status)} ringColor={surface} /> : null}
          <Text style={[styles.count, { color: ink.muted }]}>{status.count}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** A quiet line in the list: a coordinator's older threads, a project's New Session. */
function QuietRow({
  text,
  indent,
  lead,
  onPress,
}: {
  text: string;
  indent: number;
  lead?: ReactNode;
  onPress?: () => void;
}) {
  const ink = useSidebarInk();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={onPress === undefined}
      onPress={onPress}
      style={({ pressed }) => [styles.quiet, { paddingLeft: indent }, pressed ? inkStyles(ink).pressed : null]}
    >
      {lead === undefined ? null : <View style={styles.lead}>{lead}</View>}
      <Text style={[styles.quietText, { color: ink.muted }]} numberOfLines={1}>
        {text}
      </Text>
    </Pressable>
  );
}

const STATE_CARD_ICON: Record<StateCardItem['variant'], GlyphName> = {
  noMachines: 'device-desktop',
  connecting: 'loader',
  failure: 'wifi-off',
  empty: 'inbox',
};

function StateCard({ row, actions }: { row: Extract<ProjectListRow, { kind: 'state' }>; actions: ProjectListActions }) {
  const { item, machineId } = row;
  if (item.variant === 'connecting') return <ListLoading />;
  return (
    <View style={styles.stateCard}>
      <NoticeCard
        icon={STATE_CARD_ICON[item.variant]}
        title={item.title}
        detail={item.body}
        action={
          item.actionHint.length > 0
            ? { label: item.actionHint, onPress: () => actions.stateCard(machineId, item) }
            : null
        }
        // An empty list (not the tag filter's, whose button clears it) can also be read again.
        secondaryAction={
          item.variant === 'empty' && item.tagFilter !== true
            ? { label: 'Try again', onPress: () => actions.stateCardRetry(machineId) }
            : null
        }
      />
    </View>
  );
}

const HEADER_HEIGHT = 46;
const HEADER_PADDING = 6;
const HEADER_BUTTON = 44;
/** How far the last button reaches over the list's margin. */
const BUTTON_OVER = 12;

const styles = StyleSheet.create({
  header: {
    minHeight: HEADER_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: LIST_GAP,
    // For a name of two lines.
    paddingVertical: HEADER_PADDING,
    paddingHorizontal: LIST_MARGIN,
  },
  headerApart: { marginTop: 14 },
  /** On its project's rows, its arrow in their icons' place. */
  group: { paddingLeft: LIST_EDGE },
  headerName: { flex: 1, minWidth: 0, fontSize: 17, lineHeight: 22, fontWeight: '600' },
  groupName: { fontSize: 15, lineHeight: 20 },
  lead: { width: LIST_ICON, alignItems: 'center' },
  end: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  /**
   * A header is as high open as closed, so a tap never moves the row under the finger: its buttons reach over its
   * padding, and what a closed one says at the right is as wide as the buttons, so a long name breaks at the same place.
   */
  headerEnd: { minWidth: 2 * HEADER_BUTTON - BUTTON_OVER, justifyContent: 'flex-end' },
  /** The last button's icon stands on the list's margin. */
  buttons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    width: 2 * HEADER_BUTTON,
    marginRight: -BUTTON_OVER,
    marginVertical: -HEADER_PADDING,
  },
  besideButton: { marginVertical: -HEADER_PADDING },
  button: { width: HEADER_BUTTON, height: HEADER_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  buttonPressed: { opacity: 0.5 },
  muted: { opacity: 0.5 },
  count: { fontSize: 15, lineHeight: 20, fontWeight: '300', fontVariant: ['tabular-nums'] },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: LIST_GAP,
    minHeight: 40,
    paddingTop: 11,
    paddingBottom: 7,
    paddingRight: LIST_MARGIN,
  },
  headingText: { fontSize: 15, lineHeight: 20, fontWeight: '300' },
  headingEnd: { marginLeft: 'auto' },
  quiet: {
    minHeight: CHAT_ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: LIST_GAP,
    paddingRight: LIST_MARGIN,
  },
  quietText: { flex: 1, minWidth: 0, fontSize: 14, lineHeight: 19 },
  tiles: { paddingHorizontal: LIST_MARGIN },
  stateCard: { paddingHorizontal: LIST_MARGIN, paddingVertical: 8 },
  /** A project group's colour beside everything in it. */
  rail: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3 },
});

const inkStyles = inkStyleSheets((ink) =>
  StyleSheet.create({
    active: { backgroundColor: ink.selected },
    pressed: { backgroundColor: inkWash(ink, 0.06) },
  }),
);
