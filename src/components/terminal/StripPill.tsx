/**
 * The selected tab's pill, which goes along while the chats are swiped (`chatPager.tsx`): it slides to the next tab as
 * far as the chats have moved, and a strip that scrolls moves with it. Both on the UI thread.
 */

import Animated, {
  scrollTo,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  type AnimatedRef,
  type SharedValue,
} from 'react-native-reanimated';
import { StyleSheet, type ScrollViewInstance } from 'react-native';

import type { ChatPager } from '../../chat/native/chatPager';
import { pillPlace } from '../../chat/native/chatPagerPlace';
import { TAB_SPACING, TRACK_INNER_PAD, stripRest } from './tabStrip';

export function StripPill({
  pager,
  tabWidth,
  count,
  trackWidth,
  scroll,
  offset,
  color,
}: {
  pager: ChatPager;
  tabWidth: number;
  count: number;
  trackWidth: number;
  /** The strip's own scroll, or null where every tab fits. */
  scroll: AnimatedRef<ScrollViewInstance> | null;
  /** Where the strip is scrolled to. */
  offset: SharedValue<number>;
  color: string;
}) {
  const { front, shift, width, keys } = pager;
  /** The place the swipe began at, or -1 while none runs, and how far the strip was from that place's own rest then. */
  const began = useSharedValue(-1);
  const extra = useSharedValue(0);
  useAnimatedReaction(
    () => ({ place: pillPlace(front.value, shift.value, width.value, keys.value), moves: shift.value !== 0 }),
    ({ place, moves }) => {
      if (scroll === null || place < 0) return;
      if (began.value < 0) {
        if (!moves) return;
        began.value = Math.round(place);
        extra.value = offset.value - stripRest(began.value, count, tabWidth, trackWidth);
      }
      const kept = 1 - Math.min(1, Math.abs(place - began.value));
      scrollTo(scroll, stripRest(place, count, tabWidth, trackWidth) + extra.value * kept, 0, false);
      if (!moves) began.value = -1;
    },
    [scroll, count, tabWidth, trackWidth],
  );
  const style = useAnimatedStyle(() => {
    const place = pillPlace(front.value, shift.value, width.value, keys.value);
    return { opacity: place < 0 ? 0 : 1, transform: [{ translateX: Math.max(0, place) * (tabWidth + TAB_SPACING) }] };
  }, [tabWidth]);
  return (
    <Animated.View pointerEvents="none" style={[styles.pill, { width: tabWidth, backgroundColor: color }, style]} />
  );
}

const styles = StyleSheet.create({
  pill: { position: 'absolute', left: TRACK_INNER_PAD, top: 0, bottom: 0, borderRadius: 14 },
});
