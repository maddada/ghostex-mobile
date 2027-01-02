/** How far Android's keyboard covers the window at this moment, without React (`keyboardFollow.tsx`). */

/** Reanimated's `KeyboardState`. */
export const KEYBOARD_UNKNOWN = 0;
export const KEYBOARD_OPENING = 1;
export const KEYBOARD_CLOSED = 4;

/**
 * `height` counts while the system moves the keyboard and after. `reported` is what React Native reports once the
 * keyboard has come, or until it has gone: it stands in where no movement was seen (`seen`), as for a screen that opens
 * with the keyboard up, or with the system's animations off.
 */
export function keyboardCover(state: number, height: number, seen: boolean, reported: number): number {
  'worklet';
  if (state === KEYBOARD_UNKNOWN) return reported;
  if (state === KEYBOARD_CLOSED) return seen ? 0 : reported;
  return Math.max(0, height);
}

/** The room under something that stands on the keyboard, on what takes the keyboard's place (`standsOn`), or at its rest. */
export function roomUnder(cover: number, gap: number, rest: number, standsOn: number): number {
  'worklet';
  return Math.max(rest, cover > 0 ? cover + gap : 0, standsOn > 0 ? standsOn + gap : 0);
}
