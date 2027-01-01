/**
 * Whether somebody may be waiting for something on this phone. What is only loaded ahead (`chat/rust/readAhead.ts`) leaves
 * them alone: it can't be taken back once it is on its way, and on a slow line what they asked for comes behind it.
 */

/** One wait counts for so long at most: a page that never opens would keep everything from being loaded ahead. */
const LONGEST_MS = 15_000;

let activeAt = -Infinity;
const waits = new Set<{ since: number }>();

/** A finger is on the screen, or a chat was opened: what comes next is likely something to wait for. */
export function notePersonActive(): void {
  activeAt = Date.now();
}

/** Something opens that somebody looks at. Returns its end. */
export function personStartsWaiting(): () => void {
  const wait = { since: Date.now() };
  waits.add(wait);
  return () => void waits.delete(wait);
}

/** How long it takes until the person has been quiet for `quietMs`, as far as is known now; 0 when nobody waits. */
export function personQuietIn(quietMs: number, nowMs = Date.now()): number {
  const waiting = [...waits].some(({ since }) => since <= nowMs && nowMs - since < LONGEST_MS);
  // Later than now: the phone's clock was set back since.
  return waiting ? quietMs : activeAt > nowMs ? 0 : Math.max(0, activeAt + quietMs - nowMs);
}
