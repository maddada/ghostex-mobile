/**
 * The card every notice is drawn on, and how it moves: the Inbox card's see-through colour and round corners over the screen's
 * artwork, coming up as it fades in. It follows a finger sideways or down and leaves the way it was swiped; let go early, it
 * comes back. With Reduce Motion on it comes and goes at once.
 *
 * The finger is followed on the UI thread, so the card stays under it while the app is busy, and both ways at once: picking
 * one way anew at every move threw the card back to its place whenever a swipe turned.
 */

import { createContext, useContext, useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { FloatingGlass } from '../../screens/sessions-screen/BottomBar';
import { useAppearance } from '../../theme/useAppearance';
import { useScreenGlassFills } from '../../chat/native/transcript/glassFills';
import { GhostexUiScale } from '../../theme/palette';
import { useReduceMotion } from './reduceMotion';
import { toastShadow } from './toastLook';

/** Where the column of notices lies on the screen, so each card's artwork lines up with the screen's. */
export type ToastColumn = { x: number; y: number; screenWidth: number; screenHeight: number };
export const ToastColumnContext = createContext<ToastColumn | null>(null);

/** How far a finger moves before the card follows it, so a tap on a button in it stays a tap. */
const DRAG_SLOP = 8;
/** How far the card has to come, with what its speed at the end adds (seconds), to leave. */
const AWAY_SIDEWAYS = 56;
const AWAY_DOWN = 32;
const THROW_S = 0.15;
/** Upwards it only gives a little. */
const UP_GIVE = 6;
const BACK = { damping: 30, stiffness: 320, overshootClamping: true } as const;
const COMES_MS = 180;
const LEAVES_MS = 180;
/** How far below its place it starts and ends. */
const RISE = 10;

export type ToastSurfaceProps = {
  children: ReactNode;
  /** False for one that already stood elsewhere: it is there at once. */
  comesIn?: boolean;
  /** Turns true when it should go; `onGone` follows. */
  leaving: boolean;
  /** It has faded out or was swiped away. */
  onGone: () => void;
  /** A finger took it, or let it go again without swiping it away: its time stands still between. */
  onHeld?: (held: boolean) => void;
  testID?: string;
};

export function ToastSurface({ children, comesIn = true, leaving, onGone, onHeld, testID }: ToastSurfaceProps) {
  const appearance = useAppearance();
  const solid = useScreenGlassFills(appearance.light).solid.userBubble;
  const reduceMotion = useReduceMotion();
  // Read as it comes or goes, so switching the setting moves nothing.
  const reducesMotion = useEffectEvent(() => reduceMotion);
  const presence = useSharedValue(comesIn ? 0 : 1);
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const from = useSharedValue({ x: 0, y: 0 });
  /** Swiped away and on its way out: nothing takes it any more. */
  const swiped = useSharedValue(false);
  const wasSwiped = useRef(false);
  const latest = useRef({ onGone, onHeld });
  latest.current = { onGone, onHeld };
  const gone = () => latest.current.onGone();
  const held = (is: boolean) => latest.current.onHeld?.(is);
  const swipedAway = () => {
    wasSwiped.current = true;
  };

  useEffect(() => {
    if (leaving && wasSwiped.current) return;
    const toValue = leaving ? 0 : 1;
    if (reducesMotion()) {
      presence.value = toValue;
      if (leaving) gone();
      return;
    }
    presence.value = withTiming(toValue, { duration: leaving ? LEAVES_MS : COMES_MS }, (finished) => {
      if (finished === true && leaving) runOnJS(gone)();
    });
    // `gone` reads the latest `onGone`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaving, presence]);

  const drag = usePanGesture({
    maxPointers: 1,
    activeOffsetX: [-DRAG_SLOP, DRAG_SLOP],
    activeOffsetY: DRAG_SLOP,
    onActivate: (event) => {
      if (swiped.value) return;
      cancelAnimation(dragX);
      cancelAnimation(dragY);
      // It starts from where it stands, without the way the finger went before it was taken.
      from.value = { x: dragX.value - event.translationX, y: dragY.value - event.translationY };
      runOnJS(held)(true);
    },
    onUpdate: (event) => {
      if (swiped.value) return;
      const y = from.value.y + event.translationY;
      dragX.value = from.value.x + event.translationX;
      dragY.value = y > 0 ? y : y / UP_GIVE;
    },
    onDeactivate: (event) => {
      if (swiped.value) return;
      const sideways = (dragX.value + event.velocityX * THROW_S) / AWAY_SIDEWAYS;
      const down = (dragY.value + event.velocityY * THROW_S) / AWAY_DOWN;
      // A swipe that turned back before the finger left is not one.
      const aside = Math.abs(sideways) > 1 && sideways * dragX.value > 0;
      if (event.canceled || (!aside && down <= 1)) {
        dragX.value = withSpring(0, BACK);
        dragY.value = withSpring(0, BACK);
        runOnJS(held)(false);
        return;
      }
      swiped.value = true;
      runOnJS(swipedAway)();
      const leave = { duration: LEAVES_MS, easing: Easing.out(Easing.quad) };
      if (aside && Math.abs(sideways) >= down) dragX.value = withTiming(dragX.value + Math.sign(sideways) * 240, leave);
      else dragY.value = withTiming(dragY.value + 90, leave);
      presence.value = withTiming(0, leave, () => {
        runOnJS(gone)();
      });
    },
  });
  const moved = useAnimatedStyle(() => ({
    opacity: presence.value,
    transform: [{ translateX: dragX.value }, { translateY: dragY.value + RISE * (1 - presence.value) }],
  }));

  const column = useContext(ToastColumnContext);
  const [place, setPlace] = useState<{ x: number; y: number } | null>(null);
  return (
    // A root of its own for the gesture: in a sheet, which is its own window on Android, there is none around it.
    <GestureHandlerRootView
      style={styles.place}
      onLayout={(event) => {
        const { x, y } = event.nativeEvent.layout;
        setPlace((was) => (was?.x === x && was.y === y ? was : { x, y }));
      }}
    >
      <GestureDetector gesture={drag}>
        <Animated.View
          testID={testID}
          collapsable={false}
          style={[styles.card, toastShadow(appearance.light), { backgroundColor: solid }, moved]}
        >
          <View style={styles.clip}>
            <FloatingGlass
              frame={
                column === null || place === null
                  ? null
                  : {
                      x: column.x + place.x,
                      y: column.y + place.y,
                      screenWidth: column.screenWidth,
                      screenHeight: column.screenHeight,
                    }
              }
            />
            {children}
          </View>
        </Animated.View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  // As tall as its card: without a style of its own the gesture's root would fill the screen.
  place: {},
  card: { borderRadius: GhostexUiScale.chat },
  clip: { borderRadius: GhostexUiScale.chat, overflow: 'hidden' },
});
