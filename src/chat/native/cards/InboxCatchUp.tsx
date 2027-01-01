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
 * CDXC:Coordinators 2026-12-06 SEE-ALSO: the user's decision lives in the main repo's
 * packages/gx-chat-core/src/extras/inbox_catch_up.rs; the desktop draws the same run
 * (apps/desktop/src/app/native_chat/inbox_catch_up.rs).
 */
import { ANSWER_TOUCH, useAnswerGuard, type AnswerGuard } from './AnswerGuard';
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
import { CatchUpSeats, type CatchUpSeat } from './CatchUpSeats';
import { answerLines, answersPerLine, ReadOn, shortAnswersPerLine, useLowWindow } from './ReadOn';
import type { SheetSize } from './pageArtBackdrop';
import { openWorkReply, WorkDescription } from './workItemParts';
import { toChat } from '../../../inbox/addToChat';
import { ApprovalSpansText } from './ApprovalText';
import { RECOMMENDED_STAR_ROOM, RecommendedStar, spokenAnswer } from './askCard';
import { AutopilotLine, hasAutopilotLine } from './AutopilotLine';
import { RequestWords } from './RequestWords';
import { RelayedAsk, RelayedAskEnd } from './RelayedApprovalCard';
import { UndoNotice } from '../../../components/common/UndoNotice';
import { useSettle } from '../../../components/common/useSettle';
import { reopenReply, useQuestionReplyOwner } from '../transcript/QuestionReply';
import { SecretPing, secretOfRow } from './SecretRequestCard';
import { shortAge } from './questionAge';

type Dispatch = (action: never) => void;

const SWIPE_AT = 90;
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

/** The run's card in a sheet: a status, the pause, an ask, or the end. */
export function CatchUpSheet({
  value,
  chat,
  onEndStart,
}: {
  value: JsonRecord | null;
  chat: RustChat;
  /** Closed before the run was there. */
  onEndStart: () => void;
}) {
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
  const visible = value !== null && phase.length > 0;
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
  return (
    <Sheet
      visible={visible}
      backdrop={<CatchUpBackdrop open={visible} onSize={setSize} />}
      onClose={() => {
        if (starting) {
          send({ type: 'inboxCatchUp', op: 'close' } as never);
          onEndStart();
        } else if (close !== null) dispatch(close as never);
      }}
      onDismissed={() => {
        const open = replyAfter.current;
        replyAfter.current = null;
        open?.();
      }}
      title={str(value, 'title') || 'Catch up'}
      subtitle={str(value, 'counts')}
      accessory={
        clearAll !== null ? (
          <ClearButton
            label={InboxCopy.clearAll}
            testID="inbox-catch-up-clear"
            onPress={() => dispatch(clearAll as never)}
          />
        ) : undefined
      }
      maxHeight="100%"
    >
      {starting ? (
        <CatchUpRoom />
      ) : value !== null ? (
        <CatchUpBody
          value={value}
          chat={chat}
          dispatch={dispatch}
          onReply={reply}
          onUndo={undo}
          sheetSize={size}
          leaving={leaving}
        />
      ) : null}
    </Sheet>
  );
}

/** The height a run's cards take. */
function useRunHeight(): number {
  const { height } = useWindowDimensions();
  // The sheet's title takes more than the rest of a low window.
  return Math.round(height * (useLowWindow() ? 0.68 : 0.82));
}

function CatchUpRoom() {
  return <View style={{ height: useRunHeight() }} />;
}

function CatchUpBody({
  value,
  chat,
  dispatch,
  onReply,
  onUndo,
  sheetSize,
  leaving,
}: {
  value: JsonRecord;
  chat: RustChat;
  dispatch: Dispatch;
  onReply: (reply: JsonRecord) => void;
  onUndo: (command: JsonRecord) => void;
  sheetSize: SheetSize | null;
  leaving: RefObject<(() => Promise<void>) | null>;
}) {
  const styles = useStyles();
  const height = useRunHeight();
  const [bodyY, setBodyY] = useState(0);
  const [deckY, setDeckY] = useState(0);
  const phase = str(value, 'phase');
  const solo = isTrue(value, 'solo');
  const done = obj(value.done);
  const item = phase === 'status' ? obj(value.card) : phase === 'ask' ? obj(value.ask) : null;
  const url = str(obj(obj(item?.open)?.page), 'url');
  const key = str(item, 'seq') || str(item, 'key') || phase;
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
  return (
    <View
      style={[styles.body, solo ? { maxHeight: height } : { height }]}
      onLayout={({ nativeEvent }) => setBodyY(nativeEvent.layout.y)}
    >
      <View style={solo ? styles.innerFits : styles.inner}>
        {solo ? null : (
          <View style={styles.sides}>
            <Progress value={value} />
          </View>
        )}
        <View style={solo ? styles.fits : styles.deck} onLayout={({ nativeEvent }) => setDeckY(nativeEvent.layout.y)}>
          {url.length > 0 ? (
            <DeckPageCard
              key={key}
              url={url}
              title={str(item, 'title')}
              meta={(phase === 'status'
                ? [str(item, 'from'), str(item, 'place'), str(item, 'sent')]
                : [str(item, 'from'), shortAge(str(obj(item?.row), 'age'))]
              )
                .filter((part) => part.length > 0)
                .join(' · ')}
              above={
                <View style={styles.abovePage}>
                  <SenderLine
                    row={phase === 'status' ? item : obj(item?.row)}
                    onOpen={(command) => dispatch(command as never)}
                  />
                  <GoneNotice gone={obj(item?.gone)} dispatch={dispatch} />
                  <Why why={obj(item?.why)} oneLine />
                </View>
              }
              sheetSize={sheetSize}
              origin={{ x: 0, y: bodyY + deckY }}
              leaving={leaving}
              atOnce={atOnce}
              onOpenFull={() => dispatch(obj(item?.open) as never)}
            />
          ) : (
            <ReadOn
              key={key}
              style={solo ? styles.fits : styles.scroll}
              contentContainerStyle={styles.scrollContent}
              edge={CARD_EDGE}
            >
              {phase === 'status' ? <StatusCard key={key} value={value} dispatch={dispatch} /> : null}
              {phase === 'ask' ? (
                <DeckCard key={key} left={itemsLeft(value)}>
                  <AskCard ask={obj(value.ask) ?? {}} chat={chat} dispatch={dispatch} />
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
                </DeckCard>
              ) : null}
            </ReadOn>
          )}
        </View>
        {done !== null ? (
          <View style={styles.sides}>
            <LastDone done={done} onUndo={onUndo} />
          </View>
        ) : null}
      </View>
      <Answers
        of={phase === 'ask' ? obj(value.ask) : phase === 'end' ? obj(value.end) : obj(value.card)}
        dispatch={dispatch}
        onReply={onReply}
      />
      <Bar value={value} dispatch={dispatch} onReply={onReply} />
    </View>
  );
}

/** A card's first line, as on the desktop: its mark, how it stands, who it is from, and when. */
function CardTop({ row, from, age, more }: { row: JsonRecord; from: string; age: string; more?: ReactNode }) {
  const styles = useStyles();
  const status = str(row, 'kind') === 'status';
  const permission = permissionMark(row);
  const availability = str(row, 'availability');
  // Beside a pill there is no room for who it is from on a phone: that takes the next line.
  const under = availability.length > 0;
  const P = useTranscriptTheme();
  const kind = withoutRating(row.priority, from);
  return (
    <>
    <View style={styles.cardTop}>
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
      <View style={styles.cardFrom}>
        {under ? (
          <StatusAvailabilityPill text={availability} inline />
        ) : (
          <Text style={styles.muted} numberOfLines={1}>
            {kind}
          </Text>
        )}
      </View>
      <Text style={styles.muted}>{age}</Text>
      {more}
    </View>
    {under ? <Text style={styles.muted}>{kind}</Text> : null}
    </>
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

/** The answers of an ask, Seen or Merge on what is for review, and on the last card what finished: one under another right above the bar (side by side in a low window), each with what picking it means
 * (desktop inbox_catch_up/answers.rs, which numbers them for its keys). */
function Answers({
  of: ask,
  dispatch,
  onReply,
}: {
  of: JsonRecord | null;
  dispatch: Dispatch;
  onReply: (reply: JsonRecord) => void;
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

/** The words that led to an item ("You asked for this"), under its text. */
function Why({ why, oneLine = false }: { why: JsonRecord | null; oneLine?: boolean }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const words = str(why, 'text');
  if (words.length === 0) return null;
  if (oneLine) {
    return (
      <View style={styles.whyLine}>
        <Glyph name="message" size={13} color={P.cardMuted} />
        <Text style={styles.answerHint}>{str(why, 'label')}</Text>
        <Text style={[styles.whyText, styles.answerWords]} numberOfLines={1}>
          <RequestWords text={words} pieces={why?.pieces} />
        </Text>
      </View>
    );
  }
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

/** The bar at the bottom: the same four seats on every card (`CatchUpSeats`), as the core gives them, and above them the
 * few answers no seat is for. Snooze shows its lengths in the bar itself. */
function Bar({
  value,
  dispatch,
  onReply,
}: {
  value: JsonRecord;
  dispatch: Dispatch;
  onReply: (reply: JsonRecord) => void;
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
  const guard = useItemGuard(item, phase, snoozing === null);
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
  const more = seat('more');
  // The answers a list above the bar does not have: a pick of several.
  const isPage = str(obj(obj(ask?.open)?.page), 'url').length > 0;
  const answers =
    phase !== 'ask' || isPage || Array.isArray(ask?.answers)
      ? []
      : arr(obj(ask?.row)?.buttons)
          .map(obj)
          .filter((button): button is JsonRecord => button !== null);
  return (
    <>
      {answers.length > 0 || more !== null ? (
        <View style={styles.aboveBar}>
          {answers.map((button, index) => (
            <FilledButton
              key={index}
              label={str(button, 'label')}
              recommended={isTrue(button, 'recommended')}
              onPress={guard.press(() => run(obj(button.command)))}
            />
          ))}
          {more?.onPress !== undefined ? <TextButton label={more.label} onPress={more.onPress} /> : null}
        </View>
      ) : null}
      {shown.length > 0 ? (
        <CatchUpSeats
          seats={shown}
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
      ) : null}
    </>
  );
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
      <CardTop row={row} from={str(ask, 'from')} age={shortAge(str(row, 'age'))} />
      {approval !== null ? (
        <ApprovalSpansText display={approval.titleDisplay} fallback={title} style={styles.askTitle} />
      ) : (
        <Text style={styles.askTitle}>{title}</Text>
      )}
      <SenderLine row={row} onOpen={(command) => dispatch(command as never)} />
      <GoneNotice gone={obj(ask.gone)} dispatch={dispatch} />
      <RowContent row={row} dispatch={dispatch} />
      {/* What this chat's own approval allows. A thread's says it in its own card below. */}
      {approval === null && isTrue(row, 'commandLines') ? <ApprovalCommand row={row} inCard /> : null}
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
      <Why why={obj(ask.why)} />
    </View>
  );
}

function Progress({ value }: { value: JsonRecord }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const split = typeof value.statusesSplit === 'number' ? value.statusesSplit : 0;
  return (
    <View style={styles.progress}>
      {arr(value.progress).map((segment, index) => (
        <View
          key={index}
          style={[
            styles.segment,
            index === split && split > 0 && { marginLeft: 8 },
            { backgroundColor: P.ink(isTrue(obj(segment) ?? {}, 'done') ? 0.7 : 0.12) },
          ]}
        />
      ))}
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
function StatusCard({ value, dispatch }: { value: JsonRecord; dispatch: Dispatch }) {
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
  useEffect(() => {
    tx.setValue(0);
  }, [pageId, tx]);
  const settle = useSettle();
  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gesture) =>
          Math.abs(gesture.dx) > 12 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.4,
        onPanResponderMove: (_evt, gesture) => tx.setValue(gesture.dx),
        onPanResponderRelease: (_evt, gesture) => {
          const { read: right, later: left } = actions.current;
          const command = gesture.dx >= SWIPE_AT ? right : gesture.dx <= -SWIPE_AT ? left : null;
          if (command === null) {
            settle(tx, 0, () => Animated.spring(tx, { toValue: 0, useNativeDriver: true, bounciness: 4 }));
            return;
          }
          const toValue = gesture.dx > 0 ? 480 : -480;
          settle(
            tx,
            toValue,
            () => Animated.timing(tx, { toValue, duration: 160, useNativeDriver: true }),
            () => dispatch(command as never),
          );
        },
        onPanResponderTerminate: () =>
          settle(tx, 0, () => Animated.spring(tx, { toValue: 0, useNativeDriver: true })),
      }),
    [dispatch, settle, tx],
  );
  const rotate = tx.interpolate({ inputRange: [-300, 0, 300], outputRange: ['-6deg', '0deg', '6deg'] });
  return (
    <View>
      <Animated.View {...pan.panHandlers} style={{ transform: [{ translateX: tx }, { rotate }] }}>
        <DeckCard left={itemsLeft(value)}>
          <CardTop
            row={note ?? card}
            from={[str(card, 'from') || str(card, 'thread'), str(card, 'place')].filter((part) => part.length > 0).join(' · ')}
            age={str(card, 'sent')}
            more={<ForAgentsMenu row={note} shown={agentsShown} onToggle={() => setAgentsShown((was) => !was)} />}
          />
          <Text style={styles.askTitle}>{str(card, 'title')}</Text>
          <SenderLine row={note ?? card} onOpen={(command) => dispatch(command as never)} />
          <GoneNotice gone={obj(card.gone)} dispatch={dispatch} />
          {note !== null ? <RowContent row={note} dispatch={dispatch} forAgents={agentsShown} /> : null}
          <Why why={obj(card.why)} />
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

/** What was done last, with Undo while it can be taken back: it stays as long as the run is open (CDXC:Coordinators
 * 2026-12-26 in gx-chat-core `inbox_catch_up/steps.rs`). */
function LastDone({ done, onUndo }: { done: JsonRecord; onUndo: (command: JsonRecord) => void }) {
  const command = obj(done.undo);
  return (
    <UndoNotice
      words={[str(done, 'what'), str(done, 'title')].filter((part) => part.length > 0).join(': ')}
      undo={InboxCopy.undo}
      onUndo={command === null ? null : () => onUndo(command)}
      time={
        typeof done.undoUntilMs === 'number' && typeof done.undoWaitMs === 'number'
          ? { untilMs: done.undoUntilMs, waitMs: done.undoWaitMs }
          : null
      }
    />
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
  inner: { flex: 1, minHeight: 0, gap: 12 },
  sides: { paddingHorizontal: 16 },
  deck: { flex: 1, minHeight: 0 },
  // A notice on its own: as tall as its card, up to the sheet's most. Never on top of a `flex: 1`, which beats `flexBasis: 'auto'` in React Native: the words then have no height and only the answers show.
  fits: { flexShrink: 1, minHeight: 0 },
  innerFits: { flexShrink: 1, minHeight: 0, gap: 12 },
  abovePage: { gap: 8, paddingHorizontal: 16 },
  whyLine: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 8 },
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
  /** What no seat of the bar is for, above it. */
  aboveBar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16 },
  askCard: { gap: 10 },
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
  progress: { flexDirection: 'row', gap: 4 },
  segment: { flex: 1, height: 3, borderRadius: 2 },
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
