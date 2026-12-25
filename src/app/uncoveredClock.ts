/**
 * Since when nothing has covered the app's screens, for what counts only while they are in sight (`AnswerGuard.tsx`).
 * They come in sight when the app is active again (`foregroundClock.ts`) and when a sheet over them has closed
 * (`autoApplyGuard.ts`). On `performance.now`, an elapsed-time clock, so a change of the device's clock does not move it.
 */

let since = -Infinity;

/** The app went to the background. */
export function noteCovered(): void {
  since = Infinity;
}

export function noteUncovered(): void {
  since = performance.now();
}

/** `Infinity` while the app is in the background, `-Infinity` when nothing has covered it yet. */
export function uncoveredSince(): number {
  return since;
}
