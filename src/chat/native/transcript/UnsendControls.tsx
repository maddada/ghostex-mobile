/**
 * Unsend beside a message that still waits to leave (desktop native_chat/unsend.rs): the three dots hold Turn off
 * Unsend, the arrow brings it back to the chat box, and the countdown, next to the message, sends it now. The waiting
 * itself is the core's (packages/gx-chat-core/src/composer/unsend.rs).
 *
 * CDXC:SessionChat 2026-12-23 DECISION: User, on Unsend: "with button like 3 dots next to it to "disable undo"". So
 * these three stay visible beside a waiting message, like the two icons of a queued one (CDXC:SessionChat 2026-10-22 in
 * MessageActions.tsx).
 *
 * CDXC:SessionChat 2026-12-24 DECISION: User: "clicking on the timer itself, like hovering on it, should show an up
 * arrow, and if you click on it, it just sends". The phone has no hover, so the countdown is a filled button that
 * always shows Send's arrow beside the seconds, set apart from Unsend so a tap meant for one never lands on the other.
 *
 * CDXC:SessionChat 2026-12-24 DECISION: User, "i dont like the order of the buttons", picked dots, Unsend, countdown on
 * the Live page, the countdown beside the message.
 *
 * CDXC:SessionChat 2026-12-31 DECISION: User: "I want a button I can click to queue it instead of sending it now".
 * Only while the agent works (`canQueue`).
 *
 * CDXC:SessionChat 2027-01-02 DECISION: User: "move the queue button to be inside the 3 dots instead of outside of it so
 * less icons shown (queue button top of the menu with separator below it / also i want queue & pause there under queue",
 * and the countdown stands still while "i'm in the 3 dots menu", here any menu of the message. Supersedes the clock icon
 * between Unsend and the countdown (Q4063).
 */

import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { t } from '../../../i18n';
import { setUnsendOn } from '../../../settingsSync/unsend';
import { GhostexUiScale } from '../../../theme/palette';
import { useTranscriptEnv, useTranscriptFlags, type TranscriptEnv, type UnsendingMessage } from './context';
import { Glyph } from './icons';
import { openMessageActionsMenu, useTranscriptMenuStore, type MessageMenuAction } from './transcriptMenuStore';

const RING = 20;
const STROKE = 1.5;
const RADIUS = (RING - STROKE) / 2;
const AROUND = 2 * Math.PI * RADIUS;
const FRAME_MS = 50;
/** The core lets a held message go after three seconds without this. */
const HOLD_AGAIN_MS = 1000;

export const turnOffUnsend = (): MessageMenuAction => ({
  label: t('Turn off Unsend'),
  icon: 'circle-off',
  run: () => setUnsendOn(false),
});

/** Queue and Queue & Pause, each where the message can go there. */
export function queueActions(
  waiting: UnsendingMessage | undefined,
  dispatch: TranscriptEnv['dispatch'],
): MessageMenuAction[] {
  if (waiting === undefined) return [];
  const messageId = waiting.id;
  const rows: MessageMenuAction[] = [];
  if (waiting.canQueue === true) {
    rows.push({ label: t('Queue'), icon: 'clock', run: () => dispatch({ type: 'queueWaiting', messageId }) });
  }
  if (waiting.canQueuePaused === true) {
    const run = () => dispatch({ type: 'queueWaiting', messageId, paused: true });
    rows.push({ label: t('Queue & Pause'), icon: 'player-pause', run });
  }
  return rows;
}

/** The countdown of `messageId` stands still while a menu of that message is up (core `composer/unsend.rs` `hold`). */
function useHeldByMenu(messageId: string): void {
  const { dispatch } = useTranscriptEnv();
  const open = useTranscriptMenuStore((state) => state.request?.messageId === messageId);
  useEffect(() => {
    if (!open) return;
    const hold = () => dispatch({ type: 'holdWaiting', messageId, held: true });
    hold();
    const timer = setInterval(hold, HOLD_AGAIN_MS);
    return () => {
      clearInterval(timer);
      dispatch({ type: 'holdWaiting', held: false });
    };
  }, [dispatch, messageId, open]);
}

function Countdown({ waiting }: { waiting: UnsendingMessage }) {
  const { theme } = useTranscriptEnv();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), FRAME_MS);
    return () => clearInterval(timer);
  }, []);
  const left = waiting.heldMs ?? Math.max(0, waiting.dueMs - now);
  const share = Math.min(1, left / Math.max(1, waiting.waitMs));
  return (
    <View style={styles.ring}>
      <Svg width={RING} height={RING} style={styles.turned}>
        <Circle
          cx={RING / 2}
          cy={RING / 2}
          r={RADIUS}
          stroke={theme.border}
          strokeWidth={STROKE}
          fill="none"
        />
        <Circle
          cx={RING / 2}
          cy={RING / 2}
          r={RADIUS}
          stroke={theme.muted}
          strokeWidth={STROKE}
          fill="none"
          strokeDasharray={[AROUND, AROUND]}
          strokeDashoffset={-AROUND * (1 - share)}
        />
      </Svg>
      <Text style={[styles.seconds, { color: theme.muted }]} allowFontScaling={false}>
        {Math.max(1, Math.ceil(left / 1000))}
      </Text>
    </View>
  );
}

/**
 * Beside answers from the chat box, drawn as a card as wide as the chat: under the card, or under the line it is
 * folded to in Quiet View (desktop unsend.rs `answers_unsend_line`).
 */
export function AnswersUnsend({ messageId }: { messageId: string }) {
  const { main } = useTranscriptEnv();
  const waiting = useTranscriptFlags().unsending.get(messageId);
  if (!main || waiting === undefined) return null;
  return <UnsendControls waiting={waiting} style={styles.underAnswers} />;
}

/** `start`: beside a message on the left, whose controls stand on its right, so the order is mirrored. */
export function UnsendControls({
  waiting,
  start = false,
  style,
}: {
  waiting: UnsendingMessage;
  start?: boolean;
  style: StyleProp<ViewStyle>;
}) {
  const { dispatch, theme } = useTranscriptEnv();
  useHeldByMenu(waiting.id);
  const arrow = (
    <Pressable
      key="unsend"
      style={styles.button}
      hitSlop={{ top: 10, bottom: 10, left: 2, right: 2 }}
      accessibilityRole="button"
      accessibilityLabel={t('Unsend')}
      onPress={() => dispatch({ type: 'unsend', messageId: waiting.id })}
    >
      <Glyph name="arrow-back-up" size={16} color={theme.foreground} />
    </Pressable>
  );
  const last =
    waiting.attaching === true ? (
      <View
        key="last"
        style={styles.button}
        accessibilityRole="progressbar"
        accessibilityLabel="Image is being uploaded"
      >
        <ActivityIndicator size={13} color={theme.muted} />
      </View>
    ) : (
      <Pressable
        key="last"
        style={({ pressed }) => [
          styles.sendNow,
          start ? styles.sendNowStart : styles.sendNowEnd,
          { backgroundColor: theme.mutedInk(pressed ? 0.35 : 0.18) },
        ]}
        hitSlop={{ top: 10, bottom: 10, left: 2, right: 2 }}
        accessibilityRole="button"
        accessibilityLabel={t('Send now')}
        onPress={() => dispatch({ type: 'sendWaitingNow', messageId: waiting.id })}
      >
        <Countdown waiting={waiting} />
        <Glyph name="arrow-up" size={14} color={theme.foreground} strokeWidth={2.4} />
      </Pressable>
    );
  const more = (
    <Pressable
      key="more"
      style={styles.button}
      hitSlop={{ top: 10, bottom: 10, left: 8, right: 1 }}
      accessibilityRole="button"
      accessibilityLabel={t('More actions')}
      onPress={() => {
        const queue = queueActions(waiting, dispatch);
        const rows = queue.map((row, at) => (at === queue.length - 1 ? { ...row, ends: true } : row));
        openMessageActionsMenu(waiting.id, [...rows, turnOffUnsend()]);
      }}
    >
      <Glyph name="dots" size={14} color={theme.muted} />
    </Pressable>
  );
  return (
    <View style={[styles.row, style]}>
      {start ? [last, arrow, more] : [more, arrow, last]}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 1 },
  underAnswers: { alignSelf: 'flex-end', marginTop: 4 },
  button: { width: 24, height: 26, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  sendNow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 26,
    paddingLeft: 3,
    paddingRight: 6,
    borderRadius: 13,
  },
  // Apart from Unsend, on the side away from the message.
  sendNowEnd: { marginLeft: 7 },
  sendNowStart: { marginRight: 7 },
  ring: { width: RING, height: RING, alignItems: 'center', justifyContent: 'center' },
  turned: { position: 'absolute', transform: [{ rotate: '-90deg' }] },
  seconds: { fontSize: GhostexUiScale.textMin, lineHeight: 13, fontVariant: ['tabular-nums'] },
});
