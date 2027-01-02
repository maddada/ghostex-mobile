/**
 * Brings something to where it rests, e.g. a swiped card once the finger has let go: with its animation, or at once
 * while the system asks for less motion. React Native's `Animated` doesn't follow that setting by itself (Reanimated does).
 */

import type { Animated } from 'react-native';

import { isReduceMotionOn, useReduceMotion } from './reduceMotion';

export function settle(
  value: Pick<Animated.Value, 'setValue'>,
  to: number,
  animation: () => Pick<Animated.CompositeAnimation, 'start'>,
  then?: () => void,
): void {
  if (isReduceMotionOn()) {
    value.setValue(to);
    then?.();
    return;
  }
  animation().start(then);
}

/** Always the same function, so a gesture made once may keep it. */
export function useSettle(): typeof settle {
  // Keeps the setting read while this is on screen.
  useReduceMotion();
  return settle;
}
