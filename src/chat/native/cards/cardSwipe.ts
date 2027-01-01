/**
 * A card of Catch up that is swiped sideways (`InboxCatchUp.tsx`, `StatusCard`), in the scroll view that scrolls a long
 * one. What `PanResponder.create` takes.
 *
 * CDXC:Inbox 2026-12-31 WHY: React Native's Modal takes every touch at its start that nothing in it takes, and from then
 * on nothing in it is asked again: the card said "Swipe to go on" and never got a finger. So it takes the touch itself.
 * A touch that only began never holds up the scrolling around it, which takes the finger from the card as soon as it
 * scrolls, and the card follows only once the finger went sideways. Taken over from words or a button in it by then, the
 * finger is the card's: a thumb is never quite straight. A button is asked first and keeps its taps.
 */

import type { PanResponderCallbacks } from 'react-native';

/** How far a finger goes sideways before the card follows it, and how much further than up or down. */
const SLOP = 12;
const SIDEWAYS = 1.4;
/** How far it takes the card away. */
const SWIPE_AT = 90;

type Way = { dx: number; dy: number };

export type CardSwipeMoves = {
  follow: (dx: number) => void;
  back: () => void;
  /** Swiped far enough: whether that way does something; else it goes back. */
  away: (way: 'left' | 'right', dx: number) => boolean;
};

export function cardSwipe({ follow, back, away }: CardSwipeMoves): PanResponderCallbacks {
  let follows = false;
  const sideways = ({ dx, dy }: Way): boolean => Math.abs(dx) > SLOP && Math.abs(dx) > Math.abs(dy) * SIDEWAYS;
  return {
    onStartShouldSetPanResponder: () => {
      follows = false;
      return true;
    },
    // From a button in it, only once the finger goes sideways.
    onMoveShouldSetPanResponder: (_, gesture) => {
      follows = sideways(gesture);
      return follows;
    },
    onShouldBlockNativeResponder: () => follows,
    onPanResponderMove: (_, gesture) => {
      if (!follows && !sideways(gesture)) return;
      follows = true;
      follow(gesture.dx);
    },
    onPanResponderRelease: (_, { dx }) => {
      if (!follows) return;
      follows = false;
      if (Math.abs(dx) < SWIPE_AT || !away(dx > 0 ? 'right' : 'left', dx)) back();
    },
    onPanResponderTerminate: () => {
      if (!follows) return;
      follows = false;
      back();
    },
  };
}
