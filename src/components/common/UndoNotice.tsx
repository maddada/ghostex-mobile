/**
 * Catch up's own notice about what was done last, over the line above the item (`chat/native/cards/CatchUpLine.tsx`). While it can be taken back it is the app's notice (`ToastCard.tsx`) with Undo;
 * after that a quiet line says what it was.
 *
 * CDXC:Inbox 2026-12-28 DECISION:
 * User, of an answer in Catch up on the phone: "it's not giving me this option as a toast. ... If I have 5 seconds' undo, I should see a toast for 5 seconds so I can undo what I just did". It was a small grey line that did not read as one. It never lies over the next item's answers, which a quick reader taps right away.
 */

import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Glyph } from '../../chat/native/cards/icons';
import { GhostexUiScale } from '../../theme/palette';
import { useAppearance } from '../../theme/useAppearance';
import { CountdownBar, type UndoTime } from './CountdownBar';
import { TOAST_DOT_SIZE, toastCardColors, toastDotColor } from './toastLook';

export function UndoNotice({
  words,
  undo,
  onUndo,
  time,
  testID,
  slim = false,
}: {
  /** "Allow: Send the test order", as it may be shown. */
  words: string;
  /** What the button says. */
  undo: string;
  /** Null once it cannot be taken back. */
  onUndo: (() => void) | null;
  /** The time it has, when it runs out. */
  time: UndoTime | null;
  testID?: string;
  /** In a line that is lower than the notice (`CatchUpLine.tsx`), which also keeps its words from growing out of it. */
  slim?: boolean;
}) {
  const appearance = useAppearance();
  if (onUndo === null) {
    return (
      <View style={styles.line}>
        <Glyph name="check" size={14} color={appearance.muted} />
        <Text numberOfLines={1} style={[styles.quiet, { color: appearance.muted }]}>
          {words}
        </Text>
      </View>
    );
  }
  const colors = toastCardColors(appearance.light);
  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[styles.line, styles.card, slim && styles.slim, { backgroundColor: colors.background, borderColor: colors.border }]}
    >
      <View style={[styles.dot, { backgroundColor: toastDotColor('success', appearance.light) }]} />
      <Text numberOfLines={1} maxFontSizeMultiplier={slim ? 1.5 : undefined} style={[styles.words, { color: colors.title }]}>
        {words}
      </Text>
      <View style={[styles.divider, { backgroundColor: colors.divider }]} />
      <Pressable
        accessibilityRole="button"
        testID={testID}
        onPress={onUndo}
        style={({ pressed }) => [styles.action, pressed && { backgroundColor: colors.pressed }]}
      >
        <Text maxFontSizeMultiplier={slim ? 1.5 : undefined} style={[styles.actionText, { color: colors.title }]}>{undo}</Text>
      </Pressable>
      {time === null ? null : <CountdownBar time={time} track={colors.countdownTrack} color={colors.countdown} />}
    </View>
  );
}

const styles = StyleSheet.create({
  // The same height either way: what stands under it never moves when the time is over.
  line: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 46, paddingLeft: 14, paddingRight: 6 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: GhostexUiScale.chat, overflow: 'hidden' },
  slim: { minHeight: 0, height: 44 },
  quiet: { flex: 1, minWidth: 0, fontSize: 13 },
  dot: { width: TOAST_DOT_SIZE, height: TOAST_DOT_SIZE, borderRadius: TOAST_DOT_SIZE / 2 },
  words: { flex: 1, minWidth: 0, fontSize: 14, fontWeight: '600' },
  divider: { width: StyleSheet.hairlineWidth * 2, height: 24 },
  action: {
    minHeight: 44,
    minWidth: 48,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
  },
  actionText: { fontSize: 14, fontWeight: '600' },
});
