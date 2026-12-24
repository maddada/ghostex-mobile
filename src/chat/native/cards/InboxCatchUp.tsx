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
 * CDXC:Coordinators 2026-12-06 SEE-ALSO: the user's decision lives in the main repo's
 * packages/gx-chat-core/src/extras/inbox_catch_up.rs; the desktop draws the same run
 * (apps/desktop/src/app/native_chat/inbox_catch_up.rs).
 */
import { Masked } from '../../../broadcast/Masked';
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Animated, PanResponder, Platform, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';

import type { ChatDocument } from '../../rust/document';
import type { RustChat } from '../../rust/useRustChat';
import { ChatButton } from './primitives';
import { runSnoozeChoice } from '../../../components/common/dialog/pickSnoozeEnd';
import { Sheet } from '../composer/Sheet';
import { PROSE_LINE, PROSE_SIZE, themedStyles, useTranscriptTheme } from '../transcript/theme';
import { Glyph, type GlyphName } from './icons';
import { VISUAL as WORKING_VISUAL } from './WorkingStrip';
import { AT_ONCE, useAnswerGuard, type AnswerGuard } from './AnswerGuard';
import { arr, isTrue, obj, realStr, str, type JsonRecord } from './json';
import {
  StatusActionButton,
  StatusAvailabilityPill,
  StatusDetailsFold,
  statusRowInFinished,
  StatusRowMark,
  WhatToCheck,
} from './InboxStatuses';
import { CatchUpBackdrop, DeckCard, DeckPageCard } from './CatchUpDeck';
import type { SheetSize } from './pageArtBackdrop';
import { answersNothing, askIdentity, openWorkReply, WorkDescription } from './workItemParts';
import { ApprovalSpansText } from './ApprovalText';
import { AutopilotLine, hasAutopilotLine } from './AutopilotLine';
import { RequestWords } from './RequestWords';
import { RelayedAsk, RelayedAskEnd } from './RelayedApprovalCard';
import { useChatInView } from '../transcript/context';
import { useQuestionReplyOwner } from '../transcript/QuestionReply';

type Dispatch = (action: never) => void;

const SWIPE_AT = 90;
/** The colour of what waits for the user, as in the Inbox. */
const ASK_PINK = '#f472b6';

/** The run, or null while none is going. */
export function dockCatchUp(document: ChatDocument | null): JsonRecord | null {
  return obj(obj(document?.workDock)?.catchUp);
}

/** Catch up's ▶ button in the Inbox bar, or null with nothing to go through. */
export function dockCatchUpButton(document: ChatDocument | null): JsonRecord | null {
  return obj(obj(document?.workDock)?.catchUpButton);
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
  // The end closes itself.
  const end = phase === 'end' ? obj(value?.end) : null;
  const wait = end === null ? null : Number(end.closeAfterMs ?? 2000);
  const command = JSON.stringify(obj(end?.back)?.command ?? null);
  useEffect(() => {
    if (wait === null || command === 'null') return;
    const timer = setTimeout(() => dispatch(JSON.parse(command) as never), wait);
    return () => clearTimeout(timer);
  }, [wait, command, dispatch]);
}

/** The run's card in a sheet: a status, the pause, an ask, or the end. */
export function CatchUpSheet({ value, dispatch: send }: { value: JsonRecord | null; dispatch: Dispatch }) {
  // An open page hands over what was typed and not saved yet before a button takes it away.
  const leaving = useRef<(() => Promise<void>) | null>(null);
  const dispatch: DispatchWhile = (action, stands = () => true) => {
    const leave = leaving.current;
    if (leave === null) send(action);
    else void leave().finally(() => stands() && send(action));
  };
  const phase = str(value, 'phase');
  const visible = value !== null && phase.length > 0;
  const close = obj(value?.close);
  // From the tap on, not only once the page has handed over: until then another tap would go to the next item.
  const list = useRef('');
  const [step, go] = useRunSteps(value, dispatch, list);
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
  const [size, setSize] = useState<SheetSize | null>(null);
  const page = obj(obj(obj(value?.card)?.open)?.page);
  const onPage = value !== null && phase === 'status' && page !== null;
  const [readAll, readAllGuard] = useReadAll(value, step, onPage);
  list.current = readAllGuard.asked;
  const pageReadAll = onPage ? readAll : null;
  return (
    <Sheet
      visible={visible}
      backdrop={<CatchUpBackdrop open={visible} onSize={setSize} />}
      onClose={() => close !== null && dispatch(close as never)}
      onDismissed={() => {
        const open = replyAfter.current;
        replyAfter.current = null;
        open?.();
      }}
      title={str(value, 'title') || 'Catch up'}
      subtitle={str(value, 'counts')}
      accessory={
        // A page's card fills the sheet, so its button is up here instead of under it.
        pageReadAll !== null ? (
          <ChatButton
            key={readAllGuard.key}
            label={str(pageReadAll, 'label')}
            icon="checks"
            onPress={readAllGuard.press(() => go(pageReadAll.command as never))}
          />
        ) : undefined
      }
      maxHeight="100%"
    >
      {value !== null ? (
        <CatchUpBody value={value} step={step} dispatch={go} onReply={reply} sheetSize={size} leaving={leaving} />
      ) : null}
    </Sheet>
  );
}

function CatchUpBody({
  value,
  step,
  dispatch,
  onReply,
  sheetSize,
  leaving,
}: {
  value: JsonRecord;
  step: Step;
  dispatch: Dispatch;
  onReply: (reply: JsonRecord) => void;
  sheetSize: SheetSize | null;
  leaving: RefObject<(() => Promise<void>) | null>;
}) {
  const styles = useStyles();
  const { height } = useWindowDimensions();
  const [bodyY, setBodyY] = useState(0);
  const [deckY, setDeckY] = useState(0);
  const phase = str(value, 'phase');
  const undo = obj(value.undo);
  const item = phase === 'status' ? obj(value.card) : phase === 'ask' ? obj(value.ask) : null;
  const url = str(obj(obj(item?.open)?.page), 'url');
  const key = str(item, 'seq') || str(item, 'key') || phase;
  return (
    <View
      style={[styles.body, { height: Math.round(height * 0.82) }]}
      onLayout={({ nativeEvent }) => setBodyY(nativeEvent.layout.y)}
    >
      <View style={styles.inner}>
        <View style={styles.sides}>
          <Progress value={value} />
        </View>
        <View style={styles.deck} onLayout={({ nativeEvent }) => setDeckY(nativeEvent.layout.y)}>
          {url.length > 0 ? (
            <DeckPageCard
              key={key}
              url={url}
              title={str(item, 'title')}
              meta={(phase === 'status'
                ? [str(item, 'from'), str(item, 'place'), str(item, 'sent')]
                : [str(item, 'from'), str(obj(item?.row), 'age')]
              )
                .filter((part) => part.length > 0)
                .join(' · ')}
              above={
                <View style={styles.abovePage}>
                  <GoneNotice gone={obj(item?.gone)} dispatch={dispatch} />
                  <Why why={obj(item?.why)} oneLine />
                </View>
              }
              sheetSize={sheetSize}
              origin={{ x: 0, y: bodyY + deckY }}
              leaving={leaving}
              onOpenFull={() => dispatch(obj(item?.open) as never)}
            />
          ) : (
            <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
              {phase === 'status' ? <StatusCard key={key} value={value} step={step} dispatch={dispatch} /> : null}
              {phase === 'ask' ? (
                <DeckCard key={key} left={itemsLeft(value)}>
                  <AskCard ask={obj(value.ask) ?? {}} dispatch={dispatch} />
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
            </ScrollView>
          )}
        </View>
        {undo !== null ? (
          <View style={styles.sides}>
            <Undo undo={undo} dispatch={dispatch} />
          </View>
        ) : null}
      </View>
      {phase === 'ask' ? <Answers ask={obj(value.ask)} dispatch={dispatch} /> : null}
      <Bar value={value} step={step} dispatch={dispatch} onReply={onReply} />
    </View>
  );
}

/** The guard of all that decides about an ask: the next one puts its buttons where the last one's were, so a quick
 * second tap would answer it unread. An ask is its row and a thread's approval on it, as for the core, not its `seq`:
 * that changes with its place in the run too, when another ask is answered elsewhere. */
function useAskGuard(ask: JsonRecord | null, inSight?: boolean): AnswerGuard {
  const row = obj(ask?.row);
  // A pick of several has its answers on its Inbox row alone.
  const answers = arr(ask?.answers ?? row?.buttons)
    .map(obj)
    .filter((answer): answer is JsonRecord => answer !== null);
  return useAnswerGuard(
    askIdentity(`${str(ask, 'key')}:${str(ask?.approval, 'key')}`, realStr(row, 'title'), answers),
    [...answers, ask?.dismiss].map((answer) => realStr(answer, 'label')),
    inSight,
  );
}

/** A step of the run that went out and is not drawn yet: until the next card or, after Undo, until the next draw. */
type Step = { current: { until: 'card' | 'draw'; items: string } | null };
type DispatchWhile = (action: never, stands?: () => boolean) => void;

/** Read, Approve and Approve all name no item and go to the one the core stands at. Until the phone has drawn that one,
 * however long it takes, another would go to an item nobody has seen, so they wait for it (`afterStep`). */
function useRunSteps(value: JsonRecord | null, dispatch: DispatchWhile, list: RefObject<string>): [Step, Dispatch] {
  const step: Step = useRef(null);
  const stands = JSON.stringify([value?.phase, obj(value?.card)?.id, realStr(value?.card, 'readLabel')]);
  const did = str(obj(value?.undo), 'label');
  const drawn = useRef({ stands, did });
  useEffect(() => {
    // The same card can come next again: then the Undo line names the step. That the line went away shows nothing.
    const taken = stands !== drawn.current.stands || (did !== '' && did !== drawn.current.did);
    if (taken || step.current?.until === 'draw') step.current = null;
    drawn.current = { stands, did };
  }, [value, stands, did]);
  const send = useCallback(
    (action: never) => {
      const op = str(action, 'type') === 'inboxCatchUp' ? str(action, 'op') : '';
      const until = op === 'undo' ? 'draw' : (step.current?.until ?? 'card');
      const own = { until, items: list.current } as const;
      if (['undo', 'read', 'readAll', 'later'].includes(op)) step.current = own;
      const bound = op === 'read' || (op === 'readAll' && str(action, 'section') !== 'finished');
      dispatch(action, () => {
        // Another card, Undo or Later since the tap ended this step; Approve all is also for the items it was tapped on.
        if (!bound || (step.current === own && (op === 'read' || list.current === own.items))) return true;
        if (step.current === own) step.current = null;
        return false;
      });
    },
    [dispatch, list],
  );
  return [step, send];
}

/** `guard`, which also lets nothing out until the run's last step is drawn. */
function afterStep(step: Step, guard: AnswerGuard): AnswerGuard {
  const armed = () => step.current === null && guard.armed();
  return { ...guard, armed, press: (send) => () => (armed() ? send() : undefined) };
}

/** The guard of a status's Read, which stands 400 ms first only as Approve on an item of Review. */
function useApproveGuard(card: JsonRecord | null, step: Step, inSight?: boolean): AnswerGuard {
  const waits = useAnswerGuard(str(card, 'key'), [realStr(card, 'readLabel')], inSight);
  return afterStep(step, obj(card?.review) === null ? AT_ONCE : waits);
}

/** A card's first line, as on the desktop: its mark, how it stands, who it is from, and when. */
function CardTop({ row, from, age }: { row: JsonRecord; from: string; age: string }) {
  const styles = useStyles();
  const status = str(row, 'kind') === 'status';
  const availability = str(row, 'availability');
  // Beside a pill there is no room for who it is from on a phone: that takes the next line.
  const under = availability.length > 0;
  return (
    <>
    <View style={styles.cardTop}>
      {status ? (
        <StatusRowMark row={row} inFinished={statusRowInFinished(row)} size={14} />
      ) : (
        <Glyph
          name={isTrue(row, 'needsYou') || str(row, 'key').startsWith('needs-you:') ? 'checkbox' : 'help-circle'}
          size={14}
          color={ASK_PINK}
        />
      )}
      <View style={styles.cardFrom}>
        {under ? (
          <StatusAvailabilityPill text={availability} inline />
        ) : (
          <Text style={styles.muted} numberOfLines={1}>
            {from}
          </Text>
        )}
      </View>
      <Text style={styles.muted}>{age}</Text>
    </View>
    {under ? <Text style={styles.muted}>{from}</Text> : null}
    </>
  );
}

/** The answers of an ask, one under another right above the bar, each with what picking it means
 * (desktop inbox_catch_up/answers.rs, which numbers them for its keys). */
function Answers({ ask, dispatch }: { ask: JsonRecord | null; dispatch: Dispatch }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const guard = useAskGuard(ask);
  const answers = arr(ask?.answers)
    .map(obj)
    .filter((answer): answer is JsonRecord => answer !== null);
  if (answers.length === 0) return null;
  return (
    <ScrollView style={styles.answers} contentContainerStyle={styles.answersContent}>
      {answers.map((answer, index) => {
        const label = str(answer, 'label');
        const tooltip = str(answer, 'tooltip');
        const description = str(answer, 'description') || (tooltip !== label ? tooltip : '');
        const recommended = isTrue(answer, 'recommended');
        const busy = isTrue(answer, 'busy');
        const command = obj(answer.command);
        const opens = answersNothing(command);
        const send = () => command !== null && dispatch(command as never);
        return (
          <Pressable
            key={opens ? `opens:${index}` : `answer:${index}:${guard.key}`}
            accessibilityRole="button"
            accessibilityLabel={recommended ? `${label}, Recommended` : label}
            disabled={busy}
            onPress={opens ? send : guard.press(send)}
            style={({ pressed }) => [
              styles.answer,
              { backgroundColor: pressed ? P.neutralFillPressed : P.neutralFill, opacity: busy ? 0.5 : 1 },
            ]}
          >
            <View style={styles.answerWords}>
              <Text style={styles.answerLabel}>{label}</Text>
              {description.length > 0 ? <Text style={styles.answerHint}>{description}</Text> : null}
            </View>
            {recommended ? <Text style={styles.answerHint}>Recommended</Text> : null}
          </Pressable>
        );
      })}
    </ScrollView>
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

/** The bar at the bottom, in the same place on every card: Later, Snooze and Dismiss (an ask's),
 * then the card's next step (Reply, Seen, Go to the asks, Back to the chat).
 * Snooze shows its lengths in the bar itself. */
function Bar({
  value,
  step,
  dispatch,
  onReply,
}: {
  value: JsonRecord;
  step: Step;
  dispatch: Dispatch;
  onReply: (reply: JsonRecord) => void;
}) {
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
  const snooze = arr(item?.snooze);
  const showsLengths = snooze.length > 0 && itemKey.length > 0 && snoozing === itemKey;
  // Snooze's lengths cover the bar's answers, Dismiss and Approve, which wait again after them.
  const inSight = useChatInView() && !showsLengths;
  const guard = useAskGuard(ask, inSight);
  const approve = useApproveGuard(phase === 'status' ? item : null, step, inSight);
  if (showsLengths) {
    return (
      <View style={styles.bar}>
        <Text style={styles.muted}>Snooze for</Text>
        {snooze
          .map(obj)
          .filter((length): length is JsonRecord => length !== null)
          .map((length, index) =>
            length.separator === true ? (
              <View key="line" style={styles.barLine} />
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
  const snoozeButton =
    snooze.length > 0 && itemKey.length > 0 ? (
      <TextButton label="Snooze" onPress={() => setSnoozing(itemKey)} />
    ) : null;
  let left: ReactNode = null;
  let right: ReactNode = null;
  if (phase === 'status') {
    const card = obj(value.card) ?? {};
    left = (
      <>
        <FilledButton icon="clock" label={str(card, 'laterLabel') || 'Later'} onPress={() => run(obj(card.later))} />
        {snoozeButton}
      </>
    );
    const send = approve.press(() => run(obj(card.read)));
    const read = <FilledButton key={approve.key} next label={str(card, 'readLabel') || 'Seen'} onPress={send} />;
    // Reply beside Seen, on a Live page too: words to the agent need no trip to the page's end.
    const reply = replyButton({ reply: card.reply, replied: str(obj(card.row), 'replied') }, onReply);
    right =
      reply !== null ? (
        <>
          {reply}
          {read}
        </>
      ) : (
        read
      );
  } else if (phase === 'ask' && ask !== null) {
    const dismiss = obj(ask.dismiss);
    const isPage = obj(obj(obj(ask.open)?.page))?.url !== undefined;
    // The answers a list above the bar does not have: a pick of several.
    const answers =
      isPage || Array.isArray(ask.answers)
      ? []
      : arr(obj(ask.row)?.buttons)
          .map(obj)
          .filter((button): button is JsonRecord => button !== null);
    left = (
      <>
        <FilledButton
          icon="clock"
          label={str(obj(ask.later), 'label') || 'Later'}
          onPress={() => run(obj(obj(ask.later)?.command))}
        />
        {snoozeButton}
        {dismiss !== null ? (
          <TextButton
            key={guard.key}
            label={str(dismiss, 'label')}
            onPress={guard.press(() => run(obj(dismiss.command)))}
          />
        ) : null}
      </>
    );
    right =
      answers.length > 0 ? (
        <>
          {answers.map((button, index) => {
            const command = obj(button.command);
            const opens = answersNothing(command);
            return (
              <FilledButton
                key={opens ? `opens:${index}` : `answer:${index}:${guard.key}`}
                label={isTrue(button, 'recommended') ? `${str(button, 'label')} ★` : str(button, 'label')}
                onPress={opens ? () => run(command) : guard.press(() => run(command))}
              />
            );
          })}
        </>
      ) : null;
    const reply = replyButton(obj(ask.row), onReply);
    if (reply !== null) {
      right = (
        <>
          {right}
          {reply}
        </>
      );
    }
  } else if (phase === 'pause') {
    const pause = obj(value.pause);
    left = <TextButton label={str(obj(pause?.stop), 'label')} onPress={() => run(obj(obj(pause?.stop)?.command))} />;
    right = <FilledButton next label={str(obj(pause?.go), 'label')} onPress={() => run(obj(obj(pause?.go)?.command))} />;
  } else {
    const end = obj(value.end);
    right = <FilledButton label={str(obj(end?.back), 'label')} onPress={() => run(obj(obj(end?.back)?.command))} />;
  }
  return (
    <View style={styles.bar}>
      {left}
      {right}
    </View>
  );
}

/** Reply beside the answers, as the Inbox row's reply arrow; once replied it shows the words sent
 * and takes no second reply (desktop `reply_answer`). */
function replyButton(row: JsonRecord | null, onReply: (reply: JsonRecord) => void): ReactNode {
  const replyTarget = obj(row?.reply);
  if (replyTarget === null) return null;
  const replied = str(row, 'replied');
  const label =
    replied.length === 0 ? 'Reply' : `Replied: ${replied.length > 32 ? `${replied.slice(0, 31).trimEnd()}…` : replied}`;
  return (
    <FilledButton
      icon={replied.length === 0 ? 'arrow-back-up' : 'check'}
      label={label}
      onPress={() => {
        if (replied.length === 0) onReply(replyTarget);
      }}
    />
  );
}

/**
 * What a ping or a to-do style status that is not a page says, as its floating card says it
 * (desktop dock_row_card.rs, the phone's Inbox sheet): its whole description, who it is for,
 * the Details fold and its link.
 */
function RowContent({ row, dispatch }: { row: JsonRecord; dispatch: Dispatch }) {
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
      <StatusDetailsFold
        rowKey={str(row, 'key')}
        details={str(row, 'detailsBody')}
        realDetails={str(row, 'realDetailsBody') || undefined}
        title={title}
        dispatch={dispatch}
      />
      {obj(row.statusAction) !== null ? (
        <StatusActionButton action={obj(row.statusAction)} dispatch={dispatch} />
      ) : null}
    </>
  );
}

/** A ping in the card: what it is and who it is from, its title, what its floating card says or
 * what an approval asks, and the words that led to it. */
function AskCard({ ask, dispatch }: { ask: JsonRecord; dispatch: Dispatch }) {
  const styles = useStyles();
  const row = obj(ask.row) ?? {};
  const approval = obj(ask.approval);
  // Keeping Autopilot off a question decides about it too.
  const guard = useAskGuard(ask);
  const leaveIt: RustChat['dispatch'] = (action) => guard.press(() => dispatch(action as never))();
  const title = str(ask, 'title');
  return (
    <View style={styles.askCard}>
      <CardTop row={row} from={str(ask, 'from')} age={str(row, 'age')} />
      {approval !== null ? (
        <ApprovalSpansText display={approval.titleDisplay} fallback={title} style={styles.askTitle} />
      ) : (
        <Text style={styles.askTitle}>{title}</Text>
      )}
      <GoneNotice gone={obj(ask.gone)} dispatch={dispatch} />
      <RowContent row={row} dispatch={dispatch} />
      {approval !== null ? (
        <>
          <RelayedAsk card={approval} />
          <RelayedAskEnd card={approval} />
          {hasAutopilotLine(approval.autopilot) ? (
            <AutopilotLine key={guard.key} line={approval.autopilot} dispatch={leaveIt} buttons={[]} />
          ) : null}
        </>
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

/** The desktop's double check over its list's section this status is in, which the phone does not draw, and its guard. */
function useReadAll(value: JsonRecord | null, step: Step, inSight?: boolean): [JsonRecord | null, AnswerGuard] {
  const review = obj(obj(value?.card)?.review) !== null;
  const section = arr(obj(value?.listView)?.sections)
    .map(obj)
    .find((one) => (str(one, 'id') === 'review') === review && obj(obj(one?.readAll)?.command) !== null);
  // Approve all answers for the items of its section, as the Inbox's own does (`MarkAllReadButton`).
  const waits = useAnswerGuard(JSON.stringify(arr(section?.items).map((item) => str(item, 'id'))), [], inSight);
  return [obj(section?.readAll), review ? afterStep(step, waits) : AT_ONCE];
}

/** A status that is not a page: who sent it and when, its title and text; swipe right to read, left for later. */
function StatusCard({ value, step, dispatch }: { value: JsonRecord; step: Step; dispatch: Dispatch }) {
  const styles = useStyles();
  const card = obj(value.card) ?? {};
  const read = obj(card.read);
  const later = obj(card.later);
  const [readAll, all] = useReadAll(value, step);
  const tx = useRef(new Animated.Value(0)).current;
  const approve = useApproveGuard(card, step);
  const actions = useRef({ read, later, approve });
  actions.current = { read, later, approve };
  /** The card a finger came down on, by its guard's key. */
  const landedOn = useRef('');
  // The next item has a card of its own, and React Native ends this one's flight as it goes: that approves nothing.
  useLayoutEffect(() => () => void (landedOn.current = ''), []);
  // What its floating card says.
  const note = isTrue(card, 'note') ? obj(card.row) : null;
  const pageId = str(card, 'id') || str(card, 'pageId');
  useEffect(() => {
    tx.setValue(0);
  }, [pageId, tx]);
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponderCapture: () => {
          landedOn.current = actions.current.approve.key;
          return false;
        },
        onMoveShouldSetPanResponder: (_evt, gesture) =>
          Math.abs(gesture.dx) > 12 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.4,
        onPanResponderMove: (_evt, gesture) => tx.setValue(gesture.dx),
        onPanResponderRelease: (_evt, gesture) => {
          const { read: right, later: left } = actions.current;
          const command = gesture.dx >= SWIPE_AT ? right : gesture.dx <= -SWIPE_AT ? left : null;
          // A swipe right approves only the item it began on, and not when a tap did so while the card flies out.
          const began = landedOn.current;
          const guard = () => actions.current.approve;
          const same = () => guard().key === began && landedOn.current === began;
          const stands = () => command !== right || (same() && guard().armed());
          if (command === null || !stands()) {
            Animated.spring(tx, { toValue: 0, useNativeDriver: true, bounciness: 4 }).start();
            return;
          }
          Animated.timing(tx, { toValue: gesture.dx > 0 ? 480 : -480, duration: 160, useNativeDriver: true }).start(
            () => (stands() ? dispatch(command as never) : tx.setValue(0)),
          );
        },
        onPanResponderTerminate: () => Animated.spring(tx, { toValue: 0, useNativeDriver: true }).start(),
      }),
    [dispatch, tx],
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
          />
          <Text style={styles.askTitle}>{str(card, 'title')}</Text>
          <GoneNotice gone={obj(card.gone)} dispatch={dispatch} />
          {note !== null ? <RowContent row={note} dispatch={dispatch} /> : null}
          <Why why={obj(card.why)} />
        </DeckCard>
      </Animated.View>
      <Text style={styles.hint}>{str(card, 'hint')}</Text>
      {readAll !== null ? (
        <View style={styles.readAll}>
          <FilledButton
            key={all.key}
            icon="checks"
            label={str(readAll, 'label')}
            onPress={all.press(() => dispatch(readAll.command as never))}
          />
        </View>
      ) : null}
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
  return (
    <View style={styles.done}>
      <Done title={str(end, 'title')} chips={arr(end?.chips)} />
      {kept.length > 0 ? (
        <View style={styles.kept}>
          {kept.map((row, index) => (
            <View key={str(row, 'key') || String(index)} style={[styles.keptRow, index > 0 && styles.keptRule]}>
              <Glyph
                name={str(row, 'kind') === 'status' ? 'file' : 'help-circle'}
                size={13}
                color={str(row, 'kind') === 'status' ? P.cardMuted : ASK_PINK}
              />
              <Text style={styles.keptTitle} numberOfLines={1}>
                {str(row, 'title')}
              </Text>
              <Text style={styles.muted}>{str(row, 'age')}</Text>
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

function Undo({ undo, dispatch }: { undo: JsonRecord; dispatch: Dispatch }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const command = obj(undo.command);
  return (
    <View style={styles.undo}>
      <Glyph name="check" size={13} color={P.cardMuted} />
      <Text style={styles.undoText} numberOfLines={1}>
        {str(undo, 'label')}
      </Text>
      <TextButton label="Undo" onPress={() => command !== null && dispatch(command as never)} />
    </View>
  );
}

function FilledButton({
  label,
  onPress,
  icon,
  next = false,
}: {
  label: string;
  onPress: () => void;
  icon?: GlyphName;
  /** The card's next step, which stands out from the rest. */
  next?: boolean;
}) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: next ? P.ink(pressed ? 0.26 : 0.19) : pressed ? P.neutralFillPressed : P.neutralFill },
      ]}
    >
      {icon !== undefined ? <Glyph name={icon} size={13} color={P.cardMuted} /> : null}
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

function TextButton({ label, onPress }: { label: string; onPress: () => void }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="button" hitSlop={8} onPress={onPress}>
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
  askCard: { gap: 10 },
  answers: { flexGrow: 0, flexShrink: 0, maxHeight: 280 },
  answersContent: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 12, gap: 8 },
  answer: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  answerWords: { flex: 1, minWidth: 0 },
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
  readAll: { flexDirection: 'row', justifyContent: 'center', marginTop: 12 },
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
  undo: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
  undoText: { flex: 1, minWidth: 0, fontSize: PROSE_SIZE, color: P.muted },
}));
