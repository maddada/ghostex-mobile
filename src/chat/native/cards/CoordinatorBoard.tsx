/**
 * The Work panel's part for the agent: the groups the Inbox does not list (`useWorkGroups`), their rows as rows of the
 * Inbox (`asInboxRow`) and a work item's card over the panel (`WorkItemSheet`). Groups, rows, tags, folds and counts
 * come from the core (gx-chat-core `extras/coordinator_board`, where the user's decisions live). The panel itself is
 * `workPanel/WorkPanelFrame.tsx`, and `WorkDock` (`WorkCards.tsx`) puts its list together.
 */

import { Masked } from '../../../broadcast/Masked';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Animated, Easing, Platform, Pressable, ScrollView, Text, View } from 'react-native';

import type { ChatDocument } from '../../rust/document';
import type { UserAction } from '../../rust/actions';
import type { RustChat } from '../../rust/useRustChat';
import { SidebarPalette } from '../../../theme/palette';
import { Glyph, type GlyphName } from './icons';
import type { TablerIconComponent } from '../../../assets/tablerIcons.generated';
import { TagGlyph } from '../../../components/sessions/icons';
import { gitHostTerms, resolveGitHostProvider } from '../../../contract/gitProvider';
import { customSessionTagIcon, sessionTagIcon } from '../../../contract/sessionTags';
import { arr, asJson, isTrue, num, obj, realStr, str, type JsonRecord } from './json';
import { animateNextFold } from '../transcript/foldMotion';
import { nextOptimisticToggle, reconcileOptimisticToggle, type OptimisticToggle } from './optimisticToggle';
import { PROSE_SIZE, themedStyles, useTranscriptTheme } from '../transcript/theme';
import { useDropWaitingReply } from '../transcript/QuestionReply';
import { Sheet } from '../composer/Sheet';
import { LinkWords } from '../transcript/LinkWords';
import {
  boardActionRows,
  SnoozeLine,
  WorkAnswerLine,
  WorkDescription,
  askIdentity,
  snoozeChoiceSpoken,
  type WorkMenuRow,
} from './workItemParts';
import type { ReplyDraftScope } from './replyDrafts';
import { remoteWorkerNotice } from './remoteWorker';
import { AgentMark } from './agentMark';
import { ChatButton } from './primitives';
import { LandedLine, WorkDetails } from './WorkDetails';
import { shortAge } from './questionAge';
import { showAlert } from '../../../components/common/dialog/alert';
import { runSnoozeChoice } from '../../../components/common/dialog/pickSnoozeEnd';
import { useSheetMount } from '../../../components/common/useSheetMount';

/** A chip's words: what the link is, then its label ("PR #414", "MR !414", "Issue #12", "GHX-142"). */
function chipLabel(kind: string, label: string, provider?: unknown, url?: string): string {
  switch (kind) {
    case 'pr': {
      const terms = gitHostTerms(
        resolveGitHostProvider({
          provider: label.startsWith('!') ? 'gitlab' : provider,
          prUrl: url,
        }),
      );
      return `${terms.short} ${label}`;
    }
    case 'issue':
      return `Issue ${label}`;
    default:
      return label;
  }
}

/** A tag's tint (`BoardTag::tone`), or null for the muted chip. */
export function toneColor(tone: string): string | null {
  switch (tone) {
    case 'question':
      return SidebarPalette.ROW_QUESTION;
    case 'bad':
      return SidebarPalette.ROW_APPROVAL;
    case 'running':
    case 'warn':
      return '#c68a06';
    case 'good':
      return '#2fa865';
    case 'hold':
      return '#7fa1c4';
    case 'held':
    case 'merged':
      return '#8b78f0';
    case 'closed':
      return '#8a8f98';
    default:
      return null;
  }
}

/** The Blocked pill's id (gx-chat-core `BLOCKED_PILL`): a tap opens the board at Blocked. */
export const BLOCKED_PILL = 'boardBlocked';

/** The user's own tag on a card: the sidebar's glyph and colour (gx-chat-core `userTag`). */
function UserTagChip({ tag }: { tag: unknown }) {
  const styles = useStyles();
  const color = str(tag, 'color') || '#8e949d';
  const Icon = tagIcon(str(tag, 'icon'));
  return (
    <View accessibilityLabel={str(tag, 'title')} style={[styles.tag, { borderColor: `${color}73` }]}>
      <Icon size={12} color={color} />
      <Text style={styles.tagText} numberOfLines={1}>
        {str(tag, 'label')}
      </Text>
    </View>
  );
}

/** A tag's glyph from its asset name (`star-filled`, `brand-github`): a built-in's by its value,
 * a custom tag's by its catalog icon id. */
function tagIcon(icon: string): TablerIconComponent {
  const builtin: Record<string, string> = {
    'star-filled': 'favorite',
    'alert-triangle': 'high-priority',
    'arrow-down': 'low-priority',
    microscope: 'research',
    checkbox: 'todo',
    'player-play': 'in-progress',
    'test-pipe': 'testing',
    'barrier-block': 'blocked',
    'player-pause': 'on-hold',
    'circle-check': 'done',
    bug: 'bug',
    puzzle: 'feature',
    palette: 'design',
  };
  const tag = builtin[icon];
  if (tag !== undefined) return sessionTagIcon(tag) ?? TagGlyph;
  const id =
    icon === 'terminal-2' ? 'terminal' : icon.replace(/-([a-z0-9])/gu, (_, next: string) => next.toUpperCase());
  return customSessionTagIcon(id);
}

/** Which glyph a menu row draws (gx-chat-core `BoardMenuItem::icon`). */
function menuGlyph(icon: string): GlyphName {
  switch (icon) {
    case 'external-link':
    case 'message-plus':
    case 'circle-check':
    case 'tag':
    case 'trash':
    case 'arrow-back-up':
    case 'hash':
    case 'quote':
      return icon;
    default:
      return 'chevron-right';
  }
}

/** How long a copying row says "Copied" before the menu closes. */
const MENU_COPIED_MS = 900;

/**
 * A card's menu, opened in place under the held card: the core's rows (Open, Copy reference,
 * Reference in chat, Tags, Mark done, Remove or Restore), and Tags turning the list into the
 * sidebar's tags with a back row, as the desktop's menu reopens in place. In place rather than a
 * second sheet, which iOS cannot show over the board's own. A row that copies (the core's
 * `{type: "copyText", text}`, a dock row's `copy`) puts its words on the clipboard here and says
 * "Copied" in its place for a moment before the menu closes (`onCopied`).
 */
function CardMenu({
  row,
  workRows,
  tagOptions,
  tagsPage,
  onTags,
  onPick,
  onCopied,
}: {
  row: unknown;
  /** The dock's own rows for this item first: Show in chat, Dismiss, Snooze (`workItemParts.tsx`). */
  workRows: WorkMenuRow[];
  tagOptions: unknown[];
  tagsPage: boolean;
  onTags: (open: boolean) => void;
  onPick: (command: Record<string, unknown>) => void;
  onCopied: () => void;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const [snoozing, setSnoozing] = useState<Record<string, unknown>[] | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (copiedTimer.current !== null) clearTimeout(copiedTimer.current);
    },
    [],
  );
  const copy = (key: string, text: string) => {
    void Clipboard.setStringAsync(text);
    setCopied(key);
    if (copiedTimer.current !== null) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(onCopied, MENU_COPIED_MS);
  };
  const setTag = obj(obj(row)?.setTag);
  const current = str(row, 'tag');
  if (snoozing !== null) {
    return (
      <View style={styles.cardMenu}>
        <Pressable accessibilityRole="button" onPress={() => setSnoozing(null)} style={styles.cardMenuRow}>
          <Glyph name="chevron-left" size={15} color={P.cardMuted} />
          <Text style={[styles.cardMenuText, { color: P.cardMuted }]}>Snooze for</Text>
        </Pressable>
        {snoozing.map((choice, index) =>
          choice.separator === true ? (
            <SnoozeLine key="line" />
          ) : (
            <Pressable
              key={`snooze:${index}`}
              accessibilityRole="button"
              accessibilityLabel={snoozeChoiceSpoken(choice)}
              onPress={() =>
                runSnoozeChoice<Record<string, unknown>>(choice, (command) => {
                  setSnoozing(null);
                  onPick(command);
                })
              }
              style={styles.cardMenuRow}
            >
              <Glyph name="moon" size={15} color={P.cardMuted} />
              <Text style={styles.cardMenuText}>{str(choice, 'label')}</Text>
            </Pressable>
          ),
        )}
      </View>
    );
  }
  if (tagsPage && setTag !== null) {
    return (
      <View style={styles.cardMenu}>
        <Pressable accessibilityRole="button" onPress={() => onTags(false)} style={styles.cardMenuRow}>
          <Glyph name="chevron-left" size={15} color={P.cardMuted} />
          <Text style={[styles.cardMenuText, { color: P.cardMuted }]}>Tag As</Text>
        </Pressable>
        {current.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => onPick({ ...setTag, tag: '' })}
            style={styles.cardMenuRow}
          >
            <Glyph name="x" size={15} color={P.cardMuted} />
            <Text style={styles.cardMenuText}>No tag</Text>
          </Pressable>
        ) : null}
        {tagOptions.map((option) => {
          const value = str(option, 'value');
          const Icon = tagIcon(str(option, 'icon'));
          return (
            <Pressable
              key={value}
              accessibilityRole="button"
              accessibilityState={{ selected: value === current }}
              onPress={() => onPick({ ...setTag, tag: value })}
              style={styles.cardMenuRow}
            >
              <Icon size={15} color={str(option, 'color') || P.cardMuted} />
              <Text style={[styles.cardMenuText, styles.flex]}>{str(option, 'label')}</Text>
              {value === current ? <Glyph name="check" size={14} color={P.cardMuted} /> : null}
            </Pressable>
          );
        })}
      </View>
    );
  }
  return (
    <View style={styles.cardMenu}>
      {workRows.map((item) => {
        const key = `work:${item.label}`;
        return (
          <Pressable
            key={key}
            accessibilityRole="button"
            onPress={() =>
              item.snooze !== undefined
                ? setSnoozing(item.snooze)
                : item.copy !== undefined
                  ? copy(key, item.copy)
                  : item.command
                    ? onPick(item.command)
                    : undefined
            }
            style={styles.cardMenuRow}
          >
            <Glyph name={copied === key ? 'check' : (item.icon ?? 'dots')} size={15} color={P.foreground} />
            <Text style={[styles.cardMenuText, styles.flex]}>{copied === key ? 'Copied' : item.label}</Text>
            {item.snooze !== undefined ? <Glyph name="chevron-right" size={14} color={P.cardMuted} /> : null}
          </Pressable>
        );
      })}
      {arr(obj(row)?.menu).map((item, index) => {
        const destructive = isTrue(item, 'destructive');
        const color = destructive ? SidebarPalette.ROW_APPROVAL : P.foreground;
        const command = obj(obj(item)?.command);
        const tags = str(item, 'submenu') === 'tags';
        const key = `${index}:${str(item, 'label')}`;
        // Copy reference (gx-chat-core `coordinator_board.rs`, CDXC:SessionChat 2026-11-25 in
        // transcript/item_references.rs): the phone copies the words itself.
        const copyText = command !== null && str(command, 'type') === 'copyText' ? str(command, 'text') : null;
        const shownCopied = copied === key;
        return (
          <Pressable
            key={key}
            accessibilityRole="button"
            onPress={() =>
              tags
                ? onTags(true)
                : copyText !== null
                  ? copyText.length > 0
                    ? copy(key, copyText)
                    : undefined
                  : command !== null
                    ? onPick(command)
                    : undefined
            }
            style={styles.cardMenuRow}
          >
            {str(item, 'icon') === 'agent' ? (
              <AgentMark icon={str(row, 'agentIcon') || null} size={15} />
            ) : (
              <Glyph name={shownCopied ? 'check' : menuGlyph(str(item, 'icon'))} size={15} color={color} />
            )}
            <Text style={[styles.cardMenuText, styles.flex, { color }]}>
              {shownCopied ? 'Copied' : str(item, 'label')}
            </Text>
            {tags ? <Glyph name="chevron-right" size={14} color={P.cardMuted} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** A board pill's tap (gx-chat-core `show_item`): the card to show, once per `seq`. */
export type BoardFocus = {
  key: string;
  group?: string;
  seq: number;
  /** A tap on this phone named the group and the core has not answered yet: the board shows it unfolded already. */
  asked?: boolean;
};

/**
 * How long a jumped-to group's outline takes to blink twice (fade in and out, twice).
 *
 * CDXC:Coordinators 2026-11-25 DECISION:
 * User, of the Work panel opening at In progress from a status pill: "it's shifting the layout of
 * the in progress please lets not do this ... i just want a quick white outline that blinks twice
 * smoothly (fade in and out) on them", then the slower speed (Q4951) and "make the outline shifted
 * 10px from left/right/bottom please so it's not hugging items so close". The tinted box with its
 * padding is gone; an outline overlay sits outside the group, so nothing inside moves. Then, of
 * its bottom edge running into the next group's header: "please make it not overlap and also pls
 * make the color of the outline more transparent": the bottom edge is the group's own (its last
 * card's 8 pt margin below it) and the line peaks at GROUP_BLINK_PEAK. The desktop's
 * `GROUP_BLINK_FOR` (native_chat/coordinator_board.rs) matches.
 */
const GROUP_BLINK_MS = 1800;
/** The outline's opacity at the top of each blink: a soft line, not a full white one. */
const GROUP_BLINK_PEAK = 0.4;

/**
 * The outline a jumped-to group blinks with: absolute over the group (its own layout untouched),
 * white in dark mode and near black in light mode, two smooth fades in and out, then gone.
 */
function GroupBlinkOutline({ light }: { light: boolean }) {
  const blink = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const fade = (to: number) =>
      Animated.timing(blink, {
        toValue: to,
        duration: GROUP_BLINK_MS / 4,
        easing: Easing.inOut(Easing.sin),
        useNativeDriver: true,
      });
    const run = Animated.sequence([fade(GROUP_BLINK_PEAK), fade(0), fade(GROUP_BLINK_PEAK), fade(0)]);
    run.start();
    return () => run.stop();
  }, [blink]);
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: 0,
        // The Inbox's rows keep their words clear of their own edges, so it hugs none.
        left: 0,
        right: 0,
        bottom: 0,
        borderRadius: 8,
        borderWidth: 1.5,
        borderColor: light ? '#141414' : '#ffffff',
        opacity: blink,
      }}
    />
  );
}

/** A jumped-to title or row, outlined for a moment (`GroupBlinkOutline`) without moving anything. */
export function Blinks({ on, children }: { on: boolean; children: ReactNode }) {
  const P = useTranscriptTheme();
  return (
    <View>
      {children}
      {on ? <GroupBlinkOutline light={P.light} /> : null}
    </View>
  );
}

/** The id of the fold at the end of the list. */
const AGENT_FOLD = 'agent';

/** The folds a tapped count opens before the core answers (`BoardFocus.asked`): its group's, and the fold around it. */
function askedOpen(
  all: readonly JsonRecord[],
  fold: JsonRecord | null,
  focus: BoardFocus | null,
): Record<string, OptimisticToggle> {
  const asked = focus?.asked === true ? focus.group : undefined;
  if (asked === undefined) return {};
  const shut = all.filter(
    (one) => !isTrue(one, 'open') && (str(one, 'id') === asked || (one === fold && arr(fold?.groups).includes(asked))),
  );
  return Object.fromEntries(shut.map((one) => [str(one, 'id'), nextOptimisticToggle(undefined, true, false)]));
}

export type WorkGroup = { id: string; label: string; count: number; open: boolean; indented: boolean; rows: JsonRecord[] };

/**
 * The panel's groups under the Inbox: what the Inbox does not list, then "For the agent" with the groups the user has
 * no part in (gx-chat-core `work_panel::AGENT_FOLD`, with the user's decision; a chat core from before it lists those by
 * themselves). Every row of an open group, whatever the core folds behind "N more". `toggle` folds one at once, while
 * the core settles (desktop `board_group_open_overrides`).
 *
 * CDXC:Coordinators 2026-12-30 SEE-ALSO: the computer's panel leaves out the same groups (`work_panel::in_inbox`, drawn
 * by apps/desktop/src/app/native_chat/coordinator_board/dock.rs in the main repo).
 */
export function useWorkGroups(
  document: ChatDocument | null,
  dispatch: RustChat['dispatch'],
  focus: BoardFocus | null,
): { groups: WorkGroup[]; toggle: (id: string) => void } {
  const [overrides, setOverrides] = useState<Record<string, OptimisticToggle>>({});
  const board = obj(document?.coordinatorBoard);
  const coreGroups = board?.groups;
  const fold = obj(board?.agentFold);
  const all = useMemo(
    () => [...arr(coreGroups), ...(fold === null ? [] : [fold])].map(obj).filter((one): one is JsonRecord => one !== null),
    [coreGroups, fold],
  );
  // A jump opens its group in the core: what was folded here gives way. One asked for on this phone is open already,
  // before the core has answered, and while drawing, so that the panel finds the group to go to.
  const focusSeq = focus?.seq ?? null;
  const [jumpedFor, setJumpedFor] = useState<number | null>(null);
  if (focusSeq !== jumpedFor) {
    setJumpedFor(focusSeq);
    if (focusSeq !== null) setOverrides(askedOpen(all, fold, focus));
  }
  useEffect(() => {
    setOverrides((was) => {
      const next: Record<string, OptimisticToggle> = {};
      for (const [id, one] of Object.entries(was)) {
        const group = all.find((entry) => str(entry, 'id') === id);
        const kept = group === undefined ? undefined : reconcileOptimisticToggle(one, isTrue(group, 'open'));
        if (kept !== undefined) next[id] = kept;
      }
      const same = Object.keys(was).length === Object.keys(next).length && Object.keys(next).every((id) => next[id] === was[id]);
      return same ? was : next;
    });
  }, [all]);
  const isOpen = (group: JsonRecord) => overrides[str(group, 'id')]?.target ?? isTrue(group, 'open');
  const inInbox = (id: string) =>
    id === 'needs' || id === 'blocked' || (id === 'moving' && obj(obj(document?.workDock)?.beingBuilt) !== null);
  const inFold = arr(fold?.groups);
  const asGroup = (group: JsonRecord, indented: boolean): WorkGroup => ({
    id: str(group, 'id'),
    label: str(group, 'title') || str(group, 'label'),
    count: num(group, 'count') ?? 0,
    open: isOpen(group),
    indented,
    rows: arr(group.columnRows ?? group.rows)
      .map(obj)
      .filter((row): row is JsonRecord => row !== null),
  });
  const listed = all.filter((group) => group !== fold && !inInbox(str(group, 'id')));
  return {
    groups: [
      ...listed.filter((group) => !inFold.includes(str(group, 'id'))).map((group) => asGroup(group, false)),
      ...(fold === null ? [] : [{ ...asGroup(fold, false), rows: [] }]),
      ...(fold === null || !isOpen(fold)
        ? []
        : listed.filter((group) => inFold.includes(str(group, 'id'))).map((group) => asGroup(group, true))),
    ],
    toggle: (id) => {
      const group = all.find((entry) => str(entry, 'id') === id);
      if (group === undefined) return;
      animateNextFold();
      const coreOpen = isTrue(group, 'open');
      setOverrides((was) => ({ ...was, [id]: nextOptimisticToggle(was[id], !isOpen(group), coreOpen) }));
      dispatch({ type: 'toggleCoordinatorBoardGroup', group: id });
    },
  };
}

const ROW_STATUS: Record<string, string> = { hold: 'waiting', done: 'finished' };

/** A work item or thread as a row of the Inbox (`DockRow`): its mark, its title and when it last moved. */
export function asInboxRow(row: JsonRecord, group: string): JsonRecord {
  const agentIcon = str(row, 'agentIcon');
  return {
    key: str(row, 'key'),
    title: str(row, 'title'),
    age: str(row, 'age'),
    kind: agentIcon.length > 0 ? 'thread' : 'item',
    agentIcon,
    status: ROW_STATUS[group] ?? group,
  };
}

/** The work item whose card is open over the panel, and whether it opened on its actions (a long press). */
export type OpenWorkItem = { key: string; menu: boolean };

type WorkItemSheetProps = {
  item: OpenWorkItem | null;
  document: ChatDocument;
  chat: RustChat;
  scope: ReplyDraftScope | null;
  onClose: () => void;
};

/**
 * A work item's card over the Work panel: its whole text, links, steps and answers, and its actions behind the ⋯.
 * What leads elsewhere closes the card first and leaves the panel; what changes the item keeps the card.
 */
export function WorkItemSheet(props: WorkItemSheetProps) {
  const { mounted, done } = useSheetMount(props.item !== null);
  return mounted ? <WorkItemSheetBody {...props} onAfterClose={done} /> : null;
}

function WorkItemSheetBody({
  item,
  document,
  chat,
  scope,
  onClose,
  onAfterClose,
}: WorkItemSheetProps & { onAfterClose: () => void }) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const [menu, setMenu] = useState(false);
  const [tags, setTags] = useState(false);
  useEffect(() => {
    setMenu(item?.menu === true);
    setTags(false);
  }, [item]);
  const board = obj(document.coordinatorBoard);
  const row =
    item === null
      ? null
      : (arr(board?.groups)
          .flatMap((group) => arr(obj(group)?.columnRows ?? obj(group)?.rows))
          .map(obj)
          .find((one) => str(one, 'key') === item.key) ?? null);
  const openedSheet = useRef(false);
  if (row !== null) openedSheet.current = true;
  const gone = item !== null && row === null;
  useEffect(() => {
    if (gone) onClose();
    // Only the moment it goes matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone]);
  useEffect(() => {
    if (item === null && !openedSheet.current) onAfterClose();
  }, [item, onAfterClose]);
  // iOS presents nothing over a sheet that is still going away, so there it waits for that (`WorkDock`'s `replyAfterSheet`).
  const afterDismiss = useRef<(() => void) | null>(null);
  useDropWaitingReply(afterDismiss);
  const later = (then: () => void) => {
    if (Platform.OS === 'ios') afterDismiss.current = then;
    else then();
  };
  const run = (command: unknown) => {
    const type = str(command, 'type');
    if (type.length === 0) return;
    if (type === 'coordinatorBoardChange' || type === 'coordinatorBoardAnswer') {
      chat.dispatch(asJson(command) as unknown as UserAction);
      return;
    }
    // A thread on another computer: the phone talks only to the coordinator's computer.
    if (type === 'openCoordinatorThread' && str(command, 'serverId').trim().length > 0) {
      const notice = remoteWorkerNotice('another computer');
      showAlert(notice.title, notice.message);
      return;
    }
    onClose();
    later(() => chat.dispatch(asJson(command) as unknown as UserAction));
  };
  const actions = obj(row?.actions);
  const workRows = boardActionRows(actions);
  const hasMenu = workRows.length > 0 || arr(row?.menu).length > 0;
  const openThread = obj(row?.openThread);
  const restore = obj(row?.restore);
  const description = str(row, 'body');
  const answers = arr(row?.answers)
    .map(obj)
    .filter((answer): answer is JsonRecord => answer !== null);
  const pills = arr(row?.itemPills)
    .map(obj)
    .filter((pill): pill is JsonRecord => pill !== null);
  const line = pills.length > 0 ? str(row, 'openLine') : str(row, 'detail') || str(row, 'note');
  const age = shortAge(str(row, 'age'));
  return (
    <Sheet
      visible={row !== null}
      onClose={onClose}
      onDismissed={() => {
        const then = afterDismiss.current;
        afterDismiss.current = null;
        then?.();
      }}
      onAfterClose={onAfterClose}
      maxHeight="85%"
    >
      {row === null ? null : (
        <ScrollView style={styles.itemScroll} contentContainerStyle={styles.item}>
          <View style={styles.itemHead}>
            <LinkWords text={str(row, 'title')} runs={row.titleRuns} color={P.foreground} style={styles.itemTitle} />
            {age.length > 0 ? <Text style={styles.age}>{age}</Text> : null}
            {openThread !== null ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open the thread ${str(row, 'title')}`}
                hitSlop={9}
                onPress={() => run(openThread)}
                style={styles.agentButton}
              >
                <AgentMark icon={str(row, 'agentIcon') || null} size={14} />
              </Pressable>
            ) : null}
            {hasMenu ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="More"
                accessibilityState={{ expanded: menu }}
                hitSlop={9}
                onPress={() => {
                  animateNextFold();
                  setTags(false);
                  setMenu((was) => !was);
                }}
                style={styles.agentButton}
              >
                <Glyph name="dots" size={16} color={P.cardMuted} />
              </Pressable>
            ) : null}
          </View>
          <LandedLine row={row} expanded />
          {menu ? (
            <CardMenu
              row={row}
              workRows={workRows}
              tagOptions={arr(board?.tagOptions)}
              tagsPage={tags}
              onTags={setTags}
              onCopied={() => setMenu(false)}
              onPick={(picked) => {
                setMenu(false);
                setTags(false);
                run(
                  str(picked, 'type') === 'insertBoardReference'
                    ? { ...picked, text: chat.state?.composer.text ?? '' }
                    : picked,
                );
              }}
            />
          ) : null}
          {description.length > 0 ? (
            <WorkDescription
              text={description}
              realText={str(row, 'realBody') || undefined}
              color={P.cardMuted}
              title={str(row, 'title')}
              dispatch={chat.dispatch as never}
            />
          ) : null}
          {line.length > 0 ? (
            // A row's `note` is a key the chat core keeps real: masked where drawn.
            <Text style={styles.itemLine}>
              <Masked text={line} chat />
            </Text>
          ) : null}
          <WorkDetails row={row} />
          {arr(row.tags).length > 0 && answers.length === 0 ? (
            <View style={styles.chips}>
              {arr(row.tags).map((tag, index) => (
                <ItemTag key={`${str(tag, 'kind')}:${index}`} tag={tag} onOpen={run} />
              ))}
            </View>
          ) : null}
          <WorkAnswerLine
            card={askIdentity(str(row, 'key'), realStr(row, 'title'), answers)}
            answers={answers}
            reply={obj(actions?.reply)}
            replied={str(row, 'replied')}
            open={obj(actions?.open) ?? obj(row.open)}
            openLabel={str(row, 'openLabel') || 'Open'}
            isPage={isTrue(row, 'page')}
            busy={false}
            divider
            room={-80}
            chooser="inline"
            pills={pills}
            scope={scope}
            dispatch={run as never}
            afterSheet={later}
            before={(kind) => (kind === 'reply' ? onClose() : undefined)}
          />
          {restore !== null ? (
            <View style={styles.itemFoot}>
              <ChatButton label="Restore" onPress={() => run(restore)} />
            </View>
          ) : null}
        </ScrollView>
      )}
    </Sheet>
  );
}

/** One of a work item's links or states: a pull request, an issue, the user's own tag. */
function ItemTag({ tag, onOpen }: { tag: unknown; onOpen: (command: unknown) => void }) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const kind = str(tag, 'kind');
  if (kind === 'userTag') return <UserTagChip tag={tag} />;
  const tint = toneColor(str(tag, 'tone'));
  const open = obj(obj(tag)?.command);
  const usageLimit = kind === 'usageLimit';
  const coloured = kind === 'release' || kind === 'question' || usageLimit;
  return (
    <Pressable
      accessibilityRole={open !== null ? 'link' : 'text'}
      accessibilityLabel={str(tag, 'title') || str(tag, 'label')}
      hitSlop={8}
      onPress={open !== null ? () => onOpen(open) : undefined}
      style={[styles.tag, coloured && tint !== null && { borderColor: usageLimit ? `${tint}73` : tint }]}
    >
      {usageLimit ? (
        <Glyph name="clock" size={12} color={tint ?? P.cardMuted} />
      ) : !coloured ? (
        <View style={[styles.tagDot, { backgroundColor: tint ?? P.cardMuted }]} />
      ) : null}
      <Text style={[styles.tagText, coloured && tint !== null && { color: tint }]}>
        {chipLabel(kind, str(tag, 'label'), str(tag, 'provider'), str(open, 'url'))}
      </Text>
    </Pressable>
  );
}

const useStyles = themedStyles((P) => ({
  itemScroll: { flexGrow: 0 },
  item: { gap: 10, paddingHorizontal: 16, paddingBottom: 8 },
  itemHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  itemTitle: { flex: 1, fontSize: PROSE_SIZE, lineHeight: Math.round(PROSE_SIZE * 1.45) },
  itemLine: { color: P.cardMuted, fontSize: PROSE_SIZE - 1, lineHeight: Math.round((PROSE_SIZE - 1) * 1.4) },
  itemFoot: { flexDirection: 'row', justifyContent: 'flex-end' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  tag: {
    flexShrink: 1,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 24,
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: P.ink(0.12),
  },
  cardMenu: {
    marginTop: 2,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: P.ink(0.1),
    backgroundColor: P.ink(0.04),
  },
  cardMenuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  cardMenuText: {
    flexShrink: 1,
    color: P.foreground,
    fontSize: PROSE_SIZE,
  },
  age: {
    color: P.cardMuted,
    fontSize: PROSE_SIZE - 2,
    fontVariant: ['tabular-nums'],
  },
  agentButton: {
    width: 26,
    height: 26,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: P.ink(0.1),
    alignItems: 'center',
    justifyContent: 'center',
  },
  tagDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  tagText: {
    flexShrink: 1,
    color: P.cardMuted,
    fontSize: PROSE_SIZE - 2,
  },
  flex: {
    flex: 1,
  },
}));
