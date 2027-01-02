/**
 * The Inbox's Statuses section (gx-chat-core `extras::inbox_statuses`, the dock's `statuses`): the
 * Live pages that ask nothing and the to-do style statuses, under the asks, each one line: a mark
 * (a page, or a to-do's checkbox), its title and when it was sent (no swipe). A tap opens a Live page
 * directly or reveals the other rows’ buttons in place (`StatusRow`). Its header folds it (the core keeps the fold); "N more"
 * shows the rest in place; its header clears them all with the Inbox's Undo toast. The phone only
 * lays out what the core gives; an older core sends no `statuses` (or no `seen`) and draws less.
 *
 * CDXC:Coordinators 2026-12-06 SEE-ALSO: the user's decision lives in the main repo's
 * packages/gx-chat-core/src/extras/inbox_statuses.rs; the desktop draws the same section
 * (apps/desktop/src/app/native_chat/inbox_statuses.rs).
 */
import { useRef, useState } from 'react';
import { Platform, Pressable, Text, View, useWindowDimensions, type ViewInstance } from 'react-native';

import { coreText } from '../../../i18n/coreText';
import { CountBadge } from '../../../components/common/CountBadge';
import { InboxCopy } from '../../../copy';
import type { ChatDocument } from '../../rust/document';
import { FoldBox } from '../../../components/common/fold/FoldBox';
import { firstRows } from '../../../components/common/fold/foldTarget';
import { animateNextFold } from '../transcript/foldMotion';
import { PROSE_LINE, PROSE_SIZE, themedStyles, useTranscriptTheme } from '../transcript/theme';
import { ANSWER_TOUCH, AT_ONCE, useAnswerGuard, type AnswerGuard } from './AnswerGuard';
import { Glyph, type GlyphName } from './icons';
import { VISUAL as WORKING_VISUAL } from './WorkingStrip';
import { arr, isTrue, obj, realStr, str, type JsonRecord } from './json';
import { workActions } from './workActions';
import { ClearButton, DOCK_HEADER_PAD_R, DockHeaderEnd, HeaderMenu, HeaderMore, HeaderSnooze, snoozeAllRow } from './InboxPings';
import { InboxRowIcon, InboxRowMarks, inboxRow } from './InboxRow';
import { useReplyDraft, type ReplyDraftScope } from './replyDrafts';
import type { MenuRow } from '../composer/MenuSheet';
import { Sheet } from '../composer/Sheet';
import { ActionRow, type RowAction } from './ActionRow';
import { CardMoreMenu } from './CardMoreMenu';
import {
  WorkButton,
  WorkDescription,
  WorkMenuList,
  openWorkReply,
  plainWords,
  workMenuRows,
  type WorkMenuRow,
} from './workItemParts';
import { useDropWaitingReply, useQuestionReplyOwner } from '../transcript/QuestionReply';
import { ratingWords, repeatWords } from '../../../inbox/rating';
import { noteAge } from './questionAge';
import { ageWidth, RatingMark, RepeatMark } from '../../../inbox/RatingMark';
import { toChat } from '../../../inbox/addToChat';
import { restMark } from '../../../inbox/restMark';
import { nextSuggestion } from './SuggestionQueue';

/** The dock's Statuses section, or null when no status is unread. */
/**
 * A status row's mark and colour, shared by its Inbox row and its opened card so the two always
 * match (desktop inbox_statuses.rs `status_row_mark`): a to-do the checkbox (a suggestion its
 * type's icon), a page the file, in Finished's green when the row sits under Finished, else gray.
 *
 * CDXC:Coordinators 2026-12-15 DECISION:
 * User, of an opened Finished card whose mark was gray: "should be green like the inbox item so i
 * can associate it's the same one".
 */
export function StatusRowMark({ row, inFinished, size }: { row: JsonRecord; inFinished: boolean; size: number }) {
  const P = useTranscriptTheme();
  const review = obj(row.review);
  if (review !== null) return <Glyph name={reviewIcon(review)} size={size} color={reviewColor(P.light)} />;
  const note = isTrue(row, 'note');
  const suggestion = note && str(row, 'noteKind') === 'suggestion';
  // Finished's rows take its count's green (user: "color icons under finished with green pls").
  return (
    <Glyph
      name={note ? (suggestion ? suggestionIcon(obj(row.suggestionType) ?? {}) : 'checkbox') : 'file'}
      size={size}
      color={inFinished ? '#2fa865' : P.cardMuted}
    />
  );
}

/** A suggestion's mark by its type (gx-protocol suggestion_types.rs); one without a type has the bulb. */
export function suggestionIcon(type: { icon?: unknown }): GlyphName {
  switch (type.icon) {
    case 'clock':
      return 'clock';
    case 'bug':
      return 'bug';
    case 'alert-triangle':
      return 'alert-triangle';
    case 'bolt':
      return 'bolt';
    case 'eraser':
      return 'eraser';
    default:
      return 'bulb';
  }
}

/** The word in front of a suggestion's title ("Save time"), empty for one without a type. */
export function suggestionWord(row: JsonRecord): string {
  return coreText(str(obj(row.suggestionType), 'word'));
}

/** Review's blue: its count, its rows' marks and the closed bar's eye (desktop inbox_statuses.rs `review_blue`). */
export function reviewColor(light: boolean): string {
  return light ? '#2563eb' : '#60a5fa';
}

/** Why an item waits in Review, as its mark (gx-chat-core `inbox_review::mark`). */
export function reviewIcon(review: { icon?: unknown }): GlyphName {
  switch (review.icon) {
    case 'git-pull-request':
      return 'git-pull-request';
    case 'photo':
      return 'photo';
    case 'file-text':
      return 'file';
    default:
      return 'eye';
  }
}

/** Whether a status row sits under Finished (gx-chat-core `inbox_statuses::kind_of`). */
export function statusRowInFinished(row: JsonRecord): boolean {
  return !(isTrue(row, 'note') && str(row, 'noteKind') === 'suggestion');
}

export function dockStatuses(document: ChatDocument | null): JsonRecord | null {
  return obj(obj(document?.workDock)?.statuses);
}

/** How many statuses are unread: the header's gray number beside the pings. */
export function dockStatusCount(document: ChatDocument | null): number {
  const count = obj(document?.workDock)?.statusCount;
  return typeof count === 'number' ? count : 0;
}

/** The header's gray status count, its word only when no ping sits beside it. */
export function StatusCount({ count, named }: { count: number; named: boolean }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  if (count <= 0) return null;
  const word = count === 1 ? 'status' : 'statuses';
  return (
    <View accessibilityLabel={`${count} ${word}`} style={styles.count}>
      <Glyph name="file" size={13} color={P.cardMuted} />
      <Text style={styles.countNumber}>{count}</Text>
      {named ? <Text style={styles.countNumber}>{word}</Text> : null}
    </View>
  );
}

/**
 * The section: its header (its name, count, two check marks on Finished or a ⋯ on the others, chevron), then
 * while open its rows and "N more". `onShow` opens a to-do style status in the dock's sheet.
 */
export function StatusesSection({
  value,
  dispatch,
  onShow,
  scope = null,
  part,
  openRow,
  onOpenRow,
  onQueued,
  onOpened,
  catchUp = null,
  onCatchUp,
  openOverride,
  onToggle,
  all,
}: {
  value: JsonRecord;
  dispatch: (action: never) => void;
  onShow: (key: string) => void;
  /** All of the section's rows, where `value` has only some of them (the full-screen panel draws each by itself). */
  all?: JsonRecord[];
  scope?: ReplyDraftScope | null;
  /** Only the header or only its rows, for the Inbox's sticky headers (WorkCards.tsx). */
  part?: 'header' | 'body';
  /** The row open in place, one in the whole Inbox, and its change. */
  openRow: string | null;
  onOpenRow: (key: string | null) => void;
  /** Queue it was tapped on a row: the list keeps its height (SuggestionQueue.tsx). */
  onQueued?: () => void;
  /** A row opened in place: the list brings all of it into view (`revealInDock`). */
  onOpened?: (row: ViewInstance | null, rests: boolean) => void;
  /** The Catch up over what finished (`dockFinishedCatchUp`), for the Finished header's ▶. */
  catchUp?: JsonRecord | null;
  onCatchUp?: (command: JsonRecord) => void;
  openOverride?: boolean;
  onToggle?: () => void;
}) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const owner = useQuestionReplyOwner();
  const [menuRow, setMenuRow] = useState<JsonRecord | null>(null);
  // The ⋯'s rows as they were when it opened: a row that arrives meanwhile is not in them.
  const [menu, setMenu] = useState<WorkMenuRow[] | null>(null);
  const afterMenuDismiss = useRef<(() => void) | null>(null);
  useDropWaitingReply(afterMenuDismiss);
  const open = openOverride ?? !isTrue(value, 'folded');
  const count = typeof value.count === 'number' ? value.count : 0;
  // Finished's rows take its count's green (user: "color icons under finished with green pls").
  const finished = str(value, 'id') === 'finished';
  const review = str(value, 'id') === 'review';
  const label = str(value, 'label') || 'Statuses';
  const toggle = obj(value.toggle);
  const markAll = obj(value.markAllRead);
  const markAllCommand = obj(markAll?.command);
  const snoozeAll = obj(value.snoozeAll);
  const bulkRows = [
    { all: obj(value.queueAll), icon: 'playlist-add' as const },
    { all: markAll, icon: review ? ('checks' as const) : ('x' as const) },
  ].flatMap(({ all, icon }): WorkMenuRow[] => {
    const command = obj(all?.command);
    return all === null || command === null
      ? []
      : [{ label: str(all, 'label'), hint: str(all, 'hint'), icon, command }];
  });
  const allRows = [...snoozeAllRow(snoozeAll), ...bulkRows];
  const more = obj(value.more);
  const moreCommand = obj(more?.command);
  const shown = typeof value.shown === 'number' ? value.shown : Number.POSITIVE_INFINITY;
  const rows = arr(value.rows)
    .map(obj)
    .filter((row): row is JsonRecord => row !== null)
    .slice(0, shown);
  const waiting = review && open && part !== 'header' ? [markAllCommand, (all ?? rows).map((row) => str(row, 'key'))] : [];
  const listGuard = useAnswerGuard(JSON.stringify(waiting), []);
  const toggleSection = () => {
    if (onToggle !== undefined) return onToggle();
    if (toggle === null) return;
    animateNextFold();
    dispatch(toggle as never);
  };
  const header = (
    <Pressable
      accessible={false}
      style={({ pressed }) => [styles.head, pressed && { backgroundColor: P.ink(0.04) }]}
      onPress={toggleSection}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${str(value, 'countLabel')}`}
        accessibilityState={{ expanded: open }}
        onPress={toggleSection}
        style={styles.headMain}
      >
        <Text style={styles.headLabel} numberOfLines={1}>
          {label}
        </Text>
        {/* CDXC:Coordinators 2026-12-13 SEE-ALSO: no header icons, Finished's count green, Pings'
          pink (main repo apps/desktop/src/app/native_chat/work_cards.rs `dock_group_label`). */}
        <CountBadge
          count={count}
          light={P.light}
          {...(finished
            ? { color: '#2fa865', backgroundColor: 'rgba(47,168,101,0.14)' }
            : review
              ? {
                  color: reviewColor(P.light),
                  backgroundColor: P.light ? 'rgba(37,99,235,0.12)' : 'rgba(96,165,250,0.16)',
                }
              : {})}
        />
      </Pressable>
      <DockHeaderEnd open={open}>
        {finished && catchUp !== null && obj(catchUp.command) !== null ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={str(catchUp, 'label')}
            testID="inbox-finished-catch-up"
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 2 }}
            onPress={() => {
              const command = obj(catchUp.command);
              if (command !== null) onCatchUp?.(command);
            }}
            style={({ pressed }) => [styles.catchUp, pressed && { backgroundColor: P.neutralFillPressed }]}
          >
            <Glyph name="player-play" size={13} color={P.cardMuted} />
          </Pressable>
        ) : null}
        <HeaderSnooze all={snoozeAll} testID={`inbox-${str(value, 'id')}-snooze`} dispatch={dispatch} />
        {finished ? markAllCommand === null ? null : (
          <ClearButton
            label={InboxCopy.clearAll}
            testID="inbox-finished-clear"
            onPress={() => dispatch(markAllCommand as never)}
          />
        ) : allRows.length === 0 ? null : (
          <HeaderMore label={label} testID={`inbox-${str(value, 'id')}-more`} beside={snoozeAll !== null} onPress={() => setMenu(allRows)} />
        )}
      </DockHeaderEnd>
    </Pressable>
  );
  const headerWithMenu = (
    <>
      {header}
      {(allRows.length > 0 || menu !== null) && !finished ? (
        <HeaderMenu
          label={label}
          rows={menu ?? allRows}
          open={menu !== null}
          onClose={() => setMenu(null)}
          dispatch={dispatch}
        />
      ) : null}
    </>
  );
  // The held row's actions; none while no menu is open.
  const menuRows = workMenuRows(menuRow);
  const body = (
    <View>
      <FoldBox open={open}>
        {({ whole }) => <>
        {firstRows(rows, whole).map((row) => {
            const key = str(row, 'key');
            return (
              <StatusRow
                key={key}
                row={row}
                inFinished={finished}
                open={openRow === key}
                list={listGuard}
                scope={scope}
                dispatch={dispatch}
                onToggle={() => {
                  animateNextFold();
                  onOpenRow(openRow === key ? null : key);
                }}
                onOpened={onOpened}
                onShow={() => {
                  onShow(key);
                  // Its card counts as opening an item in Review (gx-chat-core `inbox_review::mark`).
                  const onOpen = obj(obj(row.review)?.onOpen);
                  if (onOpen !== null) dispatch(onOpen as never);
                }}
                onMenu={arr(row.menu).length > 0 ? () => setMenuRow(row) : undefined}
                onQueue={(command) => {
                  animateNextFold();
                  onQueued?.();
                  // The next one opens in its place, as in the dock's sheet.
                  onOpenRow(nextSuggestion(all ?? rows, key));
                  dispatch(command as never);
                }}
              />
            );
          })}
      {whole && more !== null && moreCommand !== null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: isTrue(more, 'expanded') }}
          hitSlop={8}
          onPress={() => {
            animateNextFold();
            dispatch(moreCommand as never);
          }}
        >
          <Text style={styles.more}>{str(more, 'label')}</Text>
        </Pressable>
      ) : null}
      </>}
      </FoldBox>
      {/*
        CDXC:Coordinators 2026-12-22 WHY: the Sheet stays mounted while no menu is open, as WorkCards.tsx keeps its
        own. Drawn only while `menuRow` was set, it left the tree in the update that closed it, and React Native's
        Modal calls `onDismiss` from its own state, so on iOS Ask for changes… never opened its Reply (GitHub #2081).
        `Sheet` keeps drawing the last row's title and actions while it slides away.
      */}
      <Sheet
        visible={menuRows.length > 0}
        onClose={() => setMenuRow(null)}
        onDismissed={() => {
          const run = afterMenuDismiss.current;
          afterMenuDismiss.current = null;
          run?.();
        }}
        title={str(menuRow, 'title')}
      >
        <WorkMenuList
          rows={menuRows}
          onCopied={() => setMenuRow(null)}
          onReplyTarget={(target) => {
            setMenuRow(null);
            const openReply = () => openWorkReply(target, owner, scope);
            if (Platform.OS === 'ios') afterMenuDismiss.current = openReply;
            else openReply();
          }}
          onPick={(command) => {
            setMenuRow(null);
            dispatch(command as never);
          }}
        />
      </Sheet>
    </View>
  );
  if (part === 'header') return headerWithMenu;
  if (part === 'body') return body;
  return (
    <View>
      {headerWithMenu}
      {body}
    </View>
  );
}

/** A few lines of Markdown as plain words, for an open row. */
function plainLead(markdown: string): string {
  return plainWords(markdown)
    .replace(/^\s*(?:[-*+>]|#{1,6}|\d+[.)])\s+/gm, '')
    .replace(/\*\*|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * One row of Review, Suggestions or Finished: its mark, its title and when it came, on one line, with a suggestion's
 * rating or Merge? before the time. A long press has its actions (`workMenuRows`).
 *
 * CDXC:Inbox 2026-12-29 DECISION:
 * User, of a suggestion's row with its word, its time in the middle and two buttons over three lines: "I don't like the
 * layout of this one ... It's a very bad layout". Of four one-line layouts they picked "Only the title": a row looks
 * like a Ping's, no buttons until a tap opens it in place, one row open at a time. The word (Bug, Risk) and the thread's name
 * are left to the open row and the card. Supersedes, for the phone's Inbox above the chat box, the 2026-12-26 Queue it
 * and Dismiss on every row, the 2026-12-21 check under a Finished row's age, and opening a page or card with the first tap.
 *
 * CDXC:Inbox 2027-01-02 DECISION:
 * Live pages open on the first tap, including a status that links to one. This supersedes the 29 Dec expansion rule for pages only.
 * SEE-ALSO: packages/gx-chat-core/src/extras/inbox_review.rs in the main repo (what waits in Review, and its buttons).
 */
function StatusRow({
  row,
  inFinished,
  open,
  list,
  scope,
  dispatch,
  onToggle,
  onOpened,
  onShow,
  onMenu,
  onQueue,
}: {
  row: JsonRecord;
  inFinished: boolean;
  open: boolean;
  /** What Merge belongs to: all that waits in Review and the rows as they stand, which move when one comes or goes. */
  list: AnswerGuard;
  scope: ReplyDraftScope | null;
  dispatch: (action: never) => void;
  onToggle: () => void;
  onOpened?: (row: ViewInstance | null, rests: boolean) => void;
  /** Opens the row's card in the dock's sheet. */
  onShow: () => void;
  onMenu?: () => void;
  onQueue: (command: JsonRecord) => void;
}) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const view = useRef<ViewInstance | null>(null);
  const height = useRef(0);
  const moving = useRef(false);
  const { fontScale } = useWindowDimensions();
  const review = obj(row.review);
  const suggestion = obj(row.suggestion);
  const title = str(row, 'title');
  const word = suggestionWord(row);
  const asks = restMark(row);
  const thread = str(row, 'noteKind') === 'suggestion' ? '' : str(row, 'thread');
  const sent = noteAge(row);
  const text = plainLead(review !== null ? str(review, 'what') : str(row, 'body')) || str(row, 'foundBy');
  // Older cores provide a linked page only as the status action. The review button can already mean Seen or Merge.
  const action = obj(row.statusAction);
  const page = obj(row.open) ?? (isTrue(action, 'page') && str(row, 'noteKind') !== 'suggestion' ? obj(action?.command) : null);
  const press = () => {
    if (page === null) return onToggle();
    dispatch(page as never);
    const onOpen = obj(review?.onOpen);
    if (onOpen !== null) dispatch(onOpen as never);
  };
  // Drawn open until it has closed.
  const content = (open: boolean) => (
    <View style={open && styles.openRow}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[word, title, repeatWords(str(row, 'count')), ratingWords(row.priority), asks, thread, sent].filter((part) => part.length > 0).join(', ')}
        accessibilityState={page === null ? { expanded: open } : undefined}
        {...workActions(onMenu)}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: P.ink(0.04) }]}
        onPress={press}
      >
        <View style={inboxRow.line}>
          <InboxRowIcon>
            <StatusRowMark row={row} inFinished={inFinished} size={13} />
          </InboxRowIcon>
          <Text
            numberOfLines={open ? undefined : 1}
            style={[inboxRow.title, styles.rowTitle, isTrue(review, 'opened') && { color: P.cardMuted }]}
          >
            {title}
          </Text>
          {/* Not `suggestion`: an older computer sends the rating and the count without the buttons. */}
          {str(row, 'noteKind') === 'suggestion' ? (
            <InboxRowMarks>
              <RepeatMark count={str(row, 'count')} muted={P.muted} size={PROSE_SIZE} />
              <RatingMark rating={row.priority} light={P.light} muted={P.muted} size={PROSE_SIZE} />
            </InboxRowMarks>
          ) : null}
          <RestMark words={asks} />
          {sent.length > 0 ? <Text style={[styles.rowSent, { minWidth: ageWidth(PROSE_SIZE) }]}>{sent}</Text> : null}
        </View>
      </Pressable>
      {open && (text.length > 0 || word.length > 0) ? (
        <Pressable accessibilityRole="button" accessibilityHint="Shows details" style={styles.openText} onPress={onShow}>
          <Text style={styles.openWords} numberOfLines={3}>
            {word.length > 0 ? <Text style={styles.openWord}>{`${word}  `}</Text> : null}
            {text}
          </Text>
        </Pressable>
      ) : null}
      {!open ? null : suggestion !== null ? (
        <SuggestionFoot
          card={str(row, 'key')}
          title={title}
          actions={suggestion}
          busy={isTrue(row, 'busy')}
          dispatch={dispatch}
          scope={scope}
          onQueue={onQueue}
          queueWaits
        />
      ) : (
        <StatusFoot row={row} thread={thread} list={list} dispatch={dispatch} onShow={onShow} />
      )}
    </View>
  );
  if (page !== null) return content(false);
  return (
    <View
      ref={view}
      onLayout={(event) => {
        // Only when it grew, so rows that come or go around an open one don't move the list.
        const { height: now } = event.nativeEvent.layout;
        // While it opens every frame is higher: it is told once that it rests.
        if (moving.current) return;
        if (open && now > height.current) onOpened?.(view.current, height.current > 0 && Platform.OS !== 'ios');
        height.current = now;
      }}
    >
      <FoldBox
        open={open}
        least={Math.ceil(PROSE_LINE * fontScale) + 12}
        onMoving={(moves) => {
          moving.current = moves;
        }}
        onRest={(opened) => {
          height.current = view.current?.getBoundingClientRect().height ?? 0;
          if (opened) onOpened?.(view.current, true);
        }}
      >
        {(drawn) => content(drawn.open)}
      </FoldBox>
    </View>
  );
}

/** An open row's buttons in Review and Finished: Open, then Seen (or Merge) once it was opened. */
function StatusFoot({
  row,
  thread,
  list,
  dispatch,
  onShow,
}: {
  row: JsonRecord;
  thread: string;
  list: AnswerGuard;
  dispatch: (action: never) => void;
  onShow: () => void;
}) {
  const styles = useStyles();
  const title = str(row, 'title');
  const review = obj(row.review);
  const onOpen = obj(review?.onOpen);
  const answer = review !== null && !isTrue(review, 'opens') ? obj(review.button) : null;
  const answerCommand = obj(answer?.command);
  const seen = review === null ? obj(row.seen) : null;
  const seenLabel = coreText(str(row, 'seenLabel') || 'Seen');
  // It comes beside Open as soon as that was tapped, so a second quick tap would answer what nobody has seen yet.
  const waits = useAnswerGuard(str(row, 'key'), [realStr(answer, 'label')]);
  // A non-page Review link (such as a pull request), otherwise the card.
  const target = review !== null ? obj(obj(row.statusAction)?.command) : null;
  const openIt = () => {
    if (target === null) return onShow();
    dispatch(target as never);
    if (onOpen !== null) dispatch(onOpen as never);
  };
  const open = coreText('Open');
  const answerLabel = coreText(str(answer, 'label'));
  const actions: RowAction[] = [
    { key: 'open', label: open, icon: 'external-link', opens: true, onPress: openIt, button: (whole) => (
      <WorkButton keep={whole} label={open} accessibilityLabel={`${open}: ${title}`} onPress={openIt} />
    ) },
  ];
  if (answer !== null && answerCommand !== null) {
    const press = list.press(waits.press(() => dispatch(answerCommand as never)));
    // Left of Open, which stays where it is for a second tap while its page loads.
    actions.unshift({
      key: 'answer',
      label: answerLabel,
      icon: str(review, 'icon') === 'git-pull-request' ? 'git-merge' : 'check',
      onPress: press,
      button: (whole) => (
        <WorkButton keep={whole} label={answerLabel} accessibilityLabel={`${answerLabel}: ${title}`} onPress={press} />
      ),
    });
  }
  if (seen !== null) {
    const press = () => dispatch(seen as never);
    actions.push({
      key: 'seen',
      label: seenLabel,
      icon: 'check',
      onPress: press,
      button: () => (
        <WorkButton iconOnly icon="check" label={seenLabel} accessibilityLabel={`${seenLabel}: ${title}`} onPress={press} />
      ),
    });
  }
  return (
    <View style={styles.openFoot}>
      <ActionRow
        card={str(row, 'key')}
        title={title}
        actions={actions}
        order={['answer', 'open', 'seen']}
        lead={
          thread.length > 0 ? (
            <Text style={styles.rowThread} numberOfLines={1}>
              {thread}
            </Text>
          ) : undefined
        }
      />
    </View>
  );
}

/** What a row that waits for a yes says before its time (`inbox/restMark.ts`); nothing for the rest. */
export function RestMark({ words }: { words: string }) {
  const styles = useStyles();
  if (words.length === 0) return null;
  return (
    <Text style={styles.restMark} numberOfLines={1}>
      {words}
    </Text>
  );
}

/** What the agent asked to have checked, in an item's card (desktop dock_row_card.rs). */
export function WhatToCheck({ row, dispatch }: { row: JsonRecord; dispatch: (action: never) => void }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const review = obj(row.review);
  const what = str(review, 'what');
  if (what.length === 0) return null;
  return (
    <View style={styles.whatToCheck}>
      <Text style={styles.whatLabel}>{str(review, 'whatLabel') || 'What to check'}</Text>
      <WorkDescription text={what} color={P.cardMuted} title={str(row, 'title')} dispatch={dispatch} />
    </View>
  );
}

/** How often a suggestion came up and the last thread that did, in its card (desktop dock_row_card.rs). */
export function SuggestionFoundBy({ row }: { row: JsonRecord }) {
  const styles = useStyles();
  const words = str(row, 'foundBy');
  return words.length === 0 ? null : <Text style={styles.foundBy}>{words}</Text>;
}

/**
 * A suggestion's foot in the dock's sheet (gx-chat-core `suggestion_actions`): Dismiss and Later
 * as plain text at the left, Reply and Queue it at the right in the dock's neutral buttons. Queue it shows the next
 * suggestion in the same sheet (`onQueue`). Reply is
 * every ping's Reply: it opens the usual Reply sheet (`openWorkReply`, QuestionReply.tsx) on the
 * session's one Reply draft, which sends the words through the suggestion's `send` (the user's
 * 2026-12-08 decision in the main repo's packages/gx-chat-core/src/extras/inbox_statuses.rs). Comment + queue opens the
 * same sheet on a draft of the suggestion's own and queues it with those words (the user's 2026-12-28 decision there in
 * extras/suggestion_queue.rs); a gxserver that takes none has no such button. The
 * desktop draws the same foot (apps/desktop/src/app/native_chat/suggestion_card.rs).
 */
export function SuggestionFoot({
  card,
  title,
  actions,
  busy,
  dispatch,
  scope,
  before,
  afterSheet,
  onQueue,
  queueWaits = false,
}: {
  /** The suggestion's row key (`useAnswerGuard`). */
  card: string;
  title: string;
  actions: JsonRecord;
  busy: boolean;
  dispatch: (action: never) => void;
  scope: ReplyDraftScope | null;
  /** Closes the sheet the foot stands in before its Reply opens. */
  before?: () => void;
  /** Runs the Reply's opening once that sheet has gone (iOS cannot present over a closing sheet). */
  afterSheet?: (open: () => void) => void;
  /** Takes Queue it's command where the sheet stays up for the next one. */
  onQueue?: (command: JsonRecord) => void;
  /**
   * Queue it stands a moment before it takes a tap: in the list the next suggestion opens under the finger, and a
   * double tap would queue it unread.
   */
  queueWaits?: boolean;
}) {
  const styles = useStyles();
  const owner = useQuestionReplyOwner();
  // Discard for good, Tomorrow until then; a snoozed suggestion has no Tomorrow.
  const quiet = [obj(actions.notNow), obj(actions.later)].filter((action): action is JsonRecord => action !== null);
  const given = obj(actions.reply);
  const reply = given === null ? null : toChat(given);
  const doIt = obj(actions.doIt);
  // Queue & Pause, left of Queue it: absent from a gxserver that would send it.
  const pause = obj(actions.pause);
  const pauseCommand = pause === null ? null : obj(pause.command);
  const guard = useAnswerGuard(card, [...quiet, pause, doIt].map((action) => realStr(action, 'label')));
  const comment = obj(actions.comment);
  const commented = useReplyDraft(scope, comment !== null ? str(comment, 'key') : null) || str(comment, 'words');
  const openReply = (target: JsonRecord) => {
    before?.();
    const open = () => openWorkReply(target, owner, scope);
    if (afterSheet !== undefined) afterSheet(open);
    else open();
  };
  const buttons: RowAction[] = [
    { key: 'discard', action: obj(actions.notNow), icon: 'x' as const },
    { key: 'later', action: obj(actions.later), icon: 'clock' as const },
  ].flatMap(({ key, action, icon }): RowAction[] => {
    if (action === null) return [];
    const label = coreText(str(action, 'label'));
    const press = guard.press(() => dispatch(action.command as never));
    return [
      {
        key,
        label,
        icon,
        disabled: busy,
        onPress: press,
        start: true,
        button: (whole) => (
          <Pressable
            {...ANSWER_TOUCH}
            accessibilityRole="button"
            disabled={busy}
            hitSlop={{ top: 12, bottom: 12, left: 4, right: 4 }}
            onPress={press}
            style={whole ? undefined : styles.shrinks}
          >
            <Text style={styles.notNow}>{label}</Text>
          </Pressable>
        ),
      },
    ];
  });
  if (reply !== null) {
    const press = () => openReply(reply);
    buttons.push({
      key: 'reply',
      label: InboxCopy.addToChat,
      icon: 'arrow-back-up',
      disabled: busy,
      opens: true,
      onPress: press,
      button: (whole) => (
        <WorkButton keep={whole} label={InboxCopy.addToChat} icon="arrow-back-up" disabled={busy} onPress={press} />
      ),
    });
  }
  /** One of the icons at the right. */
  const iconButton = (key: string, label: string, icon: GlyphName, press: () => void, hasDot = false): RowAction => ({
    key,
    label,
    icon,
    disabled: busy,
    hasDot,
    onPress: press,
    button: () => <WorkButton iconOnly icon={icon} label={label} hasDot={hasDot} disabled={busy} onPress={press} />,
  });
  if (comment !== null) {
    buttons.push({
      ...iconButton(
        'comment',
        coreText(str(comment, 'label')),
        'message-plus',
        () => openReply(comment),
        commented.trim().length > 0,
      ),
      opens: true,
    });
  }
  const queuePress = queueWaits ? guard.press : guard.tapThrough;
  if (pause !== null && pauseCommand !== null) {
    buttons.push(
      iconButton(
        'pause',
        coreText(str(pause, 'label')),
        'player-pause',
        queuePress(() => {
          if (onQueue !== undefined) onQueue(pauseCommand);
          else if (guard.armed()) dispatch(pauseCommand as never);
        }),
      ),
    );
  }
  if (doIt !== null) {
    const queues = isTrue(doIt, 'queues');
    const label = coreText(str(doIt, 'label'));
    const press = queuePress(() => {
      const command = obj(doIt.command);
      if (command !== null && onQueue !== undefined && queues) onQueue(command);
      else if (guard.armed()) dispatch(doIt.command as never);
    });
    buttons.push(
      // Queue it is always an icon; Do it, of a gxserver from before the queue, has none.
      queues
        ? iconButton('doIt', label, 'playlist-add', press)
        : {
            key: 'doIt',
            label,
            icon: 'check',
            disabled: busy,
            onPress: press,
            button: (whole) => <WorkButton keep={whole} label={label} disabled={busy} onPress={press} />,
          },
    );
  }
  return (
    <View style={styles.openFoot}>
      <ActionRow card={card} title={title} actions={buttons} order={SUGGESTION_ORDER} inSheet={afterSheet !== undefined} />
    </View>
  );
}

/** A suggestion's buttons by their use: the last ones go behind the three dots first. */
const SUGGESTION_ORDER = ['reply', 'doIt', 'discard', 'later', 'comment', 'pause'];

/**
 * Quiet neutral availability badge on a Done status card (Q1088 `plain-pill`), matching desktop
 * `dock_ask_modal.rs::status_availability_badge`.
 */
export function StatusAvailabilityPill({ text, inline = false }: { text: string; inline?: boolean }) {
  const styles = useStyles();
  if (text.trim().length === 0) return null;
  return (
    <View style={inline ? styles.availabilityInline : styles.availabilityWrap}>
      <View style={styles.availabilityPill}>
        <View style={styles.availabilityDot} />
        <Text style={styles.availabilityText}>{text}</Text>
      </View>
    </View>
  );
}

/**
 * A finished item's links and numbers under a small label, shown once For agents is picked in its card's ⋯ (desktop
 * `dock_ask_modal.rs::for_agents_box`; the user's decision is in gx-chat-core `extras/inbox_statuses.rs` `words_of`).
 */
export function ForAgentsBox({ row, dispatch }: { row: JsonRecord; dispatch: (action: never) => void }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  return (
    <View style={styles.detailsBox}>
      <Text style={styles.detailsLabel}>{InboxCopy.forAgents}</Text>
      <WorkDescription
        text={str(row, 'detailsBody')}
        realText={str(row, 'realDetailsBody') || undefined}
        color={P.muted}
        title={str(row, 'title')}
        dispatch={dispatch}
      />
    </View>
  );
}

/** The ⋯ of an open card whose menu has nothing but For agents; none when the item has no such text. */
export function ForAgentsMenu({
  row,
  shown,
  onToggle,
}: {
  row: JsonRecord | null;
  shown: boolean;
  onToggle: () => void;
}) {
  const P = useTranscriptTheme();
  if (str(row, 'detailsBody').trim().length === 0) return null;
  return <CardMoreMenu rows={[forAgentsRow(shown)]} dispatch={onToggle} color={P.cardMuted} />;
}

/** For agents as a row of a card's ⋯ menu, ticked while its text shows. */
export function forAgentsRow(shown: boolean): MenuRow {
  return {
    label: InboxCopy.forAgents,
    iconPath: 'titlebar/robot.svg',
    checked: shown,
    command: { type: 'showForAgents' },
  };
}

/**
 * Quiet primary footer action link on a Done status card (for example `Open PR #1532`, Q1089),
 * matching desktop `dock_ask_modal.rs::status_action_button`.
 */
export function StatusActionButton({
  action,
  dispatch,
}: {
  action: JsonRecord | null;
  dispatch: (action: never) => void;
}) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const [menu, setMenu] = useState(false);
  if (action === null) return null;
  const label = str(action, 'label');
  const command = obj(action.command);
  if (label.length === 0 || command === null) return null;
  // A Live page's link: a tap opens it in the phone's page viewer, a long press offers Open in
  // Default Browser (the core's `menu`; the desktop's right-click adds Open in Side Panel). An older
  // core sends no `menu` and the link only opens.
  const menuRows: WorkMenuRow[] = arr(action.menu).flatMap((raw): WorkMenuRow[] => {
    const row = obj(raw);
    const rowCommand = row === null ? null : obj(row.command);
    const rowLabel = row === null ? '' : str(row, 'label');
    return rowCommand !== null && rowLabel.length > 0
      ? [{ label: rowLabel, icon: 'external-link', command: rowCommand }]
      : [];
  });
  const held = menuRows.length > 0;
  return (
    <>
      <Pressable
        {...ANSWER_TOUCH}
        accessibilityRole="link"
        {...workActions(held ? () => setMenu(true) : undefined)}
        hitSlop={8}
        onPress={() => dispatch(command as never)}
        style={({ pressed }) => [styles.actionBtn, pressed && { backgroundColor: P.ink(0.06) }]}
      >
        <Text style={styles.actionText}>{label}</Text>
      </Pressable>
      {held ? (
        <Sheet visible={menu} onClose={() => setMenu(false)} title={label}>
          <WorkMenuList
            rows={menuRows}
            onPick={(picked) => {
              setMenu(false);
              dispatch(picked as never);
            }}
          />
        </Sheet>
      ) : null}
    </>
  );
}

/** Where a row's title begins: under it stand an open row's text and buttons. */
const OPEN_TEXT_LEFT = 8 + inboxRow.icon.width + inboxRow.line.gap;

const useStyles = themedStyles((P) => ({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
    paddingLeft: 8,
    paddingRight: DOCK_HEADER_PAD_R,
    borderRadius: 8,
  },
  headMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 },
  headLabel: { flexShrink: 1, fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, color: P.muted },
  catchUp: { width: 32, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  row: {
    alignSelf: 'stretch',
    minWidth: 0,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  // No room over it: its line would jump as it opens.
  openRow: { marginBottom: 2, borderRadius: 8, backgroundColor: P.ink(0.05) },
  openText: { paddingLeft: OPEN_TEXT_LEFT, paddingRight: 18, paddingBottom: 10 },
  openWords: { fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, color: P.cardMuted },
  openWord: { fontWeight: '500', color: P.muted },
  restMark: { flexShrink: 0, fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, color: P.foreground },
  whatToCheck: { marginTop: 10, gap: 2 },
  whatLabel: { fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, fontWeight: '500', color: P.foreground },
  rowTitle: { fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, color: P.foreground },
  foundBy: { marginTop: 10, fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, color: P.cardMuted },
  rowThread: { flex: 1, minWidth: 0, fontSize: 12.5, lineHeight: 17, color: P.cardMuted },
  rowSent: {
    flexShrink: 0,
    fontSize: PROSE_SIZE,
    lineHeight: PROSE_LINE,
    color: P.muted,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  more: { paddingLeft: 31, paddingRight: 8, paddingTop: 2, paddingBottom: 6, fontSize: PROSE_SIZE, color: P.muted },
  count: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 0, paddingHorizontal: 4 },
  countNumber: { fontSize: WORKING_VISUAL.fontSize, color: P.muted, fontVariant: ['tabular-nums'] },
  openFoot: {
    paddingLeft: OPEN_TEXT_LEFT,
    paddingRight: 8,
    paddingBottom: 8,
  },
  shrinks: { flexShrink: 1 },
  notNow: { fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, color: P.muted, paddingHorizontal: 4 },
  availabilityWrap: { flexDirection: 'row', marginTop: 8 },
  availabilityInline: { flexDirection: 'row', flexShrink: 1, maxWidth: '100%' },
  availabilityPill: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: P.ink(0.06),
  },
  availabilityDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: P.muted },
  availabilityText: { flexShrink: 1, fontSize: 12, lineHeight: 16, color: P.muted },
  detailsLabel: { fontSize: 12.5, lineHeight: 17, color: P.muted },
  detailsBox: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: P.ink(0.04),
    borderWidth: 1,
    borderColor: P.ink(0.08),
  },
  actionBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 5,
    borderRadius: 7,
  },
  actionText: {
    fontSize: PROSE_SIZE,
    lineHeight: PROSE_LINE,
    fontWeight: '500',
    color: P.light ? '#1c61b4' : '#73acec',
  },
}));
