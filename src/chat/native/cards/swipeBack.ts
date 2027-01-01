/**
 * iPhone's swipe back for a window that covers the screen (`PageSheet.tsx`): iOS gives a Modal none of its own.
 * Android's edge swipe is its back press and reaches the Modal's `onRequestClose`.
 */

import { useMemo, useRef } from 'react';
import { PanResponder, Platform, type PanResponderInstance } from 'react-native';

/** How far from the left edge the finger may come down. */
const EDGE = 24;
/** The finger goes sideways, not down the page. */
const STARTS_AT = 10;
/** Let go after this way, or flicked, it goes back. */
const FAR_ENOUGH = 70;
const FAST_ENOUGH = 0.5;

/** The handlers for the view that fills the window; none on Android. */
export function useSwipeBack(back: () => void): PanResponderInstance['panHandlers'] | undefined {
  const latest = useRef(back);
  latest.current = back;
  const responder = useMemo(
    () =>
      Platform.OS !== 'ios'
        ? null
        : PanResponder.create({
            onMoveShouldSetPanResponderCapture: (_event, { dx, dy, moveX, numberActiveTouches }) =>
              numberActiveTouches === 1 && moveX - dx <= EDGE && dx > STARTS_AT && dx > 2 * Math.abs(dy),
            onPanResponderTerminationRequest: () => false,
            onPanResponderRelease: (_event, { dx, vx }) => {
              if (dx > FAR_ENOUGH || (dx > STARTS_AT && vx > FAST_ENOUGH)) latest.current();
            },
          }),
    [],
  );
  return responder?.panHandlers;
}
