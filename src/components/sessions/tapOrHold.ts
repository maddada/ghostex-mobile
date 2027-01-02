/**
 * A chat's row opens with a tap and shows its menu when it is held, also while Android stands still.
 *
 * CDXC:Sessions 2027-01-02 WHY: React Native takes a touch for a long one when its timer runs out before it hears that the
 * finger left, and Android's main thread is what tells it. Right after the app's start that thread stood still for more
 * than half a second (the chat core's page loads), and a short tap on a chat opened its menu. So once the timer has run
 * out, the main thread is waited for, and the touch's own times, which Android notes itself, say which of the two it was.
 * The menu comes a frame later for it.
 */

import { useRef } from 'react';
import { Platform, type GestureResponderEvent, type PressableProps } from 'react-native';
import { runOnJS, runOnUI } from 'react-native-reanimated';

/** As long as a touch lasts before React Native calls it a long one. */
const HOLD_MS = 500;

/** A finger that went this far (dp) in less time didn't tap: the list can't scroll, or hasn't taken the touch over yet. */
const TAP_REACH = 20;

/** The finger on a row: which one, where and since when by Android's clock, and whether its timer has run out. */
export type RowTouch = { finger: unknown; at: number; x: number; y: number; timerOut: boolean };

/** Calls `then` once the main thread has passed on the touches that waited for it. */
function afterMainThread(then: () => void): void {
  runOnUI(() => {
    'worklet';
    requestAnimationFrame(() => {
      runOnJS(then)();
    });
  })();
}

type Handlers = Required<
  Pick<PressableProps, 'onPress' | 'onLongPress' | 'onTouchStart' | 'onTouchEnd' | 'onTouchCancel'>
>;

/** `touch` outlives a drawing of the row. */
export function tapOrHold(
  touch: { current: RowTouch | null },
  tap: () => void,
  hold: () => void,
  mainThread = afterMainThread,
): Handlers {
  return {
    onPress: tap,
    onLongPress: () => {
      const { current } = touch;
      // A screen reader, for example: no finger on the row.
      if (Platform.OS !== 'android' || current === null) return hold();
      current.timerOut = true;
      mainThread(() => {
        // Gone when the finger left meanwhile, or the list began to scroll.
        if (touch.current !== current) return;
        current.timerOut = false;
        hold();
      });
    },
    onTouchStart: ({ nativeEvent }: GestureResponderEvent) => {
      if (nativeEvent.touches.length > 1) return;
      const { identifier: finger, timestamp: at, pageX: x, pageY: y } = nativeEvent;
      touch.current = { finger, at, x, y, timerOut: false };
    },
    onTouchEnd: ({ nativeEvent }: GestureResponderEvent) => {
      const { current } = touch;
      if (current === null || nativeEvent.identifier !== current.finger) return;
      touch.current = null;
      // React Native itself tells a tap from a long touch as long as its timer runs.
      if (!current.timerOut) return;
      if (nativeEvent.timestamp - current.at >= HOLD_MS) hold();
      else if (Math.hypot(nativeEvent.pageX - current.x, nativeEvent.pageY - current.y) <= TAP_REACH) tap();
    },
    onTouchCancel: () => {
      touch.current = null;
    },
  };
}

/** The props of a row's `Pressable`. */
export function useTapOrHold(tap: () => void, hold: () => void): Handlers {
  return tapOrHold(useRef<RowTouch | null>(null), tap, hold);
}
