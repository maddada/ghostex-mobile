/**
 * The working card's moving parts (`WorkingCard.tsx`): the spark, the progress track of a live
 * activity, and the background tasks' rows its Background section lists. Port of desktop
 * `working_spark.rs`, `working_card.rs` and `background_tasks.rs`; every word, clock and percent
 * comes from the document, these only animate.
 */

import { useState } from 'react';
import { Animated, Easing, Pressable, Text, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import type { UserAction } from '../../rust/actions';
import type { RustChat } from '../../rust/useRustChat';
import { MenuRowView, type MenuRow } from '../composer/MenuSheet';
import { Glyph, Spark } from './icons';
import { arr, isTrue, obj, str } from './json';
import type { JsonRecord } from './json';
import { CODE_LINE, CODE_SIZE, MONO_FONT, PROSE_SIZE, themedStyles, useTranscriptTheme } from '../transcript/theme';
import { SWEEP_EASING, Spinner, useLoop } from './primitives';

/** `packages/gx-chat-core/visual/working-strip.json`. */
export const VISUAL = {
  minHeight: 24,
  paddingX: 6,
  gap: 8,
  sparkBox: 16,
  sparkSize: 14,
  fontSize: 13,
  pulseMs: 1600,
  spinMs: 9000,
  armedIconGap: 6,
  armedColumnGap: 16,
  armedRowGap: 2,
  delayedSendColor: '#f6c945',
  closeAfterDoneColor: '#ff9aa2',
};

/** One armed timer on the working card (`SessionChatArmedAction` in `armed-actions.ts`). */
export type ArmedAction = { id: 'delayedSend' | 'closeAfterDone'; label: string };

/** The spark: a slow turn with a breathing scale and opacity, as `working_spark.rs` draws it. */
export function WorkingSpark() {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const still = useReducedMotion();
  const pulse = useLoop(VISUAL.pulseMs, Easing.linear, !still);
  const spin = useLoop(VISUAL.spinMs, Easing.linear, !still);
  const breathe = pulse.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 1, 0] });
  return (
    <View style={styles.sparkBox}>
      <Animated.View
        style={{
          opacity: still ? 1 : breathe.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }),
          transform: [
            { rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) },
            { scale: breathe.interpolate({ inputRange: [0, 1], outputRange: [0.88, 1.12] }) },
          ],
        }}
      >
        <Spark size={VISUAL.sparkSize} color={P.foreground} />
      </Animated.View>
    </View>
  );
}

/**
 * The background tasks the agent left running, as the Background pill's sheet shows them
 * (`ChatPills.tsx`, desktop `background_tasks.rs`; gx-chat-core words them): one row per task with
 * its own clock and "+N more". Pressing and holding a row shows its command, as hover does on the
 * desktop; tapping or holding the (i) by the clock shows what the row means, as its tooltip does there.
 */
export function BackgroundTasksMenu({ tasks, chat }: { tasks: JsonRecord; chat?: RustChat }) {
  const styles = useStyles();
  const rows = arr(tasks.rows)
    .map((row) => obj(row))
    .filter((row): row is JsonRecord => row !== null);
  const more = str(tasks, 'more');
  const info = str(tasks, 'info');
  const stop = obj(tasks.stop);
  const stopRow: MenuRow | null =
    stop !== null
      ? {
          label: str(stop, 'label') || 'Stop background work',
          iconPath: isTrue(stop, 'stopping') ? 'titlebar/loader2.svg' : str(stop, 'iconPath') || 'titlebar/player-stop.svg',
          disabled: isTrue(stop, 'disabled'),
          destructive: isTrue(stop, 'danger'),
          ...(str(stop, 'reason').length > 0 ? { description: str(stop, 'reason') } : {}),
          ...(obj(stop.command) !== null ? { command: stop.command } : {}),
        }
      : null;
  return (
    <View style={styles.backgroundSheet}>
      <View accessibilityRole="progressbar" style={styles.backgroundMenu}>
        <Text style={styles.backgroundMeta} numberOfLines={1}>
          {str(tasks, 'meta')}
        </Text>
        <View style={styles.backgroundRows}>
          {rows.map((row, index) => (
            <BackgroundTaskRow key={str(row, 'id') || index} row={row} info={info} />
          ))}
          {more.length > 0 ? (
            // A remainder under named rows lines up with their titles; alone it is the line.
            <Text style={[styles.backgroundMuted, rows.length > 0 ? styles.backgroundIndent : null]}>{more}</Text>
          ) : null}
        </View>
      </View>
      {stopRow !== null ? (
        <View style={styles.backgroundStopSection}>
          <MenuRowView row={{ separator: true }} onRun={() => undefined} onOpen={() => undefined} />
          <MenuRowView
            row={stopRow}
            onRun={(command) => {
              chat?.dispatch(command as UserAction);
            }}
            onOpen={() => undefined}
          />
        </View>
      ) : null}
    </View>
  );
}

function BackgroundTaskRow({ row, info }: { row: JsonRecord; info: string }) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const [revealed, setRevealed] = useState(false);
  const [infoShown, setInfoShown] = useState(false);
  const prefix = str(row, 'prefix');
  const title = str(row, 'title');
  const command = str(row, 'command');
  const latestActivity = str(row, 'latestActivity');
  const elapsed = str(row, 'elapsed');
  return (
    <Pressable
      accessibilityRole="text"
      accessibilityLabel={[prefix, title, latestActivity, elapsed].filter((part) => part.length > 0).join(' ')}
      accessibilityHint={command.length > 0 ? 'Press and hold to see the command' : undefined}
      disabled={command.length === 0}
      onLongPress={() => setRevealed(true)}
      onPressOut={() => setRevealed(false)}
    >
      <View style={styles.backgroundRow}>
        <View style={styles.backgroundSpinner}>
          <Spinner size={12} color={P.controlPrimary} />
        </View>
        <Text style={styles.backgroundTitle} numberOfLines={1} ellipsizeMode="tail">
          {prefix.length > 0 ? `${prefix} ` : ''}
          <Text style={styles.backgroundTitleStrong}>{title}</Text>
        </Text>
        <View style={styles.backgroundTrailing}>
          {info.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={info}
              hitSlop={8}
              onPress={() => setInfoShown((shown) => !shown)}
              onLongPress={() => setInfoShown(true)}
            >
              <Glyph name="info-circle" size={14} color={P.muted} />
            </Pressable>
          ) : null}
          {elapsed.length > 0 ? <Text style={styles.activityClock}>{elapsed}</Text> : null}
        </View>
      </View>
      {latestActivity.length > 0 ? (
        <Text style={styles.backgroundActivity} numberOfLines={1} ellipsizeMode="tail">
          {latestActivity}
        </Text>
      ) : null}
      {infoShown ? <Text style={[styles.backgroundMuted, styles.backgroundIndent]}>{info}</Text> : null}
      {revealed ? <Text style={styles.backgroundCommand}>{command}</Text> : null}
    </Pressable>
  );
}

export function ProgressTrack({ percent }: { percent: number | null }) {
  const styles = useStyles();
  const [width, setWidth] = useState(0);
  const sweep = useLoop(1800, SWEEP_EASING, percent === null);
  return (
    <View style={styles.track} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {percent !== null ? (
        <View style={[styles.trackFill, { width: `${Math.max(0, Math.min(100, percent))}%` }]} />
      ) : (
        <Animated.View
          style={[
            styles.trackFill,
            styles.trackSweep,
            {
              transform: [
                { translateX: sweep.interpolate({ inputRange: [0, 1], outputRange: [-0.35 * width, width] }) },
              ],
            },
          ]}
        />
      )}
    </View>
  );
}

const useStyles = themedStyles((P) => ({
  row: {
    minHeight: VISUAL.minHeight,
    paddingHorizontal: VISUAL.paddingX,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: VISUAL.armedColumnGap,
    rowGap: VISUAL.armedRowGap,
  },
  lead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: VISUAL.gap,
    minWidth: 0,
    flexShrink: 1,
    marginRight: 'auto',
  },
  stack: {
    width: '100%',
    gap: 8,
  },
  armed: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: VISUAL.armedIconGap,
    minWidth: 0,
  },
  armedPressed: {
    opacity: 0.8,
  },
  armedLabel: {
    flexShrink: 1,
    fontSize: VISUAL.fontSize,
    lineHeight: VISUAL.fontSize * 1.5,
  },
  sparkBox: {
    width: VISUAL.sparkBox,
    height: VISUAL.sparkBox,
    alignItems: 'center',
    justifyContent: 'center',
  },
  word: {
    flexShrink: 1,
    color: P.muted,
    fontSize: VISUAL.fontSize,
    lineHeight: VISUAL.fontSize * 1.5,
  },
  fill: {
    width: '100%',
  },
  activityHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  activityLead: {
    height: 22,
    justifyContent: 'center',
  },
  activityTitle: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  activityLabel: {
    flexShrink: 1,
    color: P.foreground,
    fontSize: 14,
    lineHeight: 22,
  },
  activityClock: {
    color: P.muted,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  activityPercent: {
    color: P.ink(0.8),
    fontSize: 14,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  backgroundMuted: {
    color: P.muted,
    fontSize: PROSE_SIZE,
    lineHeight: PROSE_SIZE * 1.5,
  },
  backgroundRows: {
    gap: 6,
  },
  /** The sheet's body under its title row (`AgentPanels.tsx` `menu`). */
  backgroundSheet: {
    paddingBottom: 4,
  },
  backgroundMenu: {
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  backgroundStopSection: {
    paddingTop: 2,
  },
  backgroundActivity: {
    marginTop: 2,
    paddingLeft: 22,
    color: P.muted,
    fontSize: 12,
    lineHeight: 16,
  },
  /** The running count, the other sheets' muted detail (`AgentPanels.tsx` `meta`). */
  backgroundMeta: {
    color: P.cardMuted,
    fontSize: PROSE_SIZE,
  },
  backgroundIndent: {
    paddingLeft: 22,
  },
  backgroundTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  backgroundRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  backgroundSpinner: {
    width: 12,
    height: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backgroundTitle: {
    flex: 1,
    minWidth: 0,
    color: P.foreground,
    fontSize: PROSE_SIZE,
    lineHeight: PROSE_SIZE * 1.5,
  },
  /** The Threads header title's weight (`CardHeader` `headerTitle`), not bold. */
  backgroundTitleStrong: {
    fontWeight: '500',
  },
  backgroundCommand: {
    marginTop: 2,
    marginLeft: 22,
    color: P.muted,
    fontFamily: MONO_FONT,
    fontSize: CODE_SIZE,
    lineHeight: CODE_LINE,
  },
  track: {
    height: 4,
    width: '100%',
    borderRadius: 2,
    overflow: 'hidden',
    backgroundColor: P.ink(0.1),
  },
  trackFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: P.controlPrimary,
  },
  trackSweep: {
    position: 'absolute',
    left: 0,
    width: '35%',
  },
}));
