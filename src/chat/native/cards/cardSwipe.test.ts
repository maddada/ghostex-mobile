/** Run with `bun test src/chat/native/cards/cardSwipe.test.ts`: how a card of Catch up follows a finger. */

// @ts-expect-error -- the repo has no types for `bun:test`
import { describe, expect, test } from 'bun:test';

import { cardSwipe } from './cardSwipe';

const at = (dx: number, dy = 0) => ({ dx, dy }) as never;
const none = {} as never;

function card(does = true) {
  const did: string[] = [];
  const swipe = cardSwipe({
    follow: (dx) => did.push(`${dx}`),
    back: () => did.push('back'),
    away: (way) => {
      if (does) did.push(way);
      return does;
    },
  });
  expect(swipe.onStartShouldSetPanResponder!(none, at(0))).toBe(true);
  return { did, swipe };
}

describe('a card of Catch up under a finger', () => {
  test('takes the touch at its start, does not hold up the scrolling with it, and gives the finger away when asked', () => {
    const { swipe } = card();
    expect(swipe.onShouldBlockNativeResponder!(none, at(0))).toBe(false);
    expect(swipe.onPanResponderTerminationRequest).toBe(undefined);
  });

  test('goes where the finger went, and back when it was let go early or nothing is there', () => {
    const { did, swipe } = card();
    swipe.onPanResponderMove!(none, at(8));
    swipe.onPanResponderMove!(none, at(100, 10));
    swipe.onPanResponderRelease!(none, at(100, 10));
    expect(did).toEqual(['100', 'right']);
    const left = card();
    left.swipe.onPanResponderMove!(none, at(-95));
    left.swipe.onPanResponderRelease!(none, at(-95));
    expect(left.did).toEqual(['-95', 'left']);
    const early = card();
    early.swipe.onPanResponderMove!(none, at(60));
    early.swipe.onPanResponderRelease!(none, at(60));
    expect(early.did).toEqual(['60', 'back']);
    const nothing = card(false);
    nothing.swipe.onPanResponderMove!(none, at(120));
    nothing.swipe.onPanResponderRelease!(none, at(120));
    expect(nothing.did).toEqual(['120', 'back']);
  });

  test('a tap and a finger that scrolls do nothing', () => {
    const { did, swipe } = card();
    swipe.onPanResponderMove!(none, at(5, 3));
    swipe.onPanResponderRelease!(none, at(5, 3));
    swipe.onStartShouldSetPanResponder!(none, at(0));
    swipe.onPanResponderMove!(none, at(95, 200));
    swipe.onPanResponderRelease!(none, at(95, 200));
    swipe.onPanResponderTerminate!(none, at(95, 200));
    expect(did).toEqual([]);
  });

  test('goes back when the scroll view takes the finger from it', () => {
    const { did, swipe } = card();
    swipe.onPanResponderMove!(none, at(30));
    swipe.onPanResponderTerminate!(none, at(30, 80));
    expect(did).toEqual(['30', 'back']);
  });

  test('takes a finger over from a button only once it goes sideways', () => {
    const { swipe } = card();
    expect(swipe.onMoveShouldSetPanResponder!(none, at(10))).toBe(false);
    expect(swipe.onMoveShouldSetPanResponder!(none, at(20, 18))).toBe(false);
    expect(swipe.onMoveShouldSetPanResponder!(none, at(20, 5))).toBe(true);
    // Then it is a swipe, and the scroll view lets it be.
    expect(swipe.onShouldBlockNativeResponder!(none, at(20, 5))).toBe(true);
    swipe.onStartShouldSetPanResponder!(none, at(0));
    expect(swipe.onShouldBlockNativeResponder!(none, at(0))).toBe(false);
  });
});
