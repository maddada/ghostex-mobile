/**
 * How a notice's card follows a finger (`ToastSurface.tsx`): sideways or down, away past a distance or with a flick, else
 * back to its place. What `PanResponder.create` takes.
 *
 * CDXC:Toast 2026-12-31 WHY: React Native's Modal takes every touch at its start that nothing in it takes, and from then
 * on nothing in it is asked again. A card that only asked once the finger moved could not be swiped away in a sheet. So
 * it takes the touch itself; until the finger has moved it is a tap, which moves and holds nothing. A button in the card
 * is asked first and keeps its taps.
 */

import type { PanResponderCallbacks } from 'react-native';

/** How far a finger moves before the card follows it, how far it takes the card away, and the flick (pt per ms) that does. */
const DRAG_SLOP = 10;
const AWAY_DISTANCE = 64;
const DOWN_DISTANCE = 28;
const FLICK = 0.45;

type Way = { dx: number; dy: number };

export type ToastDragMoves = {
  /** Whether it is on its way out already: then no finger takes it any more. */
  isAway: () => boolean;
  /** The finger has it: its time stands still. */
  taken: () => void;
  follow: (to: Way) => void;
  /** Let go too early. */
  back: () => void;
  away: (way: Way & { sideways: boolean }) => void;
};

export function toastDrag({ isAway, taken, follow, back, away }: ToastDragMoves): PanResponderCallbacks {
  let follows = false;
  const moved = ({ dx, dy }: Way): boolean => Math.abs(dx) > DRAG_SLOP || dy > DRAG_SLOP;
  // From a button in it, only once the finger moves.
  const takesOver = (gesture: Way): boolean => {
    follows = !isAway() && moved(gesture);
    return follows;
  };
  return {
    onStartShouldSetPanResponder: () => {
      follows = false;
      return !isAway();
    },
    onMoveShouldSetPanResponder: (_, gesture) => takesOver(gesture),
    onMoveShouldSetPanResponderCapture: (_, gesture) => takesOver(gesture),
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      if (follows) taken();
    },
    onPanResponderMove: (_, { dx, dy }) => {
      if (!follows) {
        if (!moved({ dx, dy })) return;
        follows = true;
        taken();
      }
      // One way at a time: whichever the finger moved further.
      const sideways = Math.abs(dx) >= dy;
      follow({ dx: sideways ? dx : 0, dy: sideways ? 0 : Math.max(0, dy) });
    },
    onPanResponderRelease: (_, { dx, dy, vx, vy }) => {
      if (!follows) return;
      follows = false;
      const sideways = Math.abs(dx) >= dy;
      const leaves = sideways
        ? Math.abs(dx) > AWAY_DISTANCE || (Math.abs(vx) > FLICK && vx * dx > 0)
        : dy > DOWN_DISTANCE || vy > FLICK;
      if (leaves) away({ dx, dy, sideways });
      else back();
    },
    onPanResponderTerminate: () => {
      if (!follows) return;
      follows = false;
      back();
    },
  };
}
