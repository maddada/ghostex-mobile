/**
 * The finger's part of a sideways swipe over a vertical list: which touches are a swipe at all, and where the finger is.
 * What moves with it is the caller's: one page (`HorizontalSwipe.tsx`) or the chats beside each other
 * (`chat/native/chatPager.tsx`).
 *
 * A drag more sideways than vertical (within 45 degrees of horizontal, past {@link SWIPE_ACTIVATE_SLOP}) is a swipe, on
 * the UI thread. It never starts at a screen edge, with a second finger or out of a hold.
 */

import { useMemo } from 'react';
import { GestureStateManager, usePanGesture, type PanGesture } from 'react-native-gesture-handler';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';

/** Strip at each screen edge left to the system back gesture and terminal edge zones. */
export const SWIPE_EDGE_MARGIN = 28;
/** Travel (pt) before locking direction: clear of a tap, and time for inner horizontal scrolls and row swipes. */
export const SWIPE_ACTIVATE_SLOP = 12;
const ACTIVATE_SLOP_SQ = SWIPE_ACTIVATE_SLOP * SWIPE_ACTIVATE_SLOP;
/** Travel (pt) under this counts as stationary for hold detection. */
const TAP_SLOP = 8;
/** Minimum flick speed (pt/s) and travel (pt) that switches even short of halfway. */
export const SWIPE_FLICK_VELOCITY = 450;
export const SWIPE_FLICK_MIN_DISTANCE = 24;
/** Rubber-band give (pt) and stiffness at the first/last page. */
const EDGE_GIVE = 36;
const EDGE_RESISTANCE = 0.2;

/** How a swipe ended. `drag`: how far the page went with the finger; `travel`: how far the finger went in all. */
export type SidewaysRelease = { drag: number; travel: number; velocity: number; canceled: boolean };

export type SidewaysPanConfig = {
  enabled: boolean;
  /** Edge margin (pt) where swipes never start. */
  edgeMargin: number;
  /** Press hold duration (ms) without travel that blocks swiping for this and the next touch (0 disables). */
  holdMs: number;
  windowWidth: SharedValue<number>;
  /** Worklet: whether a swipe may start at this height of the view the gesture is on. Everywhere without it. */
  startsAt?: (y: number) => boolean;
  /** Worklets, all of them. The gesture stays the same one while these do. */
  onBegin?: () => void;
  onStart: () => void;
  onDrag: (drag: number) => void;
  onRelease: (release: SidewaysRelease) => void;
};

/** How far a page gives that has none beside it on that side. */
export function edgeGive(offset: number): number {
  'worklet';
  return Math.sign(offset) * Math.min(EDGE_GIVE, Math.abs(offset) * EDGE_RESISTANCE);
}

/** Whether the finger let go in a short fast flick, which turns the page however little it went. */
export function flicked({ drag, travel, velocity, canceled }: SidewaysRelease): boolean {
  'worklet';
  return (
    !canceled &&
    Math.abs(velocity) >= SWIPE_FLICK_VELOCITY &&
    Math.abs(travel) >= SWIPE_FLICK_MIN_DISTANCE &&
    Math.sign(velocity) === Math.sign(drag)
  );
}

export function useSidewaysPan({
  enabled,
  edgeMargin,
  holdMs,
  windowWidth,
  startsAt,
  onBegin,
  onStart,
  onDrag,
  onRelease,
}: SidewaysPanConfig): PanGesture {
  const touchStartX = useSharedValue(0);
  const touchStartY = useSharedValue(0);
  const touchStartAt = useSharedValue(0);
  const touchLastX = useSharedValue(0);
  const touchTravelled = useSharedValue(false);
  const touchAfterHold = useSharedValue(false);
  const heldLast = useSharedValue(false);
  const touchDecided = useSharedValue(false);
  const activateDx = useSharedValue(0);
  const isActive = useSharedValue(false);

  // The same gesture as long as its callbacks are the same ones: every list that waits for it draws again for a new one.
  const config = useMemo<Parameters<typeof usePanGesture>[0]>(() => ({
    enabled,
    manualActivation: true,
    maxPointers: 1,
    onTouchesDown: (event) => {
      'worklet';
      if (event.numberOfTouches > 1) {
        touchDecided.value = true;
        if (!isActive.value) GestureStateManager.fail(event.handlerTag);
        return;
      }
      const touch = event.changedTouches[0] ?? event.allTouches[0];
      if (touch === undefined) return;
      const afterHold = holdMs > 0 ? heldLast.value : false;
      heldLast.value = false;
      touchStartX.value = touch.absoluteX;
      touchStartY.value = touch.absoluteY;
      touchLastX.value = touch.absoluteX;
      touchStartAt.value = Date.now();
      touchTravelled.value = false;
      touchAfterHold.value = afterHold;
      const inEdge = touch.absoluteX < edgeMargin || touch.absoluteX > windowWidth.value - edgeMargin;
      if (afterHold || inEdge || (startsAt !== undefined && !startsAt(touch.y))) {
        touchDecided.value = true;
        GestureStateManager.fail(event.handlerTag);
      } else {
        touchDecided.value = false;
      }
    },
    onTouchesMove: (event) => {
      'worklet';
      if (event.numberOfTouches > 1) {
        if (!touchDecided.value) {
          touchDecided.value = true;
          GestureStateManager.fail(event.handlerTag);
        }
        return;
      }
      const touch = event.changedTouches[0] ?? event.allTouches[0];
      if (touch === undefined) return;
      touchLastX.value = touch.absoluteX;
      const dx = touch.absoluteX - touchStartX.value;
      const dy = touch.absoluteY - touchStartY.value;
      const absDx = Math.abs(dx);
      const absDy = Math.abs(dy);
      if (holdMs > 0 && !touchTravelled.value && Date.now() - touchStartAt.value > holdMs) {
        // A hold (words may now be selected): failing ends this touch's events here, so its up never arrives to mark
        // it; mark it now, so the next touch (a selection handle's drag) is the selection's too.
        touchDecided.value = true;
        heldLast.value = true;
        GestureStateManager.fail(event.handlerTag);
        return;
      }
      if (!touchTravelled.value && (absDx > TAP_SLOP || absDy > TAP_SLOP)) {
        touchTravelled.value = true;
      }
      if (touchDecided.value) return;
      if (absDx * absDx + absDy * absDy < ACTIVATE_SLOP_SQ) return;
      touchDecided.value = true;
      if (absDx > absDy) {
        GestureStateManager.activate(event.handlerTag);
      } else {
        GestureStateManager.fail(event.handlerTag);
      }
    },
    onTouchesUp: () => {
      'worklet';
      if (holdMs > 0) {
        heldLast.value = !touchTravelled.value && Date.now() - touchStartAt.value >= holdMs;
      }
    },
    onTouchesCancel: () => {
      'worklet';
      if (holdMs > 0) {
        heldLast.value = (!touchTravelled.value && Date.now() - touchStartAt.value >= holdMs) || touchAfterHold.value;
      }
    },
    onBegin: () => {
      'worklet';
      onBegin?.();
    },
    onActivate: (event) => {
      'worklet';
      isActive.value = true;
      activateDx.value = event.translationX;
      onStart();
    },
    onUpdate: (event) => {
      'worklet';
      onDrag(event.translationX - activateDx.value);
    },
    onDeactivate: (event) => {
      'worklet';
      isActive.value = false;
      onRelease({
        drag: event.translationX - activateDx.value,
        travel: touchLastX.value - touchStartX.value,
        velocity: event.velocityX,
        canceled: event.canceled,
      });
    },
    onFinalize: () => {
      'worklet';
      isActive.value = false;
      touchDecided.value = false;
    },
  }), [
    enabled, edgeMargin, holdMs, windowWidth, startsAt, onBegin, onStart, onDrag, onRelease, touchStartX, touchStartY,
    touchStartAt, touchLastX, touchTravelled, touchAfterHold, heldLast, touchDecided, activateDx, isActive,
  ]);
  return usePanGesture(config);
}
