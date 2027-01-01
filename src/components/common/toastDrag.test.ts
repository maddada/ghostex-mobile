/** Run with `bun test src/components/common/toastDrag.test.ts`: how a notice follows a finger. */

// @ts-expect-error -- the repo has no types for `bun:test`
import { describe, expect, test } from 'bun:test';

import { toastDrag } from './toastDrag';

const at = (dx: number, dy = 0, vx = 0, vy = 0) => ({ dx, dy, vx, vy }) as never;
const none = {} as never;

function card() {
  const did: string[] = [];
  let away = false;
  const drag = toastDrag({
    isAway: () => away,
    taken: () => did.push('taken'),
    follow: ({ dx, dy }) => did.push(`${dx},${dy}`),
    back: () => did.push('back'),
    away: ({ sideways }) => {
      away = true;
      did.push(sideways ? 'away sideways' : 'away down');
    },
  });
  return { did, drag };
}

describe('a notice under a finger', () => {
  test('takes the touch at its start: a Modal around it would, and then nothing in it is asked again', () => {
    const { did, drag } = card();
    expect(drag.onStartShouldSetPanResponder!(none, at(0))).toBe(true);
    drag.onPanResponderGrant!(none, at(0));
    expect(did).toEqual([]);
    drag.onPanResponderMove!(none, at(6));
    expect(did).toEqual([]);
    drag.onPanResponderMove!(none, at(90, 4));
    drag.onPanResponderRelease!(none, at(90, 4));
    expect(did).toEqual(['taken', '90,0', 'away sideways']);
    expect(drag.onStartShouldSetPanResponder!(none, at(0))).toBe(false);
  });

  test('a tap moves and holds nothing', () => {
    const { did, drag } = card();
    drag.onStartShouldSetPanResponder!(none, at(0));
    drag.onPanResponderGrant!(none, at(0));
    drag.onPanResponderRelease!(none, at(3, 2, 2));
    expect(did).toEqual([]);
  });

  test('comes back when let go early or taken away, and leaves with a flick or downwards, never upwards', () => {
    const swipe = (dx: number, dy: number, vx = 0, vy = 0, end: 'onPanResponderRelease' | 'onPanResponderTerminate' = 'onPanResponderRelease') => {
      const { did, drag } = card();
      drag.onStartShouldSetPanResponder!(none, at(0));
      drag.onPanResponderGrant!(none, at(0));
      drag.onPanResponderMove!(none, at(dx, dy));
      drag[end]!(none, at(dx, dy, vx, vy));
      return did.at(-1);
    };
    expect(swipe(40, 0)).toBe('back');
    expect(swipe(-40, 0, -0.6)).toBe('away sideways');
    expect(swipe(40, 0, -0.6)).toBe('back');
    expect(swipe(5, 40)).toBe('away down');
    expect(swipe(0, -80)).toBe(undefined);
    expect(swipe(120, 0, 1, 0, 'onPanResponderTerminate')).toBe('back');
  });

  test('takes a finger over from its Undo button only once it moves', () => {
    const { did, drag } = card();
    expect(drag.onMoveShouldSetPanResponderCapture!(none, at(4))).toBe(false);
    expect(drag.onMoveShouldSetPanResponderCapture!(none, at(14))).toBe(true);
    drag.onPanResponderGrant!(none, at(0));
    expect(did).toEqual(['taken']);
  });
});
