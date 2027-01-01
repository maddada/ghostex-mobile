/**
 * A running call's words with a band of light sweeping through the letters (desktop `running_shimmer`, `shimmer_text`):
 * the words in the muted tone, and the tones up to the text's own colour moving across them from left to right.
 *
 * CDXC:SessionChat 2026-12-30 FIX:
 * User, of the phone: "i see that the animation where the text has a glow animating when tool call is in progress is
 * very bad in phone pls fix". The phone laid a soft white patch over the line, on the background as much as on the
 * letters. Now only the letters change shade, as on the desktop. React Native has no gradient text without a native
 * module the released apps lack, and giving each letter a new colour on every frame would lay the line out on every
 * frame. So the line is cut into upright slices side by side: a wide one on each side in the muted tone and narrow ones
 * between them, each showing the same words in one shade. The row of slices moves and the words inside it move back by
 * as much, so the words stand still. Only positions change, on the UI thread, and always by whole pixels: no gap or
 * overlap ever shows between two slices, and no letter is drawn twice, which would make it look bolder (the desktop's
 * 2026-11-26 WHY in tool_card.rs).
 * SEE-ALSO: apps/desktop/src/app/native_chat/row_motion.rs, tool_card.rs `shimmer_text`.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  AppState,
  PixelRatio,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewInstance,
  type ViewStyle,
} from 'react-native';
import Animated, { useAnimatedStyle, useFrameCallback, useSharedValue, type FrameInfo } from 'react-native-reanimated';

import { useReduceMotion } from '../../../components/common/reduceMotion';
import { useChatShown } from '../chatShown';
import { useTranscriptEnv } from './context';
import { useRowOnScreen } from './rowsOnScreen';
import { lightTones, sweepLayout, trackOffset } from './runningLight';

/** How far a letter may reach past its line box, which the slices must not cut. */
const REACH = 4;

/** True while the app is in front. */
function useAppInFront(): boolean {
  const [inFront, setInFront] = useState(() => AppState.currentState !== 'background');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setInFront(state !== 'background'));
    return () => subscription.remove();
  }, []);
  return inFront;
}

/**
 * One label whose call runs while `running`. `boxStyle` places it in its row (the free width it may take); `style` is
 * the words' own look, which they keep once the call is over: only their shade changes, so nothing around them moves.
 */
export function RunningText({
  running,
  boxStyle,
  style,
  numberOfLines = 1,
  children,
}: {
  running: boolean;
  boxStyle?: StyleProp<ViewStyle>;
  style: StyleProp<TextStyle>;
  numberOfLines?: number;
  /** The words; as a function when a part of them has a colour of its own, which it must leave out while `lit`. */
  children: ReactNode | ((lit: boolean) => ReactNode);
}) {
  // With the system's Reduce Motion on the words stand still in their own colour, as on the desktop.
  const still = useReduceMotion();
  const lit = running && !still;
  const words = typeof children === 'function' ? children(lit) : children;
  return (
    <View style={[styles.box, boxStyle]}>
      {lit ? (
        <LitWords style={style} numberOfLines={numberOfLines}>
          {words}
        </LitWords>
      ) : (
        <View style={styles.words}>
          <Text numberOfLines={numberOfLines} style={[style, styles.text]}>
            {words}
          </Text>
        </View>
      )}
    </View>
  );
}

function LitWords({
  style,
  numberOfLines,
  children,
}: {
  style: StyleProp<TextStyle>;
  numberOfLines: number;
  children: ReactNode;
}) {
  const { theme } = useTranscriptEnv();
  const tones = lightTones(theme);
  // Nothing moves where nobody sees it: a chat kept out of sight, a row scrolled away, the app in the background.
  const chatShown = useChatShown();
  const rowShown = useRowOnScreen();
  const inFront = useAppInFront();
  const moving = chatShown && rowShown && inFront;
  const words = useRef<ViewInstance>(null);
  const [width, setWidth] = useState(0);
  const measure = useCallback(() => {
    words.current?.measure((_x, _y, next) => setWidth((now) => (next > 0 && next !== now ? next : now)));
  }, []);
  // Read before the frame is drawn, so new words are never drawn in the old ones' width.
  useLayoutEffect(measure);
  const lit = moving && width > 0;
  return (
    <View ref={words} onLayout={measure} style={styles.words}>
      {/* The words that hold the line's place. While the slices draw them they are only laid out. */}
      <Text numberOfLines={numberOfLines} style={[style, styles.text, { color: tones.dim }, lit && styles.held]}>
        {children}
      </Text>
      {lit ? (
        <Slices width={width} tones={tones} style={style} numberOfLines={numberOfLines}>
          {children}
        </Slices>
      ) : null}
    </View>
  );
}

function Slices({
  width,
  tones,
  style,
  numberOfLines,
  children,
}: {
  width: number;
  tones: { dim: string; slices: readonly string[] };
  style: StyleProp<TextStyle>;
  numberOfLines: number;
  children: ReactNode;
}) {
  const ratio = PixelRatio.get();
  const [widest, setWidest] = useState(width);
  if (width > widest) setWidest(width);
  const { side, slice, band } = sweepLayout(width, tones.slices.length, ratio, widest);
  // Counts from the call's start and goes on when its words change. One steady callback: a new one would be registered
  // again and count from 0, and the band would jump back on every redraw.
  const elapsed = useSharedValue(0);
  const count = useCallback(
    (frame: FrameInfo) => {
      'worklet';
      elapsed.value = frame.timeSinceFirstFrame;
    },
    [elapsed],
  );
  useFrameCallback(count);
  const track = useAnimatedStyle(
    () => ({ transform: [{ translateX: trackOffset(elapsed.value, width, side, band, ratio) }] }),
    [width, side, band, ratio],
  );
  const back = useAnimatedStyle(
    () => ({ transform: [{ translateX: -trackOffset(elapsed.value, width, side, band, ratio) }] }),
    [width, side, band, ratio],
  );
  const part = (key: string, left: number, partWidth: number, color: string) => (
    <View key={key} style={[styles.slice, { left, width: partWidth }]}>
      <Animated.View style={[styles.sliceWords, { left: -left, width }, back]}>
        <Text numberOfLines={numberOfLines} style={[style, styles.text, { color }]}>
          {children}
        </Text>
      </Animated.View>
    </View>
  );
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.track, { width: side * 2 + band }, track]}
    >
      {part('before', 0, side, tones.dim)}
      {tones.slices.map((color, index) => part(String(index), side + index * slice, slice, color))}
      {part('after', side + band, side, tones.dim)}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  box: { flexShrink: 1, minWidth: 0 },
  // As wide as the words, so the light crosses them and not the empty rest of the row.
  words: { alignSelf: 'flex-start', maxWidth: '100%', minWidth: 0 },
  // The box has the label's place in its row; the words only fill it.
  text: { flex: 0, maxWidth: '100%' },
  held: { opacity: 0 },
  track: { position: 'absolute', top: -REACH, bottom: -REACH, left: 0 },
  slice: { position: 'absolute', top: 0, bottom: 0, overflow: 'hidden' },
  sliceWords: { position: 'absolute', top: REACH },
});
