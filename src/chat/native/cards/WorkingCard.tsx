/**
 * The agent's status (`workingCard`, decided in packages/gx-chat-core/src/extras/working_card.rs) as
 * the transcript's last row, and the scroll-to-bottom button that carries a turning ring while the
 * agent works and that row is scrolled out of sight. Desktop: `status_row.rs` and `scroll_bottom.rs`
 * in apps/desktop/src/app/native_chat. A label longer than the row is cut with an ellipsis.
 */

import { memo } from 'react';
import { Animated, Easing, Pressable, Text, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import type { ChatDocument } from '../../rust/document';
import { useTranscriptBottomStore } from '../transcript/bottomStore';
import { QUIET_ICON_GAP, QUIET_LINE_HEIGHT, QUIET_TEXT_SIZE } from '../transcript/quietWork';
import { themedStyles, useTranscriptTheme } from '../transcript/theme';
import { Glyph } from './icons';
import { isTrue, num, obj, str } from './json';
import { useLoop } from './primitives';
import { ProgressTrack, VISUAL, WorkingSpark } from './WorkingStrip';
import { columnPercentStyle, useTranscriptColumnPercent } from '../transcript/rowWidth';

/** The transcript rows' column (`Transcript.tsx` `ROW_MAX_WIDTH`), widened like the rows by ../transcript/rowWidth.ts. */
const ROW_MAX_WIDTH = 768;
/** The mark's box, a quiet line's own icon size, so the words start where a quiet line's do. */
const MARK = 13;

/**
 * The status row: the turning spark and "Thinking…", "Writing…" or a live activity, in a quiet
 * line's type, the last thing in the chat while the agent works. The spark animates on the native
 * driver inside this row alone, so the transcript's rows never draw again for its frames.
 */
export const StatusTail = memo(function StatusTail({ document }: { document: ChatDocument }) {
  const styles = useStyles();
  const card = document.workingCard;
  if (card === undefined || card.label === null) return null;
  const parts = card.labelParts ?? [];
  const activity = obj(card.activity);
  const percent = num(activity, 'percent');
  const spoken = [
    card.label,
    str(activity, 'elapsedLabel'),
    str(activity, 'tokens'),
    percent !== null ? `${percent}%` : '',
  ]
    .filter((part) => part.length > 0)
    .join(', ');
  return (
    <View accessibilityRole="summary" accessibilityLiveRegion="polite" accessibilityLabel={spoken} style={styles.tail}>
      <StatusMark />
      <View style={styles.labelSlot}>
        <Text
          style={styles.tailLabel}
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {parts.length > 0 ? parts.map((part) => part.text).join('') : card.label}
        </Text>
        {card.labelKind === 'activity' ? <ActivityTrailing activity={activity} /> : null}
      </View>
    </View>
  );
});

/**
 * Scroll-to-bottom on its own over the transcript's bottom edge, while the reader is away from the
 * bottom: a round ↓ button at the right, right above the Inbox dock (or the chat box when there is
 * no dock), its right edge on theirs.
 *
 * CDXC:SessionChat 2026-11-26 SEE-ALSO: The user's words ("place it on the right side above the
 * inbox as a button pointing down ... same bg style as the header of the inbox ... outline like
 * pills do") are on desktop `scroll_bottom.rs` `render_jump_down`. Its face is the open Inbox
 * header's (`dockSurface` fill under `dockHeadOpen`'s tint in WorkCards.tsx) and its edge the pills'
 * outline (`pill` in ChatPills.tsx).
 *
 * CDXC:SessionChat 2026-11-12 DECISION:
 * User picked layout A of the "Phone chat box: a cleaner bottom bar" page (Q2727): the ↓ leaves the
 * chat box's pill strip and always floats here, so the strip holds only the chat's pills. Supersedes
 * the ↓ riding at the strip's left while the strip showed (desktop `render_lone_scroll_bottom` still
 * steps aside for its strip).
 */
export function LoneScrollBottom({ working }: { working: boolean }) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const columnWidth = columnPercentStyle(useTranscriptColumnPercent());
  const awayFromBottom = useTranscriptBottomStore((store) => store.awayFromBottom);
  const statusOutOfSight = useTranscriptBottomStore((store) => store.statusOutOfSight);
  const jumpToBottom = useTranscriptBottomStore((store) => store.jumpToBottom);
  if (!awayFromBottom || jumpToBottom === null) {
    return null;
  }
  const ring = working && statusOutOfSight;
  return (
    <View pointerEvents="box-none" style={styles.lone}>
      <View pointerEvents="box-none" style={[styles.loneColumn, columnWidth]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={ring ? 'Scroll to bottom, the agent is working' : 'Scroll to bottom'}
          onPress={() => jumpToBottom()}
          hitSlop={8}
          style={styles.jumpDown}
        >
          {({ pressed }) => (
            <>
              <View style={[styles.jumpDownTint, pressed && styles.jumpDownTintPressed]} />
              <Glyph name="arrow-down" size={16} color={P.primary} />
            </>
          )}
        </Pressable>
        {ring ? <JumpRing /> : null}
      </View>
    </View>
  );
}

/** The turning spark in a quiet line's icon place. */
export function StatusMark() {
  const styles = useStyles();
  return (
    <View style={styles.mark}>
      <View style={styles.markSpark}>
        <WorkingSpark />
      </View>
    </View>
  );
}

/** The turning ring round the ↓ button: two thirds of a turn, or a whole still one with Reduce Motion. */
function JumpRing() {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const still = useReducedMotion();
  const turn = useLoop(1600, Easing.linear, !still);
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  return (
    <Animated.View pointerEvents="none" style={[styles.jumpRing, { transform: [{ rotate }] }]}>
      <Svg width={28} height={28} viewBox="0 0 28 28">
        <Path
          d={still ? 'M14 1a13 13 0 1 1 0 26a13 13 0 1 1 0 -26' : 'M14 1a13 13 0 1 1-11.26 19.5'}
          fill="none"
          stroke={still ? P.muted : P.primary}
          strokeWidth={2}
          strokeLinecap="round"
        />
      </Svg>
    </Animated.View>
  );
}

/** A live activity's progress track, clock, tokens and percent after its label (compaction). */
function ActivityTrailing({ activity }: { activity: Record<string, unknown> | null }) {
  const styles = useStyles();
  if (activity === null) return null;
  const percent = num(activity, 'percent');
  const indeterminate = isTrue(activity, 'indeterminate');
  const elapsed = str(activity, 'elapsedLabel');
  const tokens = str(activity, 'tokens');
  return (
    <>
      {percent !== null || indeterminate ? (
        <View style={styles.track}>
          <ProgressTrack percent={percent} />
        </View>
      ) : null}
      {elapsed.length > 0 ? <Text style={styles.numbers}>{elapsed}</Text> : null}
      {tokens.length > 0 ? <Text style={styles.numbers}>{tokens}</Text> : null}
      {percent !== null ? <Text style={styles.numbers}>{`${percent}%`}</Text> : null}
    </>
  );
}

const useStyles = themedStyles((P) => ({
  /** Scroll-to-bottom alone over the transcript's bottom edge, at the card's right end. */
  lone: {
    position: 'absolute',
    left: 0,
    right: 0,
    // The toasts' height over the transcript's bottom edge (`SCROLL_BOTTOM.bottom` in
    // Transcript.tsx), just above the dock, the card or the box (desktop `render_jump_down`).
    bottom: 4,
    alignItems: 'center',
  },
  loneColumn: {
    width: '100%',
    maxWidth: ROW_MAX_WIDTH,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    // The dock's and the working card's column (`dockColumn` in WorkCards.tsx, `column` above).
    paddingHorizontal: 12,
  },
  jumpDown: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: P.ink(0.1),
    backgroundColor: P.cardPanel,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  jumpDownTint: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: P.ink(0.035),
  },
  jumpDownTintPressed: {
    backgroundColor: P.ink(0.035 + 0.08),
  },
  /** Over the button, whose own edge is 12 from the column's (`loneColumn`). */
  jumpRing: {
    position: 'absolute',
    right: 12,
    top: 0,
    width: 28,
    height: 28,
  },
  mark: {
    width: MARK,
    height: MARK,
  },
  markSpark: {
    position: 'absolute',
    left: (MARK - VISUAL.sparkBox) / 2,
    top: (MARK - VISUAL.sparkBox) / 2,
  },
  labelSlot: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: QUIET_ICON_GAP,
  },
  numbers: {
    flexShrink: 0,
    color: P.muted,
    fontSize: VISUAL.fontSize,
    fontVariant: ['tabular-nums'],
  },
  track: {
    width: 48,
    flexShrink: 0,
  },
  /** The status row: no capsule, the quiet style's line height and gap; its glow stays within the row. */
  tail: {
    minHeight: QUIET_LINE_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: QUIET_ICON_GAP,
    overflow: 'hidden',
  },
  tailLabel: {
    flexShrink: 1,
    color: P.muted,
    fontSize: QUIET_TEXT_SIZE,
    lineHeight: QUIET_LINE_HEIGHT,
  },
}));
