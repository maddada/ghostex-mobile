/**
 * Catch up (gx-chat-core `extras::inbox_catch_up`, the dock's `catchUpButton` and `catchUp`): the
 * Inbox bar's ▶ button with its count and the run it starts. A status, the pause between statuses and
 * asks, every ask, and the end show as one card in a sheet: swipe a status right to read it, left
 * to keep it for later, with Undo; answering an ask moves on by itself. The end card closes itself after `closeAfterMs`. The phone only lays out what the core
 * gives; an older core sends neither and nothing is drawn.
 *
 * Since 2026-12-09 (Q1008 B on gx-chat-core's inbox_catch_up.rs: one card of a fixed size, every
 * action in a bar at its bottom) the sheet keeps one height for every step, every ask shows in it
 * (its question, description and answers; a page ask's page opens in the page sheet from its Open
 * page), and the bar at the bottom holds Later, Snooze, Dismiss and the card's next step. The
 * desktop's list beside the card is left out here; the progress line says where the run is.
 *
 * Since 2026-12-15 (W510 on gx-chat-core's inbox_catch_up.rs) the run goes through every ping and
 * every Finished status, not only pages: one that is not a page shows what its floating card says
 * (`RowContent`: description, Details, link) with its Reply in the bar.
 *
 * Since 2026-12-23 (W860 on gx-chat-core's inbox_catch_up.rs) the answers stand one under another
 * right above the bar (`Answers`), an approval shows what it asks and is answered here, every item
 * can be snoozed, and the last step can be undone for a few seconds, on the end card too.
 *
 * Since 2026-12-24 (W977 on the desktop's inbox_catch_up/look.rs) the sheet has the Live pages' own
 * background, every item is a card with blank cards behind it, and a Live page opens inside its card,
 * which grows to fill the sheet above the buttons (`CatchUpDeck.tsx`). Answering it there moves on.
 *
 * Since 2026-12-26 a notice's row in the Inbox opens its card here on its own (`solo`, gx-chat-core
 * extras/inbox_catch_up/solo.rs): as tall as it needs, with no progress and no Later. Closing the sheet answers nothing.
 *
 * Since 2026-12-31 (the DECISION on `CatchUpLine.tsx`) one line stands over the card and one row under it: the title, the
 * counts, who sent the item and why are behind the line, Undo stands in it, the answers stand in the card, and the one
 * answer of an item, or a page's own Send, is the wide button of the bar.
 *
 * CDXC:Coordinators 2026-12-06 SEE-ALSO: the user's decision lives in the main repo's
 * packages/gx-chat-core/src/extras/inbox_catch_up.rs; the desktop draws the same run
 * (apps/desktop/src/app/native_chat/inbox_catch_up.rs).
 */
import { ANSWER_TOUCH, useAnswerGuard, type AnswerGuard } from './AnswerGuard';
import { cardSwipe } from './cardSwipe';
import { Masked } from '../../../broadcast/Masked';
import { type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, PanResponder, Platform, Pressable, Text, useWindowDimensions, View } from 'react-native';

import type { ChatDocument } from '../../rust/document';
import type { RustChat } from '../../rust/useRustChat';
import { InboxCopy } from '../../../copy';
import { coreText } from '../../../i18n/coreText';
import { ClearButton } from './InboxPings';
import { inCardOrder, queueAnswersPerLine } from './queueAnswers';
import { runSnoozeChoice } from '../../../components/common/dialog/pickSnoozeEnd';
import type { MenuRow } from '../composer/MenuSheet';
import { Sheet } from '../composer/Sheet';
import { PROSE_LINE, PROSE_SIZE, themedStyles, useTranscriptTheme } from '../transcript/theme';
import { Glyph, type GlyphName } from './icons';
import { VISUAL as WORKING_VISUAL } from './WorkingStrip';
import { arr, isTrue, obj, realStr, str, type JsonRecord } from './json';
import { SenderLine } from './SenderLine';
import { withoutRating } from '../../../inbox/rating';
import { RatingMark } from '../../../inbox/RatingMark';
import { permissionMark } from './permissionMark';
import { ApprovalCommand } from './ApprovalCommand';
import { PlainStep, stepOf } from './PlainStep';
import { ApprovalWhy } from './ApprovalWhy';
import {
  StatusActionButton,
  StatusAvailabilityPill,
  ForAgentsBox,
  ForAgentsMenu,
  statusRowInFinished,
  StatusRowMark,
  WhatToCheck,
} from './InboxStatuses';
import { CatchUpBackdrop, DeckCard, DeckPageCard } from './CatchUpDeck';
import { CatchUpLine, LineDetails, ToolsOf, toolsSlot, type LineUndo, type ToolsSlot } from './CatchUpLine';
import { CatchUpSeats, type CatchUpSeat } from './CatchUpSeats';
import type { PageBar, PageBarHost, PageBarRow } from './pageBar';
import { answerLines, answersPerLine, ReadOn, shortAnswersPerLine, useLowWindow } from './ReadOn';
import type { SheetSize } from './pageArtBackdrop';
import { openWorkReply, WorkDescription } from './workItemParts';
import { toChat } from '../../../inbox/addToChat';
import { ApprovalSpansText } from './ApprovalText';
import { RECOMMENDED_STAR_ROOM, RecommendedStar, spokenAnswer } from './askCard';
import { AutopilotLine, hasAutopilotLine } from './AutopilotLine';
import { RequestWords } from './RequestWords';
import { RelayedAsk, RelayedAskEnd } from './RelayedApprovalCard';
import { useSettle } from '../../../components/common/useSettle';
import { useSheetMount } from '../../../components/common/useSheetMount';
import { useKeyboardTop } from '../../../components/common/keyboard/keyboardFrame';
import { reopenReply, useQuestionReplyOwner } from '../transcript/QuestionReply';
import { SecretPing, secretOfRow } from './SecretRequestCard';
import { shortAge } from './questionAge';

type Dispatch = (action: never) => void;

/** How long after a swipe a card that did not go comes back. */
const STAYS_MS = 700;
/** The bar's width on a tablet. */
const SEATS_MAX = 560;
/** What a card has under its last line: its own edge, the cards behind it and the room under them. */
const CARD_EDGE = 40;
/** The colour of what waits for the user, as in the Inbox. */
const ASK_PINK = '#f472b6';

/** The run, or null while none is going. */
export function dockCatchUp(document: ChatDocument | null): JsonRecord | null {
  return obj(obj(document?.workDock)?.catchUp);
}

/** Catch up's ▶ button in the Inbox bar, or null with nothing to go through. What finished is not in it. */
export function dockCatchUpButton(document: ChatDocument | null): JsonRecord | null {
  return obj(obj(obj(document?.workDock)?.catchUpParts)?.main);
}

/** The ▶ of the second Catch up, over only what finished: it stands on the Finished header. */
export function dockFinishedCatchUp(document: ChatDocument | null): JsonRecord | null {
  return obj(obj(obj(document?.workDock)?.catchUpParts)?.finished);
}

/** Catch up in the Inbox bar: ▶ and how many things it goes through ("▶ 4"), a quiet chip before
 * ⋯, there whether the Inbox is open or folded (Q1146 A in gx-chat-core `inbox_catch_up`; desktop
 * `work_dock_catch_up_button`). */
export function CatchUpButton({ value, dispatch }: { value: JsonRecord; dispatch: Dispatch }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const command = obj(value.command);
  const count = typeof value.count === 'number' ? value.count : 0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${str(value, 'label')}: ${str(value, 'hint')}`}
      hitSlop={{ top: 10, bottom: 10, left: 4, right: 4 }}
      onPress={(event) => {
        event.stopPropagation?.();
        if (command !== null) dispatch(command as never);
      }}
      style={({ pressed }) => [styles.catchUpButton, pressed && { backgroundColor: P.neutralFillPressed }]}
    >
      <Glyph name="player-play" size={12} color={P.cardMuted} />
      {count > 0 ? <Text style={styles.catchUpCount}>{count}</Text> : null}
    </Pressable>
  );
}

/** Width the bar keeps for `CatchUpButton` (WorkCards.tsx `DockHeader`), its gap included. */
export function catchUpButtonWidth(value: JsonRecord | null): number {
  if (value === null) return 0;
  const count = typeof value.count === 'number' ? value.count : 0;
  return 8 + 12 + (count > 0 ? 4 + String(count).length * 8 : 0) + 2;
}

/** Tells the core each ask the run reaches (`seq`) was opened, and does what the last card does by
 * itself after a while. */
export function useCatchUpRun(value: JsonRecord | null, dispatch: Dispatch) {
  const phase = str(value, 'phase');
  const ask = obj(value?.ask);
  const seq = phase === 'ask' ? str(ask, 'seq') : '';
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (value === null) opened.current = null;
    if (seq.length === 0 || opened.current === seq || ask === null) return;
    opened.current = seq;
    dispatch({ type: 'inboxCatchUp', op: 'opened', key: str(ask, 'key') } as never);
    // `ask` is read once per new `seq`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq]);
  // The end closes itself, but not while it offers the other Catch up (a `closeAfterMs` of null).
  const end = phase === 'end' ? obj(value?.end) : null;
  const wait = end === null || end.closeAfterMs === null ? null : Number(end.closeAfterMs ?? 2000);
  const command = JSON.stringify(obj(end?.back)?.command ?? null);
  useEffect(() => {
    if (wait === null || command === 'null') return;
    const timer = setTimeout(() => dispatch(JSON.parse(command) as never), wait);
    return () => clearTimeout(timer);
  }, [wait, command, dispatch]);
}

/** How long the sheet waits for the run it was opened for. */
const STARTING_MS = 4_000;
/** The sheet before the core says what the run begins with: as tall as it will be, its line of counts kept free. */
const STARTING: JsonRecord = { phase: 'starting', counts: '\u00a0' };

/**
 * Catch up's sheet comes up on the tap on its ▶, and its first card comes into it when the core has it: the core's answer
 * takes a third of a second and more on a phone.
 */
export function useCatchUpStart(run: JsonRecord | null): { value: JsonRecord | null; started: () => void; end: () => void } {
  const [starting, setStarting] = useState(false);
  const there = str(run, 'phase').length > 0;
  useEffect(() => {
    if (!starting) return undefined;
    if (there) {
      setStarting(false);
      return undefined;
    }
    const timer = setTimeout(() => setStarting(false), STARTING_MS);
    return () => clearTimeout(timer);
  }, [starting, there]);
  const started = useCallback(() => setStarting(true), []);
  const end = useCallback(() => setStarting(false), []);
  return { value: there || !starting ? run : STARTING, started, end };
}

type CatchUpSheetProps = {
  value: JsonRecord | null;
  chat: RustChat;
  /** Closed before the run was there. */
  onEndStart: () => void;
};

/** The run's card in a sheet: a status, the pause, an ask, or the end. */
export function CatchUpSheet(props: CatchUpSheetProps) {
  const visible = props.value !== null && str(props.value, 'phase').length > 0;
  const { mounted, done } = useSheetMount(visible);
  return mounted ? <CatchUpSheetBody {...props} visible={visible} onAfterClose={done} /> : null;
}

function CatchUpSheetBody({
  value,
  chat,
  onEndStart,
  visible,
  onAfterClose,
}: CatchUpSheetProps & { visible: boolean; onAfterClose: () => void }) {
  const styles = useStyles();
  const send = chat.dispatch as Dispatch;
  const starting = value === STARTING;
  const close = obj(value?.close);
  // An open page hands over what was typed and not saved yet before a button takes it away.
  const leaving = useRef<(() => Promise<void>) | null>(null);
  const dispatch: Dispatch = (action) => {
    const go = () => {
      // The sender's chat opens in place of Catch up, which takes an open page away: only after its words are kept.
      if (str(action, 'type') === 'openCoordinatorThread' && close !== null) send(close as never);
      send(action);
    };
    const leave = leaving.current;
    if (leave === null) go();
    else void leave().finally(go);
  };
  const phase = str(value, 'phase');
  const owner = useQuestionReplyOwner();
  // An ask's Reply (desktop inbox_catch_up.rs `catch_up_reply_button`, #1553): the Reply sheet cannot
  // open over this one, so Catch up closes first and the Reply opens once it has gone (iOS reports
  // that with `onDismissed`; Android's sheets are dialogs that open over a closing one at once).
  const replyAfter = useRef<(() => void) | null>(null);
  const reply = (target: JsonRecord) => {
    const open = () => openWorkReply(target, owner, null);
    if (close !== null) dispatch(close as never);
    if (Platform.OS === 'ios') replyAfter.current = open;
    else open();
  };
  // Words of a Reply that still waited go back into its sheet, which opens the same way.
  const undo = (command: JsonRecord) => {
    dispatch(command as never);
    if (typeof command.typed !== 'string') return;
    const open = () => reopenReply(command, owner);
    if (close !== null) dispatch(close as never);
    if (Platform.OS === 'ios') replyAfter.current = open;
    else open();
  };
  const [size, setSize] = useState<SheetSize | null>(null);
  const clearAll = value !== null && phase === 'status' ? clearAllOf(value) : null;
  const [slot] = useState(toolsSlot);
  const solo = isTrue(value, 'solo');
  const item = itemOf(value);
  const key = stepKey(value);
  // Behind the line of the item it was opened on.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === key && item !== null;
  const closes = () => {
    if (starting) {
      send({ type: 'inboxCatchUp', op: 'close' } as never);
      onEndStart();
    } else if (close !== null) dispatch(close as never);
  };
  return (
    <Sheet
      visible={visible}
      backdrop={<CatchUpBackdrop open={visible} onSize={setSize} />}
      onClose={closes}
      onDismissed={() => {
        const open = replyAfter.current;
        replyAfter.current = null;
        open?.();
      }}
      onAfterClose={onAfterClose}
      header={
        value === null ? null : (
          <CatchUpLine
            onClose={closes}
            {...lineOf(value)}
            open={open}
            onOpen={item === null ? undefined : () => setOpenOn(open ? null : key)}
            undo={undoOf(obj(value.done), undo)}
            tools={
              <>
                {clearAll !== null ? (
                  <ClearButton
                    label={InboxCopy.clearAll}
                    testID="inbox-catch-up-clear"
                    onPress={() => dispatch(clearAll as never)}
                  />
                ) : null}
                <ToolsOf slot={slot} />
              </>
            }
          />
        )
      }
      tall={!solo}
      maxHeight="100%"
    >
      {starting ? (
        <View style={styles.fill} />
      ) : value !== null ? (
        <CatchUpBody
          value={value}
          chat={chat}
          dispatch={dispatch}
          onReply={reply}
          sheetSize={size}
          leaving={leaving}
          tools={slot}
          details={open}
          onDetails={() => setOpenOn(null)}
        />
      ) : null}
    </Sheet>
  );
}

function CatchUpBody({
  value,
  chat,
  dispatch,
  onReply,
  sheetSize,
  leaving,
  tools,
  details,
  onDetails,
}: {
  value: JsonRecord;
  chat: RustChat;
  dispatch: Dispatch;
  onReply: (reply: JsonRecord) => void;
  sheetSize: SheetSize | null;
  leaving: RefObject<(() => Promise<void>) | null>;
  tools: ToolsSlot;
  /** What is behind the line shows. */
  details: boolean;
  onDetails: () => void;
}) {
  const styles = useStyles();
  const { height } = useWindowDimensions();
  const [bodyY, setBodyY] = useState(0);
  const [deckY, setDeckY] = useState(0);
  const phase = str(value, 'phase');
  const solo = isTrue(value, 'solo');
  const item = itemOf(value);
  const url = str(obj(obj(item?.open)?.page), 'url');
  const key = stepKey(value);
  const stepMeta = useRef<{ key: string; wasPage: boolean; atOnce: boolean } | null>(null);
  const isPage = url.length > 0;
  let atOnce: boolean;
  if (stepMeta.current === null) {
    atOnce = isPage;
  } else if (stepMeta.current.key === key) {
    atOnce = stepMeta.current.atOnce;
  } else {
    atOnce = isPage && stepMeta.current.wasPage;
  }
  useEffect(() => {
    stepMeta.current = { key, wasPage: isPage, atOnce };
  }, [key, isPage, atOnce]);
  // A Live page's bar, which stands in the one under the card.
  const [pageBar, setPageBar] = useState<{ of: string; bar: PageBar } | null>(null);
  const pressPage = useRef<((id: PageBarRow | 'send') => void) | null>(null);
  const barHost = useMemo<PageBarHost>(
    () => ({ onBar: (bar) => setPageBar(bar === null ? null : { of: key, bar }), press: pressPage }),
    [key],
  );
  const page = isPage && pageBar?.of === key ? pageBar.bar : null;
  // The item whose page has its Ask for changes box open: it goes with the item, which nothing closes it on.
  const [askingOn, setAskingOn] = useState<string | null>(null);
  const asking = isPage && askingOn === key;
  const onChangeBox = useCallback((open: boolean) => setAskingOn(open ? key : null), [key]);
  // Whose page sent something: Merge does not come up where its Send just was.
  const [sentOn, setSentOn] = useState<string | null>(null);
  // Undo brings the same item back, with its Merge.
  useEffect(() => setSentOn(null), [key]);
  // Typed on the page, which has its own bar right over the keyboard; Reply opens a sheet of its own.
  const typing = useKeyboardTop() !== null && isPage;
  const rest = restOf(value);
  const rows: MenuRow[] = isPage
    ? [
        { label: InboxCopy.fullScreen, iconPath: 'titlebar/maximize.svg', command: { type: 'catchUpFull' } },
        ...(page?.rows ?? []).map(({ id, label }) => ({
          label: coreText(label),
          iconPath: PAGE_ICONS[id],
          command: { type: 'catchUpPage', id },
        })),
        ...(rest !== null
          ? [{ label: rest.label, iconPath: 'titlebar/x.svg', command: { type: 'catchUpRest' } }]
          : []),
      ]
    : [];
  const guard = useItemGuard(item, phase);
  const onRow = (command: MenuRow) => {
    if (command.type === 'catchUpFull') dispatch(obj(item?.open) as never);
    else if (command.type === 'catchUpPage') pressPage.current?.(command.id as PageBarRow);
    else if (rest !== null) guard.press(() => dispatch(rest.command as never))();
  };
  const answered = phase === 'ask' ? obj(value.ask) : phase === 'end' ? obj(value.end) : obj(value.card);
  const one = oneAnswer(answered);
  // More than one stands in the card, or over the bar where the card is a page.
  const answers = one === null ? <Answers of={answered} dispatch={dispatch} onReply={onReply} inCard={!isPage} /> : null;
  const inCard = (
    <>
      {answers}
      <CardRest value={value} dispatch={dispatch} />
    </>
  );
  return (
    <View
      style={[styles.body, solo ? { flexShrink: 1, maxHeight: Math.round(height * 0.82) } : styles.fill]}
      onLayout={({ nativeEvent }) => setBodyY(nativeEvent.layout.y)}
    >
      <View style={solo ? styles.fits : styles.inner}>
        <View style={solo ? styles.fits : styles.deck} onLayout={({ nativeEvent }) => setDeckY(nativeEvent.layout.y)}>
          {url.length > 0 ? (
            <DeckPageCard
              key={key}
              url={url}
              title={str(item, 'title')}
              above={
                obj(item?.gone) !== null ? (
                  <View style={styles.abovePage}>
                    <GoneNotice gone={obj(item?.gone)} dispatch={dispatch} />
                  </View>
                ) : null
              }
              sheetSize={sheetSize}
              origin={{ x: 0, y: bodyY + deckY }}
              leaving={leaving}
              atOnce={atOnce}
              tools={tools}
              bar={barHost}
              rows={rows}
              onRow={onRow}
              onChangeBox={onChangeBox}
            />
          ) : (
            <ReadOn
              key={key}
              style={solo ? styles.fits : styles.scroll}
              contentContainerStyle={styles.scrollContent}
              edge={CARD_EDGE}
            >
              {phase === 'status' ? <StatusCard key={key} value={value} dispatch={dispatch} answers={inCard} fills={!solo} /> : null}
              {phase === 'ask' ? (
                <DeckCard key={key} left={itemsLeft(value)} fills={!solo}>
                  <AskCard ask={obj(value.ask) ?? {}} chat={chat} dispatch={dispatch} />
                  {inCard}
                </DeckCard>
              ) : null}
              {phase === 'pause' ? (
                <DeckCard key="pause" left={itemsLeft(value)}>
                  <Pause pause={obj(value.pause)} />
                </DeckCard>
              ) : null}
              {phase === 'end' ? (
                <DeckCard key="end" left={itemsLeft(value)}>
                  <End end={obj(value.end)} />
                  {inCard}
                </DeckCard>
              ) : null}
            </ReadOn>
          )}
        </View>
      </View>
      {typing || asking ? null : (
        <>
          {isPage ? answers : null}
          <Bar
            value={value}
            dispatch={dispatch}
            onReply={onReply}
            one={sentOn === key ? null : one}
            page={page}
            onPage={() => {
              setSentOn(key);
              pressPage.current?.('send');
            }}
          />
        </>
      )}
      {details ? (
        <LineDetails onClose={onDetails}>
          <SenderLine
            row={phase === 'status' ? item : obj(item?.row)}
            onOpen={(command) => dispatch(command as never)}
          />
          <Why why={obj(item?.why)} />
          <Text style={styles.muted}>{str(value, 'counts')}</Text>
        </LineDetails>
      ) : null}
    </View>
  );
}

const PAGE_ICONS: Record<PageBarRow, string> = {
  count: 'titlebar/list-check.svg',
  ask: 'titlebar/edit.svg',
  notes: 'titlebar/note.svg',
};

/** The item on the card; none on the pause and at the end. */
function itemOf(value: JsonRecord | null): JsonRecord | null {
  const phase = str(value, 'phase');
  return phase === 'status' ? obj(value?.card) : phase === 'ask' ? obj(value?.ask) : null;
}

function stepKey(value: JsonRecord | null): string {
  const item = itemOf(value);
  return str(item, 'seq') || str(item, 'key') || str(value, 'phase');
}

/** What the line over the card says of it: its sign, what it is and how old, who sent it, and how far the run is. */
function lineOf(value: JsonRecord): { mark?: ReactNode; words: string; after?: string; place?: string } {
  const item = itemOf(value);
  if (item === null) return { words: str(value, 'title') || 'Catch up' };
  const status = str(value, 'phase') === 'status';
  const row = obj(item.row) ?? item;
  const from = withoutRating(row.priority, str(item, 'from') || str(item, 'thread'));
  const age = status ? str(item, 'sent') : shortAge(str(row, 'age'));
  const steps = arr(value.progress);
  const at = steps.filter((step) => isTrue(obj(step), 'done')).length + 1;
  return {
    mark: <LineMark row={isTrue(item, 'note') || !status ? row : item} status={status} />,
    words: [from, status ? str(item, 'place') : '', age].filter((part) => part.length > 0).join(' · '),
    after: str(obj((status ? item : row).sender), 'title'),
    place: isTrue(value, 'solo') || steps.length < 2 ? '' : InboxCopy.place(Math.min(at, steps.length), steps.length),
  };
}

/** An item's sign and its rating, as its card had them on its first line. */
function LineMark({ row, status }: { row: JsonRecord; status: boolean }) {
  const P = useTranscriptTheme();
  const permission = permissionMark(row);
  return (
    <>
      {status ? (
        <StatusRowMark row={row} inFinished={statusRowInFinished(row)} size={14} />
      ) : (
        <Glyph
          name={permission?.name ?? (isTrue(row, 'needsYou') || str(row, 'key').startsWith('needs-you:') ? 'checkbox' : 'help-circle')}
          size={14}
          color={permission?.color ?? ASK_PINK}
        />
      )}
      <RatingMark rating={row.priority} light={P.light} muted={P.muted} size={PROSE_SIZE} />
    </>
  );
}

/** The last step, for the line: it can be taken back as long as the run is open (CDXC:Coordinators 2026-12-26 in
 * gx-chat-core `inbox_catch_up/steps.rs`). */
function undoOf(done: JsonRecord | null, onUndo: (command: JsonRecord) => void): LineUndo | null {
  if (done === null) return null;
  const command = obj(done.undo);
  return {
    words: [str(done, 'what'), str(done, 'title')].filter((part) => part.length > 0).join(': '),
    onUndo: command === null ? null : () => onUndo(command),
    time:
      typeof done.undoUntilMs === 'number' && typeof done.undoWaitMs === 'number'
        ? { untilMs: done.undoUntilMs, waitMs: done.undoWaitMs }
        : null,
  };
}

/** The item's answer when it has just one, which is the bar's wide button. */
function oneAnswer(of: JsonRecord | null): JsonRecord | null {
  const answers = arr(of?.answers);
  const only = answers.length === 1 && obj(of?.comment) === null ? obj(answers[0]) : null;
  if (only === null || isTrue(only, 'queues')) return null;
  // What picking it means has no room in the bar, and is never left out.
  const label = str(only, 'label');
  return [str(only, 'description'), str(only, 'tooltip')].every((more) => more.length === 0 || more === label) ? only : null;
}

/** What found its seat in the bar taken: Discard, where a link has it. */
function restOf(value: JsonRecord): { label: string; command: JsonRecord } | null {
  const more = obj(obj(value.seats)?.more);
  const command = obj(more?.command);
  return command === null ? null : { label: str(more, 'label'), command };
}

/** Under an item's words: the answers no list has (a pick of several), and what has no seat in the bar. */
function CardRest({ value, dispatch }: { value: JsonRecord; dispatch: Dispatch }) {
  const styles = useStyles();
  const phase = str(value, 'phase');
  const ask = phase === 'ask' ? obj(value.ask) : null;
  const guard = useItemGuard(itemOf(value), phase);
  const rest = restOf(value);
  const answers = (ask === null || Array.isArray(ask.answers) ? [] : arr(obj(ask.row)?.buttons))
    .map(obj)
    .filter((button): button is JsonRecord => button !== null);
  if (answers.length === 0 && rest === null) return null;
  return (
    <View style={styles.rest}>
      {answers.map((button, index) => {
        const command = obj(button.command);
        return (
          <FilledButton
            key={index}
            label={str(button, 'label')}
            recommended={isTrue(button, 'recommended')}
            onPress={guard.press(() => command !== null && dispatch(command as never))}
          />
        );
      })}
      {rest !== null ? <TextButton label={rest.label} onPress={guard.press(() => dispatch(rest.command as never))} /> : null}
    </View>
  );
}

/** Over a card's title, only where there is something: which app has it already, and the card's ⋯. The rest is in the line. */
function CardTop({ row, more }: { row: JsonRecord; more?: ReactNode }) {
  const styles = useStyles();
  const availability = str(row, 'availability');
  if (availability.length === 0 && (more === undefined || more === null)) return null;
  return (
    <View style={styles.cardTop}>
      <View style={styles.cardFrom}>
        {availability.length > 0 ? <StatusAvailabilityPill text={availability} inline /> : null}
      </View>
      {more}
    </View>
  );
}

/** The guard of what is on the card: the next one puts its buttons where these are. */
function useItemGuard(item: JsonRecord | null, phase = '', inSight = true): AnswerGuard {
  const answers = arr(item?.answers ?? obj(item?.row)?.buttons);
  return useAnswerGuard(
    JSON.stringify([phase, str(item, 'key'), str(item?.approval, 'key')]),
    [...answers, item?.dismiss].map((answer) => realStr(answer, 'label')),
    inSight,
  );
}

/** The answers of an ask, and on the last card what finished: one under another at the end of the card (side by side in a low window), each with what picking it means
 * (desktop inbox_catch_up/answers.rs, which numbers them for its keys). */
function Answers({
  of: ask,
  dispatch,
  onReply,
  inCard,
}: {
  of: JsonRecord | null;
  dispatch: Dispatch;
  onReply: (reply: JsonRecord) => void;
  /** Under the card's words, which scroll with them; over the bar else. */
  inCard: boolean;
}) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const { height, width, fontScale } = useWindowDimensions();
  const low = useLowWindow();
  const seq = str(ask, 'seq') || str(ask, 'key');
  const guard = useItemGuard(ask);
  const comment = obj(ask?.comment);
  const own = arr(ask?.answers)
    .map(obj)
    .filter((answer): answer is JsonRecord => answer !== null);
  // Comment + queue has its box, where the others have a `command`.
  const answers = inCardOrder(
    own,
    comment !== null ? { label: str(comment, 'label'), comment, busy: isTrue(obj(ask?.row), 'busy') } : null,
    (answer) => isTrue(answer, 'queues'),
  );
  if (answers.length === 0) return null;
  const words = answers.map((answer) => {
    const said = str(answer, 'label');
    const label = isTrue(answer, 'queues') || obj(answer.comment) !== null ? coreText(said) : said;
    const tooltip = str(answer, 'tooltip');
    return { label, more: str(answer, 'description') || (tooltip !== label ? tooltip : '') };
  });
  const perLine =
    comment !== null && answers.length === 2
      ? queueAnswersPerLine(
          words.map(({ label }) => label),
          width,
          fontScale,
        )
      : low
        ? answersPerLine(words)
        : shortAnswersPerLine(words, fontScale);
  const beside = perLine > 1;
  const rows = answers.map((answer, index) => {
    const { label, more: description } = words[index]!;
    const recommended = isTrue(answer, 'recommended');
    const busy = isTrue(answer, 'busy');
    const command = obj(answer.command);
    // Its icon beside its words, and many can be tapped in a row (desktop inbox_catch_up/answers.rs).
    const queues = isTrue(answer, 'queues');
    const box = obj(answer.comment);
    const icon = box !== null ? 'message-plus' : queues ? 'playlist-add' : null;
    const press = queues ? guard.tapThrough : guard.press;
    return (
      <Pressable
        key={index}
        {...ANSWER_TOUCH}
        accessibilityRole="button"
        accessibilityLabel={spokenAnswer(label, recommended)}
        disabled={busy}
        onPress={press(() => (box !== null ? onReply(box) : command !== null && dispatch(command as never)))}
        style={({ pressed }) => [
          styles.answer,
          beside && styles.beside,
          icon !== null && styles.queueAnswer,
          { backgroundColor: pressed ? P.neutralFillPressed : P.neutralFill, opacity: busy ? 0.5 : 1 },
        ]}
      >
        {icon !== null ? (
          <>
            <Glyph name={icon} size={20} color={P.foreground} />
            <Text style={[styles.answerLabel, styles.queueLabel]}>{label}</Text>
          </>
        ) : (
          <View style={[styles.answerWords, recommended && styles.starred]}>
            <Text style={styles.answerLabel}>{label}</Text>
            {description.length > 0 ? <Text style={styles.answerHint}>{description}</Text> : null}
          </View>
        )}
        {recommended ? <RecommendedStar corner color={P.foreground} /> : null}
      </Pressable>
    );
  });
  if (inCard) return <View style={styles.cardAnswers}>{answerLines(rows, perLine)}</View>;
  return (
    <ReadOn
      key={seq}
      style={[styles.answers, low && { maxHeight: Math.round(height * 0.3) }]}
      contentContainerStyle={styles.answersContent}
      edge={12}
    >
      {answerLines(rows, perLine)}
    </ReadOn>
  );
}

/** The words that led to an item ("You asked for this"), behind the line. */
function Why({ why }: { why: JsonRecord | null }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const words = str(why, 'text');
  if (words.length === 0) return null;
  return (
    <View style={styles.why}>
      <Glyph name="message" size={13} color={P.cardMuted} />
      <View style={styles.answerWords}>
        <Text style={styles.answerHint}>{str(why, 'label')}</Text>
        <Text style={styles.whyText} numberOfLines={4}>
          <RequestWords text={words} pieces={why?.pieces} />
        </Text>
      </View>
    </View>
  );
}

/** The bar at the bottom: the same four seats on every card (`CatchUpSeats`), as the core gives them, and between them
 * and the last one the item's one answer or its page's Send. Snooze shows its lengths in the bar itself. */
function Bar({
  value,
  dispatch,
  onReply,
  one,
  page,
  onPage,
}: {
  value: JsonRecord;
  dispatch: Dispatch;
  onReply: (reply: JsonRecord) => void;
  one: JsonRecord | null;
  /** What is in the bar of the Live page on the card. */
  page: PageBar | null;
  onPage: () => void;
}) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const phase = str(value, 'phase');
  const ask = obj(value.ask);
  const [snoozing, setSnoozing] = useState<string | null>(null);
  const run = (command: JsonRecord | null) => {
    if (command !== null) dispatch(command as never);
  };
  // The item on the card: every one can be put off (gx-chat-core `extras::row_snooze`).
  const item = phase === 'status' ? obj(value.card) : phase === 'ask' ? ask : null;
  const itemKey = str(item, 'key');
  // With Skip for now on finished work, which the seat's own list has.
  const snooze = arr(obj(obj(value.seats)?.snooze)?.lengths ?? item?.snooze);
  // Snooze's lengths cover the bar, whose buttons wait again after them.
  const guard = useItemGuard(phase === 'end' ? obj(value.end) : item, phase, snoozing === null);
  const pageSend = page !== null && !page.seen ? page.send : null;
  // The page's Send and the item's answer stand in one place: each waits on its own.
  const mainGuard = useAnswerGuard(
    JSON.stringify([phase, itemKey, str(item?.approval, 'key'), pageSend !== null]),
    [pageSend?.label ?? realStr(one, 'label')],
    snoozing === null,
  );
  if (snooze.length > 0 && itemKey.length > 0 && snoozing === itemKey) {
    return (
      <View style={styles.bar}>
        <Text style={styles.muted}>Snooze for</Text>
        {snooze
          .map(obj)
          .filter((length): length is JsonRecord => length !== null)
          .map((length, index) =>
            length.separator === true ? (
              <View key={index} style={styles.barLine} />
            ) : (
              <FilledButton
                key={index}
                label={str(length, 'label')}
                onPress={() =>
                  runSnoozeChoice<JsonRecord>(length, (command) => {
                    setSnoozing(null);
                    run(command);
                  })
                }
              />
            ),
          )}
        <TextButton label="Cancel" onPress={() => setSnoozing(null)} />
      </View>
    );
  }
  const seats = obj(value.seats);
  const seat = (name: string): CatchUpSeat | null => {
    const found = obj(seats?.[name]);
    if (found === null) return null;
    const command = obj(found.command);
    const hint = str(found, 'hint');
    // Skip, the arrow and Seen take every tap, however fast they come, but no finger that was down before the card came.
    // Discard waits, and so does the last card, which comes up under a tap meant for the one before it.
    const waits = phase === 'end' || ((name === 'fourth' || name === 'more') && !isTrue(found, 'link'));
    const press = waits ? guard.press : guard.tapThrough;
    return {
      label: str(found, 'label'),
      // A link's own words, of any length.
      says: isTrue(found, 'link') ? hint : undefined,
      main: isTrue(found, 'main'),
      arrow: str(found, 'icon') === 'arrow-right',
      onPress: command === null ? undefined : press(() => run(command)),
    };
  };
  const snoozeSeat = seat('snooze');
  if (snoozeSeat !== null && snooze.length > 0 && itemKey.length > 0) snoozeSeat.onPress = () => setSnoozing(itemKey);
  const replySeat = seat('reply');
  const given = obj(obj(seats?.reply)?.reply);
  const suggested = given !== null && obj(obj(ask?.row)?.suggestion) !== null;
  const reply = suggested ? toChat(given) : given;
  const replied = str(obj(seats?.reply), 'replied');
  if (replySeat !== null && suggested && replied.length === 0) replySeat.label = InboxCopy.addToChat;
  if (replySeat !== null && reply !== null && replied.length === 0) replySeat.onPress = () => onReply(reply);
  if (replySeat !== null && replied.length > 0) replySeat.says = `Replied: ${replied}`;
  const row = [seat('later') ?? snoozeSeat, replySeat, seat('fourth'), seat('next')];
  // A notice that floats alone has nothing to go on to: only what it has is there.
  const solo = isTrue(value, 'solo');
  const shown = solo ? row.filter((one) => one?.onPress !== undefined) : row;
  const command = obj(one?.command);
  const main: CatchUpSeat | null =
    // Words typed on a page that only waits to be seen are sent, too.
    pageSend !== null
      ? { label: coreText(pageSend.label), onPress: pageSend.disabled ? undefined : mainGuard.press(onPage), testID: 'catch-up-page-send' }
      : one === null
        ? null
        : {
            label: str(one, 'label'),
            onPress:
              command === null || isTrue(one, 'busy') ? undefined : mainGuard.press(() => dispatch(command as never)),
            testID: 'catch-up-answer',
          };
  return shown.length > 0 || main !== null ? (
        <CatchUpSeats
          seats={solo && main !== null ? [...shown, { ...main, main: true }] : shown}
          main={solo ? undefined : main}
          maxWidth={SEATS_MAX}
          colors={{
            foreground: P.foreground,
            bar: P.panel,
            fill: P.neutralFill,
            fillPressed: P.neutralFillPressed,
            mainFill: P.ink(0.19),
            mainFillPressed: P.ink(0.26),
          }}
        />
  ) : null;
}

/**
 * What a ping or a to-do style status that is not a page says, as its floating card says it
 * (desktop dock_row_card.rs, the phone's Inbox sheet): its whole description, who it is for,
 * its text for agents once picked in the ⋯ (`forAgents`), and its link.
 */
function RowContent({ row, dispatch, forAgents = false }: { row: JsonRecord; dispatch: Dispatch; forAgents?: boolean }) {
  const P = useTranscriptTheme();
  const title = str(row, 'title');
  const body = str(row, 'body');
  return (
    <>
      {body.length > 0 ? (
        <WorkDescription
          text={body}
          realText={str(row, 'realBody') || undefined}
          color={P.cardMuted}
          title={title}
          dispatch={dispatch}
        />
      ) : null}
      <WhatToCheck row={row} dispatch={dispatch} />
      {forAgents ? <ForAgentsBox row={row} dispatch={dispatch} /> : null}
      {/* The bar's Open has every other row's link. */}
      {obj(row.statusAction) !== null && obj(row.suggestion) !== null ? (
        <StatusActionButton action={obj(row.statusAction)} dispatch={dispatch} />
      ) : null}
    </>
  );
}

/** A ping in the card: what it is and who it is from, its title, what its floating card says or
 * what an approval asks, and the words that led to it. */
function AskCard({ ask, chat, dispatch }: { ask: JsonRecord; chat: RustChat; dispatch: Dispatch }) {
  const styles = useStyles();
  const row = obj(ask.row) ?? {};
  const approval = obj(ask.approval);
  // Keeping Autopilot off a question decides about it too.
  const guard = useItemGuard(ask);
  const leaveIt: RustChat['dispatch'] = (action) => guard.press(() => dispatch(action as never))();
  const title = str(ask, 'title');
  if (secretOfRow(row).length > 0) {
    return (
      <View style={styles.askCard}>
        <GoneNotice gone={obj(ask.gone)} dispatch={dispatch} />
        <SecretPing chat={chat} row={row} replyInBar onOpenSender={(command) => dispatch(command as never)} />
      </View>
    );
  }
  return (
    <View style={styles.askCard}>
      <CardTop row={row} />
      {approval !== null ? (
        <ApprovalSpansText display={approval.titleDisplay} fallback={title} style={styles.askTitle} />
      ) : (
        <Text style={styles.askTitle}>{title}</Text>
      )}
      {/* Who asks for a permission stays with what it asks. */}
      {approval !== null || permissionMark(row) !== null ? (
        <SenderLine row={row} onOpen={(command) => dispatch(command as never)} />
      ) : null}
      <GoneNotice gone={obj(ask.gone)} dispatch={dispatch} />
      <RowContent row={row} dispatch={dispatch} />
      {/* What this chat's own approval allows. A thread's says it in its own card below. */}
      {approval === null && isTrue(row, 'commandLines') ? <ApprovalCommand row={row} inCard /> : null}
      {approval === null ? <PlainStep step={stepOf(row)} /> : null}
      <ApprovalWhy why={approval?.approvalWhy ?? row.approvalWhy} dispatch={dispatch} />
      {approval !== null ? (
        <>
          <RelayedAsk card={approval} />
          <RelayedAskEnd card={approval} />
          {hasAutopilotLine(approval.autopilot) ? (
            <AutopilotLine line={approval.autopilot} dispatch={leaveIt} buttons={[]} />
          ) : null}
        </>
      ) : hasAutopilotLine(row.autopilot) ? (
        // This chat's own approval: when the agent goes on without it, and Leave it.
        <AutopilotLine line={row.autopilot} dispatch={leaveIt} buttons={[]} />
      ) : null}
    </View>
  );
}

/** How many items come after the one on screen. */
function itemsLeft(value: JsonRecord): number {
  return arr(obj(value.listView)?.sections)
    .flatMap((section) => arr(obj(section)?.items))
    .filter((item) => str(obj(item), 'state') === 'left').length;
}

/** What clears everything finished, while the run is at a finished item. Mark all seen is only in the Inbox's Review ⋯. */
function clearAllOf(value: JsonRecord): JsonRecord | null {
  if (obj(obj(value.card)?.review) !== null) return null;
  const finished = arr(obj(value.listView)?.sections)
    .map(obj)
    .find((section) => str(section, 'id') === 'finished');
  return obj(obj(finished?.readAll)?.command);
}

/** A status that is not a page: who sent it and when, its title and text; swipe right to read, left for later. */
function StatusCard({
  value,
  dispatch,
  answers,
  fills,
}: {
  value: JsonRecord;
  dispatch: Dispatch;
  answers: ReactNode;
  fills: boolean;
}) {
  const styles = useStyles();
  const card = obj(value.card) ?? {};
  const read = obj(card.read);
  const later = obj(card.later);
  const tx = useRef(new Animated.Value(0)).current;
  const actions = useRef({ read, later });
  actions.current = { read, later };
  // What its floating card says.
  const note = isTrue(card, 'note') ? obj(card.row) : null;
  const [agentsShown, setAgentsShown] = useState(false);
  const pageId = str(card, 'id') || str(card, 'pageId');
  // Runs from a swipe on: a card that is still there then comes back into sight.
  const stays = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    tx.setValue(0);
    return () => clearTimeout(stays.current);
  }, [pageId, tx]);
  const settle = useSettle();
  const pan = useMemo(
    () =>
      PanResponder.create(
        cardSwipe({
          follow: (dx) => tx.setValue(dx),
          back: () => settle(tx, 0, () => Animated.spring(tx, { toValue: 0, useNativeDriver: true, bounciness: 4 })),
          away: (way) => {
            const command = way === 'right' ? actions.current.read : actions.current.later;
            if (command === null) return false;
            const toValue = way === 'right' ? 480 : -480;
            settle(
              tx,
              toValue,
              () => Animated.timing(tx, { toValue, duration: 160, useNativeDriver: true }),
              () => {
                dispatch(command as never);
                clearTimeout(stays.current);
                stays.current = setTimeout(() => tx.setValue(0), STAYS_MS);
              },
            );
            return true;
          },
        }),
      ),
    [dispatch, settle, tx],
  );
  const rotate = tx.interpolate({ inputRange: [-300, 0, 300], outputRange: ['-6deg', '0deg', '6deg'] });
  return (
    <View style={fills && styles.grows}>
      <Animated.View {...pan.panHandlers} style={{ flexGrow: fills ? 1 : 0, transform: [{ translateX: tx }, { rotate }] }}>
        <DeckCard left={itemsLeft(value)} fills={fills}>
          <CardTop
            row={note ?? card}
            more={
              str(note, 'detailsBody').trim().length > 0 ? (
                <ForAgentsMenu row={note} shown={agentsShown} onToggle={() => setAgentsShown((was) => !was)} />
              ) : null
            }
          />
          <Text style={styles.askTitle}>{str(card, 'title')}</Text>
          <GoneNotice gone={obj(card.gone)} dispatch={dispatch} />
          {note !== null ? <RowContent row={note} dispatch={dispatch} forAgents={agentsShown} /> : null}
          {answers}
        </DeckCard>
      </Animated.View>
      <Text style={styles.hint}>{str(card, 'hint')}</Text>
    </View>
  );
}

/**
 * A page its agent retired or replaced while the run was on it (gx-chat-core
 * `inbox_catch_up::gone_notice`, #1549): Retired or Replaced, what that means, and Open newest
 * when the newer copy is known. The card stays until the reader moves on, as on the desktop.
 */
function GoneNotice({ gone, dispatch }: { gone: JsonRecord | null; dispatch: Dispatch }) {
  const styles = useStyles();
  if (gone === null) return null;
  const newest = obj(gone.newest);
  const command = obj(newest?.command);
  return (
    <View style={styles.gone}>
      <View style={styles.goneTop}>
        <Text style={styles.goneLabel}>{str(gone, 'label')}</Text>
        <Text style={[styles.muted, { flex: 1 }]}>{str(gone, 'line')}</Text>
      </View>
      {command !== null ? (
        <FilledButton label={str(newest, 'label') || 'Open newest'} onPress={() => dispatch(command as never)} />
      ) : null}
    </View>
  );
}

function Pause({ pause }: { pause: JsonRecord | null }) {
  const styles = useStyles();
  return (
    <View style={styles.done}>
      <Done title={str(pause, 'title')} chips={arr(pause?.chips)} />
      <Text style={styles.prose}>{str(pause, 'line')}</Text>
    </View>
  );
}

function End({ end }: { end: JsonRecord | null }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const kept = arr(end?.kept)
    .map(obj)
    .filter((row): row is JsonRecord => row !== null);
  const note = str(end, 'note');
  const next = obj(end?.next);
  return (
    <View style={styles.done}>
      <Done title={str(end, 'title')} chips={arr(end?.chips)} />
      {kept.length > 0 ? (
        <View style={styles.kept}>
          {kept.map((row, index) => (
            <View key={str(row, 'key') || String(index)} style={[styles.keptRow, index > 0 && styles.keptRule]}>
              <Glyph
                size={13}
                {...(str(row, 'kind') === 'status'
                  ? { name: 'file' as const, color: P.cardMuted }
                  : (permissionMark({ kind: row.askKind }) ?? { name: 'help-circle' as const, color: ASK_PINK }))}
              />
              <Text style={styles.keptTitle} numberOfLines={1}>
                {str(row, 'title')}
              </Text>
              <Text style={styles.muted}>{shortAge(str(row, 'age'))}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {note.length > 0 ? (
        // `note` is a key the chat core keeps real: masked where drawn.
        <Text style={styles.prose}>
          <Masked text={note} chat />
        </Text>
      ) : null}
      {next !== null ? <Text style={styles.prose}>{str(next, 'line')}</Text> : null}
    </View>
  );
}

function Done({ title, chips }: { title: string; chips: unknown[] }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  return (
    <>
      <View style={styles.doneMark}>
        <Glyph name="circle-check" size={20} color={P.foreground} />
      </View>
      <Text style={styles.doneTitle}>{title}</Text>
      <View style={styles.chips}>
        {chips
          .map(obj)
          .filter((chip): chip is JsonRecord => chip !== null)
          .map((chip, index) => (
            <View key={index} style={styles.chip}>
              <Text style={styles.chipCount}>{String(chip.count ?? 0)}</Text>
              <Text style={styles.muted}>{str(chip, 'label')}</Text>
            </View>
          ))}
      </View>
    </>
  );
}

function FilledButton({
  label,
  onPress,
  icon,
  next = false,
  recommended = false,
}: {
  label: string;
  onPress: () => void;
  icon?: GlyphName;
  /** The card's next step, which stands out from the rest. */
  next?: boolean;
  recommended?: boolean;
}) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  return (
    <Pressable
      {...ANSWER_TOUCH}
      accessibilityRole="button"
      accessibilityLabel={spokenAnswer(label, recommended)}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: next ? P.ink(pressed ? 0.26 : 0.19) : pressed ? P.neutralFillPressed : P.neutralFill },
      ]}
    >
      {icon !== undefined ? <Glyph name={icon} size={13} color={P.cardMuted} /> : null}
      <Text style={styles.buttonText}>{label}</Text>
      {recommended ? <RecommendedStar color={P.foreground} /> : null}
    </Pressable>
  );
}

function TextButton({ label, onPress }: { label: string; onPress: () => void }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  return (
    <Pressable {...ANSWER_TOUCH} accessibilityRole="button" hitSlop={8} onPress={onPress}>
      {({ pressed }) => <Text style={[styles.textButton, pressed && { color: P.foreground }]}>{label}</Text>}
    </Pressable>
  );
}

const useStyles = themedStyles((P) => ({
  /** Before Custom… among Snooze's lengths. */
  barLine: { width: 1, height: 18, backgroundColor: P.ink(0.18) },
  catchUpButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 26,
    paddingHorizontal: 4,
    borderRadius: 6,
    flexShrink: 0,
  },
  catchUpCount: { fontSize: WORKING_VISUAL.fontSize, color: P.foreground, fontVariant: ['tabular-nums'] },
  body: { flexDirection: 'column' },
  fill: { flex: 1, minHeight: 0 },
  inner: { flex: 1, minHeight: 0 },
  deck: { flex: 1, minHeight: 0 },
  // A notice on its own: as tall as its card, up to the sheet's most. Never on top of a `flex: 1`, which beats `flexBasis: 'auto'` in React Native: the words then have no height and only the answers show.
  fits: { flexShrink: 1, minHeight: 0 },
  abovePage: { padding: 10 },
  scroll: { flex: 1 },
  scrollContent: { flexGrow: 1, justifyContent: 'center', paddingBottom: 12 },
  bar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 14,
  },
  /** What no seat of the bar is for. */
  rest: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingTop: 4 },
  // At the card's lower end, so they stand in one place under short words, too.
  cardAnswers: { gap: 8, paddingTop: 6, marginTop: 'auto' },
  askCard: { gap: 10 },
  grows: { flexGrow: 1 },
  answers: { flexGrow: 0, flexShrink: 0, maxHeight: 280 },
  answersContent: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 12, gap: 8 },
  beside: { flex: 1 },
  answer: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  queueAnswer: { justifyContent: 'center', gap: 6, paddingHorizontal: 8 },
  queueLabel: { flexShrink: 1 },
  answerWords: { flex: 1, minWidth: 0 },
  starred: { paddingRight: RECOMMENDED_STAR_ROOM },
  answerLabel: { fontSize: PROSE_SIZE, fontWeight: '500', color: P.foreground },
  answerHint: { fontSize: 12, lineHeight: 17, color: P.cardMuted },
  why: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: P.ink(0.04),
  },
  whyText: { fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, color: P.prose },
  askTitle: { fontSize: 18, lineHeight: 25, fontWeight: '600', color: P.foreground },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardFrom: { flex: 1, minWidth: 0 },
  gone: { gap: 8, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: P.ink(0.12) },
  goneTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  goneLabel: {
    paddingHorizontal: 6,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: P.ink(0.12),
    fontWeight: '600',
    color: P.foreground,
  },
  muted: { fontSize: PROSE_SIZE, color: P.cardMuted },
  hint: { fontSize: PROSE_SIZE, color: P.cardMuted, textAlign: 'center', marginTop: 10 },
  buttons: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 10, marginTop: 10 },
  button: { height: 38, paddingHorizontal: 14, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 6 },
  buttonText: { fontSize: PROSE_SIZE, color: P.foreground },
  textButton: { fontSize: PROSE_SIZE, color: P.muted, paddingHorizontal: 6 },
  done: { alignItems: 'center', gap: 12, paddingVertical: 12 },
  doneMark: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: P.ink(0.06),
  },
  doneTitle: { fontSize: 18, fontWeight: '600', color: P.foreground },
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 },
  chip: {
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: P.ink(0.06),
  },
  chipCount: { fontSize: PROSE_SIZE, color: P.foreground },
  prose: { fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, color: P.prose, textAlign: 'center' },
  kept: { alignSelf: 'stretch', borderRadius: 8, borderWidth: 1, borderColor: P.inputBorder },
  keptRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8 },
  keptRule: { borderTopWidth: 1, borderTopColor: P.inputBorder },
  keptTitle: { flex: 1, minWidth: 0, fontSize: PROSE_SIZE, color: P.foreground },
}));
