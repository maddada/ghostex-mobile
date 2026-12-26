/**
 * What stands under an item of Catch up, always in the same place: the last answer with its Undo, the item's answers
 * one under another (side by side in a low window), and the bar with Later, Snooze, Reply and the item's own next step. Reply turns the bar into a
 * box.
 */

import { useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';

import { Glyph } from '../../chat/native/cards/icons';
import { answerLines, answersPerLine, ReadOn, useLowWindow } from '../../chat/native/cards/ReadOn';
import { MenuSheet } from '../../chat/native/composer/MenuSheet';
import { InboxCopy } from '../../copy';
import type { InboxAnswer, InboxItem } from '../../inbox/list';
import type { InboxMark, InboxRun, InboxRunStep } from '../../inbox/run';
import { changeInboxRun, restoreInInboxRun, undoInInboxRun, whyNotRestored } from '../../inbox/runStore';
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
};

export default function RunFoot({
  run,
  step,
  masked,
  reply,
  onReply,
  onAnswer,
  onLater,
  onNext,
  onOpenChat,
}: {
  run: InboxRun;
  step: InboxRunStep;
  masked: (text: string) => string;
  /** The reply being written; null while the bar has its buttons. */
  reply: string | null;
  onReply: (text: string | null) => void;
  onAnswer: (answer: RunAnswer) => void;
  onLater: () => void;
  /** On from an item answered somewhere else. */
  onNext: () => void;
  onOpenChat: (item: InboxItem) => void;
}) {
  const appearance = useAppearance();
  const { height } = useWindowDimensions();
  const low = useLowWindow();
  const { foreground, muted, border } = appearance;
  /** The answers ticked where several go together. */
  const [ticks, setTicks] = useState<ReadonlySet<number>>(new Set());
  const [snoozing, setSnoozing] = useState(false);
  const [first] = step.entries;
  if (first === undefined) return null;
  const only = step.entries.length === 1 ? first.item : null;
  const undo = <RunUndo run={run} masked={masked} />;

  // A done item, opened again to look at (CDXC:Inbox 2026-12-26 on `look`, inbox/run.ts).
  if (run.looking()) {
    const why = whyNotRestored(run, first);
    const answered = first.mark === 'answered';
    return (
      <View style={styles.bar}>
        <Text style={[styles.gone, { color: muted }]}>{why ?? (answered ? InboxCopy.answeredPage : InboxCopy.done)}</Text>
        <RunButton
          label={InboxCopy.back}
          grow={false}
          appearance={appearance}
          onPress={() => changeInboxRun((one) => one.lookBack())}
        />
        {why === null ? (
          <RunButton
            label={answered ? InboxCopy.takeBack : InboxCopy.restore}
            primary
            grow={false}
            appearance={appearance}
            testID="inbox-run-restore"
            onPress={() => restoreInInboxRun(first.key)}
          />
        ) : null}
      </View>
    );
  }
  if (run.answeredElsewhere()) {
    return (
      <>
        {undo}
        <View style={styles.bar}>
          <Text style={[styles.gone, { color: muted }]}>{InboxCopy.elsewhere}</Text>
          <RunButton label={InboxCopy.next} primary grow={false} appearance={appearance} onPress={onNext} />
        </View>
      </>
    );
  }
  if (only?.busy === true) {
    return (
      <View style={styles.bar}>
        <Text style={[styles.gone, { color: muted }]}>{InboxCopy.sending}</Text>
      </View>
    );
  }

  const send = (extra: Record<string, unknown>): void =>
    onAnswer({
      mark: 'answered',
      label: 'picks' in extra ? InboxCopy.answered : InboxCopy.replied,
      command: (item) => (item.reply === null ? null : { ...item.reply.command, ...extra }),
    });
  const several = only !== null && only.choices.length > 0 && only.reply !== null;
  const choices: InboxAnswer[] =
    only === null ? [] : several ? only.choices.map((choice) => ({ ...choice, command: null })) : (only.answers ?? []);
  const inChat = only !== null && only.kind !== 'savedAnswer' && !only.finished && only.page === null && choices.length === 0;
  const pick = (answer: InboxAnswer, place: number): void => {
    if (!several) {
      const { label, command, opensChat } = answer;
      // A suggestion's Dismiss stands among its answers but sends its agent nothing: it is put away as the menu's
      // Dismiss does, so it keeps Undo and Restore (desktop native_inbox/run/mod.rs `pick_run_answer`).
      const dismisses =
        only?.kind === 'suggestion' && (command as { type?: unknown } | null)?.type === 'markAllInboxRead';
      onAnswer(
        dismisses
          ? { mark: 'notNeeded', label: InboxCopy.dismissed, command: () => command }
          : { mark: 'answered', label, command: () => command, opensChat },
      );
      return;
    }
    setTicks((ticked) => {
      const next = new Set(ticked);
      if (!next.delete(place)) next.add(place);
      return next;
    });
  };
  const perLine = low
    ? answersPerLine(choices.map(({ label, description }) => ({ label, more: description ?? '' })))
    : 1;
  const beside = perLine > 1;
  const answerRow = (key: string, label: string, more: string, press: () => void, ticked?: boolean, best?: boolean) => (
    <Pressable
      key={key}
      accessibilityRole={ticked === undefined ? 'button' : 'checkbox'}
      accessibilityLabel={best === true ? `${label}, ${InboxCopy.recommended}` : label}
      accessibilityState={ticked === undefined ? undefined : { checked: ticked }}
      onPress={press}
      style={({ pressed }) => [
        styles.answer,
        beside && styles.beside,
        { backgroundColor: pressed ? appearance.neutralFillPressed : appearance.neutralFill },
      ]}
    >
      {ticked === undefined ? null : (
        <Glyph name={ticked ? 'circle-check-filled' : 'circle'} size={19} color={ticked ? foreground : muted} />
      )}
      <View style={styles.answerWords}>
        <Text style={[styles.answerLabel, { color: foreground }]}>{label}</Text>
        {more.length > 0 && more !== label ? <Text style={[styles.hint, { color: muted }]}>{more}</Text> : null}
        {best === true && beside ? (
          <Text style={[styles.hint, { color: muted }]}>{InboxCopy.recommended}</Text>
        ) : null}
      </View>
      {best === true && !beside ? <Text style={[styles.hint, { color: muted }]}>{InboxCopy.recommended}</Text> : null}
    </Pressable>
  );
  const answers = inChat
    ? [answerRow('chat', InboxCopy.openChat, InboxCopy.answerInChat, () => onOpenChat(only))]
    : choices.map((answer, place) =>
        answerRow(
          String(place),
          masked(answer.label),
          masked(answer.description ?? ''),
          () => pick(answer, place),
          several ? ticks.has(place) : undefined,
          answer.recommended === true && choices.length > 1,
        ),
      );

  const { review } = first.item;
  const approve = only !== null && review !== null && review.approve !== null;
  const finished = step.entries.every(({ item }) => item.finished && item.read !== null);
  const next: RunAnswer | null = approve
    ? { mark: 'approved', label: InboxCopy.approved, command: (item) => item.review?.approve }
    : finished
      ? { mark: 'read', label: InboxCopy.read, command: (item) => item.read }
      : null;
  const nextLabel = approve ? InboxCopy.approve : InboxCopy.read;
  const words = reply?.trim() ?? '';
  /** Four buttons have no room for a picture beside a word. */
  const crowded = only !== null && only.snooze.length > 0 && only.reply !== null && next !== null;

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
      {answers.length > 0 && reply === null ? (
        <ReadOn
          style={{ flexGrow: 0, flexShrink: 0, maxHeight: Math.round(height * (low ? 0.3 : 0.42)) }}
          contentContainerStyle={styles.answers}
          edge={12}
          column={RUN_COLUMN - 32}
        >
          {answerLines(answers, perLine)}
          {several ? (
            <RunButton
              label={InboxCopy.send}
              primary
              grow={false}
              disabled={ticks.size === 0}
              appearance={appearance}
              onPress={() => send({ picks: [...ticks].sort((a, b) => a - b).map((at) => only.choices[at]?.label) })}
            />
          ) : null}
        </ReadOn>
      ) : null}
      {undo}
      {reply !== null ? (
        <View style={styles.replyBar}>
          <TextInput
            autoFocus
            multiline
            value={reply}
            onChangeText={onReply}
            accessibilityLabel={InboxCopy.replyTo(only?.reply?.name ?? '')}
            placeholder={InboxCopy.replyTo(masked(only?.reply?.name ?? ''))}
            placeholderTextColor={muted}
            style={[styles.input, { color: foreground, backgroundColor: appearance.input, borderColor: border }]}
          />
          <View style={styles.replyButtons}>
            <RunButton label={InboxCopy.cancel} appearance={appearance} onPress={() => onReply(null)} />
            <RunButton
              label={InboxCopy.send}
              primary
              disabled={words.length === 0}
              appearance={appearance}
              onPress={() => {
                // Or it stays up over the next item.
                Keyboard.dismiss();
                send({ text: words });
              }}
            />
          </View>
        </View>
      ) : (
        <View style={styles.bar}>
          <RunButton
            label={InboxCopy.later}
            glyph={crowded ? undefined : 'clock'}
            appearance={appearance}
            testID="inbox-run-later"
            onPress={onLater}
          />
          {only !== null && only.snooze.length > 0 ? (
            <RunButton label={InboxCopy.snooze} appearance={appearance} onPress={() => setSnoozing(true)} />
          ) : null}
          {only !== null && only.reply !== null ? (
            <RunButton label={InboxCopy.reply} appearance={appearance} onPress={() => onReply(only.unsent ?? '')} />
          ) : null}
          {next !== null ? (
            <RunButton
              label={nextLabel}
              primary
              appearance={appearance}
              testID="inbox-run-next"
              onPress={() => onAnswer(next)}
            />
          ) : null}
        </View>
      )}
      <MenuSheet
        title={InboxCopy.snooze}
        rows={snoozing && only !== null ? only.snooze : null}
        onClose={() => setSnoozing(false)}
        onCommand={(command) => {
          setSnoozing(false);
          onAnswer({ mark: 'snoozed', label: InboxCopy.snoozedMark, command: () => command });
        }}
      />
    </>
  );
}

/** The last thing done, with Undo while it can be taken back. */
export function RunUndo({ run, masked }: { run: InboxRun; masked: (text: string) => string }) {
  const appearance = useAppearance();
  const last = run.lastDone;
  if (last === null) return null;
  return (
    <View style={styles.undo}>
      <Glyph name="check" size={15} color={appearance.muted} />
      <Text numberOfLines={1} style={[styles.undoWords, { color: appearance.muted }]}>
        {masked(last.words)}
      </Text>
      {last.over ? null : (
        <Pressable
          accessibilityRole="button"
          testID="inbox-run-undo"
          hitSlop={6}
          onPress={undoInInboxRun}
          style={({ pressed }) => [styles.undoButton, pressed && { backgroundColor: appearance.neutralFill }]}
        >
          <Text style={[styles.undoLabel, { color: appearance.foreground }]}>{InboxCopy.undo}</Text>
        </Pressable>
      )}
    </View>
  );
}

const column = { width: '100%', maxWidth: RUN_COLUMN, alignSelf: 'center' } as const;

const styles = StyleSheet.create({
  refused: { ...column, fontSize: 13, lineHeight: 18, paddingHorizontal: 20, paddingBottom: 8 },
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
  answerWords: { flex: 1, minWidth: 0 },
  answerLabel: { fontSize: 15, lineHeight: 20, fontWeight: '500' },
  hint: { fontSize: 12.5, lineHeight: 17 },
  undo: { ...column, flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 46, paddingLeft: 20, paddingRight: 10 },
  undoWords: { flex: 1, minWidth: 0, fontSize: 13 },
  undoButton: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 12, borderRadius: GhostexRadii.card },
  undoLabel: { fontSize: 14, fontWeight: '600' },
  bar: { ...column, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 10 },
  gone: { flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20 },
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
