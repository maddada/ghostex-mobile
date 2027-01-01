/**
 * What an item of Catch up can be done with: the four seats of the bar (`CatchUpSeats`) under every card, with the item's one
 * answer, or its page's Send, as the wide button in the same row; more answers than one stand in the card (`RunItem.tsx`),
 * and over the bar where the card is a Live page. Reply turns the bar into a box. Undo is in the line over the card
 * (CDXC:Inbox 2026-12-31 on `CatchUpLine.tsx`).
 */

import { useEffect, useState } from 'react';
import { Keyboard, Linking, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';

import { RECOMMENDED_STAR_ROOM, RecommendedStar, spokenAnswer } from '../../chat/native/cards/askCard';
import { CatchUpSeats, type CatchUpSeat, type SeatColors } from '../../chat/native/cards/CatchUpSeats';
import { useAnswerGuard } from '../../chat/native/cards/AnswerGuard';
import { ToolsTo, type LineUndo, type ToolsSlot } from '../../chat/native/cards/CatchUpLine';
import { Glyph, type GlyphName } from '../../chat/native/cards/icons';
import type { PageBar } from '../../chat/native/cards/pageBar';
import { answerLines, answersPerLine, ReadOn, shortAnswersPerLine, useLowWindow } from '../../chat/native/cards/ReadOn';
import { inCardOrder, queueAnswersPerLine } from '../../chat/native/cards/queueAnswers';
import { MenuSheet } from '../../chat/native/composer/MenuSheet';
import { InboxCopy } from '../../copy';
import { coreText } from '../../i18n/coreText';
import { suggestionPill } from '../../inbox/addToChat';
import { suggestionDismiss, type InboxAnswer, type InboxItem } from '../../inbox/list';
import type { InboxMark, InboxRun, InboxRunStep } from '../../inbox/run';
import { changeInboxRun, restoreInInboxRun, inboxRunUndoTime, undoInInboxRun, whyNotRestored } from '../../inbox/runStore';
import { GhostexRadii, GhostexStrokeWidth, SidebarPalette } from '../../theme/palette';
import { readableSecondaryText } from '../../theme/sidebarAppearance';
import { useAppearance } from '../../theme/useAppearance';
import { RunButton } from './parts';
import { RUN_COLUMN } from './RunItem';

export type RunAnswer = {
  mark: InboxMark;
  label: string;
  command: (item: InboxItem) => unknown;
  /** It goes on in its chat, which opens now. */
  opensChat?: boolean;
  /** It stands beside the seat people tap through, so it waits as an approval does. */
  waits?: boolean;
};

export default function RunFoot({
  run,
  step,
  masked,
  reply,
  comments,
  onReply,
  onComment,
  onAnswer,
  onLater,
  onNext,
  onOpenChat,
  onAddToChat,
  inCard,
  page,
  onPage,
  pageSent,
}: {
  run: InboxRun;
  step: InboxRunStep;
  masked: (text: string) => string;
  /** The reply being written; null while the bar has its buttons. */
  reply: string | null;
  /** What is written is a suggestion's comment, which queues it (Comment + queue), not a reply. */
  comments: boolean;
  onReply: (text: string | null) => void;
  /** Opens the box for that comment. */
  onComment: () => void;
  onAnswer: (answer: RunAnswer) => void;
  onLater: () => void;
  /** On from an item answered somewhere else. Later is the way on from one that still waits. */
  onNext: () => void;
  onOpenChat: (item: InboxItem) => void;
  /** A suggestion's Add to Chat: its pill goes into the box of its chat, which opens. */
  onAddToChat: (item: InboxItem, pill: string) => void;
  /** The card its answers stand in; null where that is a Live page. */
  inCard: ToolsSlot | null;
  /** What is in that page's bar, and a press of its Send. */
  page: PageBar | null;
  onPage: () => void;
  /** Its Send was pressed: Merge does not come up in its place. */
  pageSent: boolean;
}) {
  const appearance = useAppearance();
  const { height, width, fontScale } = useWindowDimensions();
  const low = useLowWindow();
  const { foreground, muted, border } = appearance;
  /** The answers ticked where several go together. */
  const [ticks, setTicks] = useState<ReadonlySet<number>>(new Set());
  const [snoozing, setSnoozing] = useState(false);
  const [first] = step.entries;
  // What was ticked with an answer that was taken back, or did not go through, is ticked again.
  const back = JSON.stringify(first?.item.unsentPicks ?? []);
  useEffect(() => {
    const labels = JSON.parse(back) as string[];
    const places = (first?.item.choices ?? []).flatMap(({ label }, place) => (labels.includes(label) ? [place] : []));
    if (places.length > 0) setTicks(new Set(places));
    // The choices are the item's own, which this foot is keyed by.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [back]);
  // The page's Send and the item's answer stand in one place: each waits on its own.
  const pageSend = page !== null && !page.seen ? page.send : null;
  const mainGuard = useAnswerGuard(JSON.stringify([step.entries.map(({ key }) => key), pageSend !== null]), [
    pageSend?.label ?? '',
    String(first?.item.review?.approve != null),
    ...(first?.item.choices ?? []).map(({ label }) => label),
  ]);
  if (first === undefined) return null;
  const only = step.entries.length === 1 ? first.item : null;

  // A done item, opened again to look at (CDXC:Inbox 2026-12-26 on `look`, inbox/run.ts).
  if (run.looking()) {
    const why = whyNotRestored(run, first);
    const answered = first.mark === 'answered';
    const back = { label: InboxCopy.back, onPress: () => changeInboxRun((one) => one.lookBack()) };
    return (
      <>
        <Text style={[styles.gone, { color: muted }]}>
          {why ?? (answered ? InboxCopy.answeredPage : InboxCopy.done)}
        </Text>
        <RunSeats
          seats={
            why === null
              ? {
                  later: back,
                  next: {
                    label: answered ? InboxCopy.takeBackShort : InboxCopy.restore,
                    says: answered ? InboxCopy.takeBack : InboxCopy.restore,
                    main: true,
                    testID: 'inbox-run-restore',
                    onPress: () => restoreInInboxRun(first.key),
                  },
                }
              : { next: { ...back, main: true } }
          }
        />
      </>
    );
  }
  if (run.answeredElsewhere()) {
    return (
      <>
        <Text style={[styles.gone, { color: muted }]}>{InboxCopy.elsewhere}</Text>
        <RunSeats seats={{ next: { label: InboxCopy.next, arrow: true, onPress: onNext } }} />
      </>
    );
  }
  // Its computer still sends an answer: only Skip goes on from here.
  if (only?.busy === true) {
    return (
      <RunSeats
        seats={{
          later: { label: InboxCopy.skipShort, testID: 'inbox-run-later', onPress: onLater },
          next: { label: InboxCopy.sending },
        }}
      />
    );
  }

  const words = reply?.trim() ?? '';
  // What is ticked, what is written, or both: words beside ticks are the note that goes with them.
  const send = (): void => {
    if (comments) {
      onAnswer({
        mark: 'answered',
        label: InboxCopy.queuedIn(masked(only?.chat ?? '')),
        command: (item) => (item.comment === null ? null : { ...item.comment.command, text: words }),
      });
      return;
    }
    const picks = [...ticks].sort((a, b) => a - b).flatMap((at) => only?.choices[at]?.label ?? []);
    const extra = {
      ...(words.length > 0 ? { text: words } : {}),
      ...(picks.length > 0 ? { picks } : {}),
      // An older Ghostex on its computer keeps only the ticks, so both go as words.
      ...(picks.length > 0 && words.length > 0 && only?.takesNote !== true ? { asWords: true } : {}),
    };
    onAnswer({
      mark: 'answered',
      label: picks.length > 0 ? InboxCopy.answered : InboxCopy.replied,
      command: (item) => (item.reply === null ? null : { ...item.reply.command, ...extra }),
    });
  };
  const several = only !== null && only.choices.length > 0 && only.reply !== null;
  const pill = only !== null && only.kind === 'suggestion' ? suggestionPill(only.id, only.title) : null;
  // A suggestion's Dismiss stands among its answers but sends its agent nothing: it has the bar's fourth seat, and is
  // put away as the menu's Dismiss is, so it keeps Undo and Restore (desktop native_inbox/run/bar.rs `run_dismiss`).
  const own = only?.answers ?? [];
  const drops = only === null ? undefined : suggestionDismiss(only);
  const choices: InboxAnswer[] =
    only === null
      ? []
      : several
        ? only.choices.map((choice) => ({ ...choice, command: null }))
        : own.filter((answer) => answer !== drops);
  const inChat =
    only !== null && only.kind !== 'savedAnswer' && !only.finished && only.page === null && choices.length === 0;
  const pick = (answer: InboxAnswer, place: number): void => {
    if (!several) {
      const { label, command, opensChat, queues } = answer;
      const said = queues === true ? InboxCopy.queuedIn(masked(only?.chat ?? '')) : label;
      onAnswer({ mark: 'answered', label: said, command: () => command, opensChat });
      return;
    }
    setTicks((ticked) => {
      const next = new Set(ticked);
      if (!next.delete(place)) next.add(place);
      return next;
    });
  };
  const short = choices.map(({ label, description }) => ({ label, more: description ?? '' }));
  const comment = !inChat && only !== null && only.comment !== null;
  // Queue it and Comment + queue with nothing else.
  const queue = comment && choices.length === 1 && choices[0]?.queues === true ? choices[0] : null;
  const perLine =
    queue !== null
      ? queueAnswersPerLine([InboxCopy.replyAndHandle, coreText(queue.label)], Math.min(width, RUN_COLUMN), fontScale)
      : low
        ? answersPerLine(short)
        : shortAnswersPerLine(short, fontScale);
  const beside = perLine > 1;
  const answerRow = (
    key: string,
    label: string,
    more: string,
    press: () => void,
    ticked?: boolean,
    best?: boolean,
    // Queue it and Comment + queue have their icon beside their words, in the middle (desktop native_inbox/run/item.rs `run_queue_line`).
    icon?: GlyphName,
  ) => (
    <Pressable
      key={key}
      accessibilityRole={ticked === undefined ? 'button' : 'checkbox'}
      accessibilityLabel={spokenAnswer(label, best === true)}
      accessibilityState={ticked === undefined ? undefined : { checked: ticked }}
      onPress={press}
      style={({ pressed }) => [
        styles.answer,
        beside && styles.beside,
        icon !== undefined && styles.queueAnswer,
        { backgroundColor: pressed ? appearance.neutralFillPressed : appearance.neutralFill },
      ]}
    >
      {ticked === undefined ? null : (
        <Glyph name={ticked ? 'circle-check-filled' : 'circle'} size={19} color={ticked ? foreground : muted} />
      )}
      {icon !== undefined ? (
        <>
          <Glyph name={icon} size={20} color={foreground} />
          <Text style={[styles.answerLabel, styles.queueLabel, { color: foreground }]}>{label}</Text>
        </>
      ) : (
        <View style={[styles.answerWords, best === true && styles.starred]}>
          <Text style={[styles.answerLabel, { color: foreground }]}>{label}</Text>
          {more.length > 0 && more !== label ? <Text style={[styles.hint, { color: muted }]}>{more}</Text> : null}
        </View>
      )}
      {best === true ? <RecommendedStar corner color={foreground} /> : null}
    </Pressable>
  );
  const answers = inChat
    ? [answerRow('chat', InboxCopy.openChat, InboxCopy.answerInChat, () => onOpenChat(only))]
    : inCardOrder<InboxAnswer | 'comment'>(
        choices,
        comment ? 'comment' : null,
        (answer) => answer !== 'comment' && answer.queues === true,
      ).map((answer) => {
        if (answer === 'comment') {
          return answerRow('comment', InboxCopy.replyAndHandle, '', onComment, undefined, false, 'message-plus');
        }
        const place = choices.indexOf(answer);
        return answerRow(
          String(place),
          answer.queues === true ? coreText(answer.label) : masked(answer.label),
          masked(answer.description ?? ''),
          () => pick(answer, place),
          several ? ticks.has(place) : undefined,
          answer.recommended === true && choices.length > 1,
          answer.queues === true ? 'playlist-add' : undefined,
        );
      });

  // Its own button, with the answers: the last seat goes on and leaves it waiting.
  const reviewed: RunAnswer | null =
    only === null || only.review === null
      ? null
      : only.review.approve !== null
        ? { mark: 'approved', label: InboxCopy.approved, command: (item) => item.review?.approve }
        : { mark: 'read', label: InboxCopy.read, command: (item) => item.read };
  if (reviewed !== null) {
    const label = reviewed.mark === 'approved' ? InboxCopy.merge : InboxCopy.read;
    answers.push(answerRow('approve', label, '', () => onAnswer(reviewed)));
  }
  // Seen, on what is only there to be seen: a finished item, or a page that asks nothing.
  const seen: RunAnswer | null =
    reviewed !== null
      ? null
      : step.entries.every(({ item }) => item.finished && item.read !== null)
        ? { mark: 'read', label: InboxCopy.read, command: (item) => item.read }
        : only?.dismiss?.label === InboxCopy.read
          ? { mark: 'notNeeded', label: InboxCopy.read, command: (item) => item.dismiss?.command }
          : null;
  const dismiss = drops?.command ?? (seen === null ? only?.dismiss?.command : undefined);
  const link = only?.link ?? null;
  // One answer is the bar's wide button; the Send of several has that place once something is ticked.
  // What picking it means has no room in the bar, and is never left out.
  const lone = choices[0];
  const plain = reviewed !== null || (!inChat && (lone?.description ?? '').replace(lone?.label ?? '', '').length === 0);
  const single = !several && !comment && answers.length === 1 && plain;
  const listed = answers.length > 0 && !single && reply === null;
  const main: CatchUpSeat | null =
    pageSend !== null
      ? {
          label: coreText(pageSend.label),
          onPress: pageSend.disabled ? undefined : onPage,
          testID: 'inbox-run-page-send',
        }
      : several
        ? ticks.size > 0
          ? { label: InboxCopy.send, onPress: send, testID: 'inbox-run-answer' }
          : null
        : !single || pageSent
          ? null
          : reviewed !== null
              ? {
                  label: reviewed.mark === 'approved' ? InboxCopy.merge : InboxCopy.read,
                  onPress: () => onAnswer({ ...reviewed, waits: true }),
                  testID: 'inbox-run-answer',
                }
              : lone !== undefined
                ? { label: masked(lone.label), onPress: () => pick(lone, 0), testID: 'inbox-run-answer' }
                : null;

  return (
    <>
      {only !== null && only.refused.length > 0 ? (
        <Text
          accessibilityRole="alert"
          style={[
            styles.refused,
            { color: readableSecondaryText(SidebarPalette.MENU_DANGER, foreground, [appearance.background]) },
          ]}
        >
          {masked(only.refused)}
        </Text>
      ) : null}
      {!listed ? null : inCard !== null ? (
        <ToolsTo slot={inCard} tools={<View style={styles.inCard}>{answerLines(answers, perLine)}</View>} />
      ) : (
        <ReadOn
          style={{ flexGrow: 0, flexShrink: 0, maxHeight: Math.round(height * (low ? 0.3 : 0.42)) }}
          contentContainerStyle={styles.answers}
          edge={12}
          column={RUN_COLUMN - 32}
        >
          {answerLines(answers, perLine)}
        </ReadOn>
      )}
      {reply !== null ? (
        <View style={styles.replyBar}>
          <TextInput
            autoFocus
            multiline
            value={reply}
            onChangeText={onReply}
            accessibilityLabel={comments ? InboxCopy.commentHint : InboxCopy.replyTo(only?.reply?.name ?? '')}
            placeholder={comments ? InboxCopy.commentHint : InboxCopy.replyTo(masked(only?.reply?.name ?? ''))}
            placeholderTextColor={muted}
            style={[styles.input, { color: foreground, backgroundColor: appearance.input, borderColor: border }]}
          />
          <View style={styles.replyButtons}>
            <RunButton label={InboxCopy.cancel} appearance={appearance} onPress={() => onReply(null)} />
            <RunButton
              label={comments ? InboxCopy.replyAndHandle : InboxCopy.send}
              primary
              disabled={!comments && words.length === 0 && ticks.size === 0}
              appearance={appearance}
              onPress={() => {
                // Or it stays up over the next item.
                Keyboard.dismiss();
                send();
              }}
            />
          </View>
        </View>
      ) : (
        <RunSeats
          main={main?.onPress === undefined ? main : { ...main, onPress: mainGuard.press(main.onPress) }}
          seats={{
            later:
              seen === null || (only !== null && only.snooze.length > 0)
                ? undefined
                : { label: InboxCopy.skipShort, testID: 'inbox-run-later', onPress: onLater },
            snooze:
              only !== null && only.snooze.length > 0
                ? { label: InboxCopy.snooze, onPress: () => setSnoozing(true) }
                : undefined,
            reply:
              only !== null && only.reply !== null && pill !== null
                ? { label: InboxCopy.addToChat, onPress: () => onAddToChat(only, pill) }
                : only !== null && only.reply !== null
                  ? { label: InboxCopy.reply, onPress: () => onReply(only.unsentComment === true ? '' : (only.unsent ?? '')) }
                  : undefined,
            fourth:
              link !== null
                ? {
                    label: InboxCopy.openLink,
                    says: masked(link.label),
                    onPress: () => void Linking.openURL(link.url).catch(() => undefined),
                  }
                : dismiss === undefined
                  ? undefined
                  : {
                      label: InboxCopy.dismiss,
                      onPress: () =>
                        onAnswer({ mark: 'notNeeded', label: InboxCopy.dismissed, command: () => dismiss }),
                    },
            next:
              seen === null
                ? { label: InboxCopy.skipShort, arrow: true, testID: 'inbox-run-next', onPress: onLater }
                : { label: InboxCopy.read, main: true, testID: 'inbox-run-next', onPress: () => onAnswer(seen) },
          }}
        />
      )}
      <MenuSheet
        title={InboxCopy.snooze}
        rows={snoozing && only !== null ? snoozeRows(only.snooze, seen !== null) : null}
        onClose={() => setSnoozing(false)}
        onCommand={(command) => {
          setSnoozing(false);
          if (command.type === SKIP_FOR_NOW) {
            onLater();
            return;
          }
          onAnswer({ mark: 'snoozed', label: InboxCopy.snoozedMark, command: () => command });
        }}
      />
    </>
  );
}


const SKIP_FOR_NOW = 'inboxSkipForNow';

/** Snooze's lengths; on what is only there to be seen also Skip for now, which leaves it in the Inbox. */
const snoozeRows = (lengths: Record<string, unknown>[], skips: boolean): Record<string, unknown>[] =>
  skips
    ? [...lengths, { separator: true }, { label: InboxCopy.skipForNow, command: { type: SKIP_FOR_NOW } }]
    : lengths;

type Seats = Partial<Record<'later' | 'snooze' | 'reply' | 'fourth', CatchUpSeat>> & { next: CatchUpSeat };

/** The four seats of `CatchUpSeats`: what an item does not have is an empty place. `later` stands in Snooze's. */
export function RunSeats({ seats, main = null }: { seats: Seats; main?: CatchUpSeat | null }) {
  const appearance = useAppearance();
  return (
    <CatchUpSeats
      maxWidth={RUN_COLUMN}
      main={main}
      seats={[
        seats.later ?? seats.snooze ?? null,
        seats.reply ?? null,
        seats.fourth ?? null,
        seats.next,
      ]}
      colors={seatColors(appearance)}
    />
  );
}

export const seatColors = (appearance: ReturnType<typeof useAppearance>): SeatColors => ({
  foreground: appearance.foreground,
  bar: appearance.card,
  fill: appearance.neutralFill,
  fillPressed: appearance.neutralFillPressed,
  mainFill: appearance.primaryFill,
  mainFillPressed: appearance.primaryFillPressed,
});

/** The last thing done, for the line over the card, where it can be taken back. */
export function runUndo(run: InboxRun, masked: (text: string) => string): LineUndo | null {
  const last = run.lastDone;
  if (last === null) return null;
  return {
    words: masked(last.words),
    onUndo: last.over ? null : undoInInboxRun,
    time: inboxRunUndoTime(run),
    testID: 'inbox-run-undo',
  };
}

const column = { width: '100%', maxWidth: RUN_COLUMN, alignSelf: 'center' } as const;

const styles = StyleSheet.create({
  refused: { ...column, fontSize: 13, lineHeight: 18, paddingHorizontal: 20, paddingBottom: 8 },
  inCard: { gap: 8 },
  answers: { ...column, gap: 8, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 12 },
  beside: { flex: 1 },
  answer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    minHeight: 50,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: GhostexRadii.card,
  },
  queueAnswer: { justifyContent: 'center', gap: 6, paddingHorizontal: 8 },
  queueLabel: { flexShrink: 1 },
  answerWords: { flex: 1, minWidth: 0 },
  starred: { paddingRight: RECOMMENDED_STAR_ROOM },
  answerLabel: { fontSize: 15, lineHeight: 20, fontWeight: '500' },
  hint: { fontSize: 12.5, lineHeight: 17 },
  gone: { ...column, fontSize: 14, lineHeight: 20, textAlign: 'center', paddingHorizontal: 20, paddingTop: 6 },
  replyBar: { ...column, gap: 8, paddingHorizontal: 16, paddingVertical: 10 },
  replyButtons: { flexDirection: 'row', gap: 8 },
  input: {
    minHeight: 48,
    maxHeight: 150,
    paddingHorizontal: 13,
    paddingVertical: 12,
    borderRadius: GhostexRadii.card,
    borderWidth: GhostexStrokeWidth,
    fontSize: 15,
    lineHeight: 20,
    textAlignVertical: 'top',
  },
});
