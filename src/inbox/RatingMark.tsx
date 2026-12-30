/**
 * A suggestion's rating right before its row's time: P0 to P3, each in a light colour of its own. The words are in the
 * row's menu and in what a screen reader says.
 *
 * SEE-ALSO: `rating_mark` in the main repo's apps/desktop/src/app/native_chat/row_rest.rs, which has the user's decision
 * and the same colours and place.
 */
import { PixelRatio, StyleSheet, Text } from 'react-native';

import { ratingOf, ratingWords, repeats, repeatWords, type Rating } from './rating';

type Look = { fill: string; words: string | null };

const DARK: Record<Rating, Look> = {
  p0: { fill: 'rgba(242,139,130,0.16)', words: '#ecb3ae' },
  p1: { fill: 'rgba(232,181,106,0.16)', words: '#e7cba1' },
  p2: { fill: 'rgba(134,180,220,0.16)', words: '#b1cae0' },
  p3: { fill: 'rgba(229,229,229,0.06)', words: null },
};
const LIGHT: Record<Rating, Look> = {
  p0: { fill: 'rgba(197,64,58,0.12)', words: '#7d3431' },
  p1: { fill: 'rgba(168,100,0,0.12)', words: '#6d4811' },
  p2: { fill: 'rgba(58,114,168,0.12)', words: '#31506d' },
  p3: { fill: 'rgba(38,38,38,0.06)', words: null },
};

/** The room a row's time takes in text of `size`: its widest three characters, so what stands before it is never pushed. */
export const ageWidth = (size: number): number => Math.ceil(size * 2.3 * PixelRatio.getFontScale());

export function RatingMark({
  rating,
  light,
  muted,
  size = 13,
}: {
  rating: unknown;
  light: boolean;
  /** The quiet text colour of what it stands on. */
  muted: string;
  /** The size of the text beside it. */
  size?: number;
}) {
  const known = ratingOf(rating);
  if (known === null) return null;
  const { fill, words } = (light ? LIGHT : DARK)[known];
  return (
    <Text
      accessibilityLabel={ratingWords(known)}
      style={[
        styles.mark,
        { backgroundColor: fill, color: words ?? muted, fontSize: size * 0.92, lineHeight: size * 1.4, minWidth: size * 2 * PixelRatio.getFontScale() },
      ]}
    >
      {known.toUpperCase()}
    </Text>
  );
}

/** "x3": how often a suggestion came up, left of its rating and as tall as it. Nothing for once. */
export function RepeatMark({ count, muted, size = 13 }: { count: string; muted: string; size?: number }) {
  const words = repeats(count);
  if (words.length === 0) return null;
  return (
    <Text
      numberOfLines={1}
      accessibilityLabel={repeatWords(count)}
      style={[styles.repeats, { color: muted, fontSize: size * 0.92, lineHeight: size * 1.4 }]}
    >
      {words}
    </Text>
  );
}

const styles = StyleSheet.create({
  mark: { flexShrink: 0, textAlign: 'center', borderRadius: 5, paddingHorizontal: 3, overflow: 'hidden' },
  repeats: { flexShrink: 0, fontVariant: ['tabular-nums'] },
});
