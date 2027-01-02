/** Where the chats of `chatPager.tsx` stand, kept free of React Native so `bun test` reaches it. */

/** From `top` to `bottom`, counted from the chat's own upper edge. */
export type SwipeArea = { top: number; bottom: number };

/** How long the rest of a swipe takes at most, and at least however fast the finger was. */
const LONGEST_MS = 260;
const SHORTEST_MS = 120;
/** A sheet nobody sees stands this many widths away: no touch reaches it. */
const AWAY = 3;

/**
 * Where the chat of tab `key` stands. In front: at `shift`. Beside it while the two move: a width further on its side.
 * Any other, and both neighbours while nothing moves: out of the window and not drawn.
 */
export function sheetPlace(
  key: string,
  front: string | null,
  shift: number,
  width: number,
  keys: readonly string[],
): { x: number; shown: boolean } {
  'worklet';
  if (key === front) return { x: shift, shown: true };
  if (shift !== 0 && front !== null) {
    const side = shift < 0 ? 1 : -1;
    if (keys[keys.indexOf(front) + side] === key) return { x: shift + side * width, shown: true };
  }
  return { x: AWAY * width, shown: false };
}

/** Which place of the strip the selected pill stands on, between two of them while the chats move. */
export function pillPlace(front: string | null, shift: number, width: number, keys: readonly string[]): number {
  'worklet';
  const at = keys.indexOf(front ?? '');
  return at < 0 || width <= 0 ? at : Math.min(keys.length - 1, Math.max(0, at - shift / width));
}

/**
 * How long the chat takes for the `left` points it still has to go, when the finger let go at `velocity` (points a
 * second). The easing starts at three times its average speed, so this goes on as fast as the finger was.
 */
export function arrivalMs(left: number, velocity: number): number {
  'worklet';
  const speed = Math.abs(velocity);
  const ms = speed > 0 ? (3000 * Math.max(0, left)) / speed : LONGEST_MS;
  return Math.min(LONGEST_MS, Math.max(SHORTEST_MS, ms));
}
