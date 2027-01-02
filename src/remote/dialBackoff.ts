/**
 * How long the phone waits before dialling a computer that did not answer its last dials again.
 *
 * CDXC:RemoteMachines 2026-11-14 WHY:
 * Nothing used to back off from a computer that does not answer (asleep, off, out of reach): the Sessions poll dialled
 * it every 5 s, the reconnect ladder every 30 s and the chat link every 2 s. On an iPhone, Tailscale (iOS issue
 * tailscale#21773) runs out of WireGuard buffers when an app keeps retrying a TCP connect to an offline peer about
 * every 10 s, and then stalls every peer, the healthy computers included, for about 100 s. So after two dials that got
 * no answer (unreachable, timed out, refused), `ensureConnected` stops dialling that computer for 30 s, then 1, 2, 4
 * and 5 minutes from then on, and answers its callers at once with the last failure. What the person does on purpose
 * dials at once and starts the count again: Retry, opening a terminal, adding a project, sending a file, opening a
 * web preview link; so do coming back to the front, a network change, pairing the entry again and any connect that
 * worked. Auth and host-key failures keep their own stop; a check or a command failing on a live connection is never
 * a dial failure. A dial that failed at once (no network on the phone for a moment, a server just restarting) does not
 * count during the first `QUICK_RETRIES_MS`: those are tried again within a second or two, and only a computer that lets
 * its dials run out, or goes on refusing them, waits (2026-12-30). One exception: an upload from the iPhone that would end before the wait does dials once inside it,
 * and only while at least 20 s of the wait are left.
 * SEE-ALSO: src/remote/connection.ts (`ensureConnected`), src/inventory/store.ts (`refreshAll` skips a computer
 * inside its wait), src/app/autoReconnect.ts (the ladder waits for its end, `noteSomeoneWaits`), src/remote/posixUpload.ts (the dial inside
 * the wait, `DIAL_RUNS_MS`).
 */

import { Platform } from 'react-native';

import { logAppEvent } from '../app/appLog';

/** Unanswered dials that start the wait: the first is retried as today, the second starts the 30 s wait. */
const QUICK_FAILURES = 2;
/** A dial that failed sooner than this got its answer at once: no computer kept it waiting. */
const AT_ONCE_MS = 2_000;
/** How long after the first failure such dials do not count. */
const QUICK_RETRIES_MS = 15_000;
/** The wait after each further failure; the last one repeats. */
export const DIAL_BACKOFF_STEPS_MS = [30_000, 60_000, 120_000, 240_000, 300_000];

/**
 * How long after a failed dial the next one goes out while someone looks at an open chat of the computer that is cut off.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * A way that comes back by itself (a router, the computer's own line, a tunnel on the way) gives the phone no sign, and only
 * a dial finds it. With the waits above, somebody in front of "Reconnecting…" went on looking at it for up to 30 s after
 * the computer could be reached again (15.2 network lab, case 18r). A dial that is under way finds it within a second or two.
 * Only in front, and for `SOMEONE_WAITS_MS` at most. An iPhone still leaves Tailscale its waits, for the reason above.
 */
const WAITED_FOR_PAUSE_MS = 2_000;
/** The same for an iPhone that reaches the computer over Tailscale alone: with the 20 s of a dial, one every 30 s. */
const WAITED_FOR_TAILSCALE_PAUSE_MS = 10_000;
/** A computer still gone after this long is not back in the next seconds either. */
const SOMEONE_WAITS_MS = 10 * 60_000;

/** Native connect codes that mean the computer did not answer at all. */
const UNANSWERED_CODES: ReadonlySet<string> = new Set(['E_UNREACHABLE', 'E_TIMEOUT', 'E_REFUSED']);

type Backoff = {
  /** When the first of these failures was. */
  since: number;
  failures: number;
  /** When the next dial may go out (0 while the quick retries last). */
  until: number;
  /** When the last dial failed. */
  failedAt: number;
  /** Tailscale on an iPhone is the only way there. */
  onlyTailscale: boolean;
  code: string;
  message: string;
};

const backoffs = new Map<string, Backoff>();
/** Since when someone looks at an open chat of the computer that is cut off. */
const waitedForSince = new Map<string, number>();

/** Someone looks at an open chat of `machineId` that is cut off: the pauses between its dials stay short. */
export function noteSomeoneWaits(machineId: string, now = Date.now()): void {
  if (!waitedForSince.has(machineId)) waitedForSince.set(machineId, now);
}

/** Nobody does any more: it is connected, the app left the front, or the person disconnected it. */
export function noteNobodyWaits(machineId?: string): void {
  if (machineId === undefined) waitedForSince.clear();
  else waitedForSince.delete(machineId);
}

export function someoneWaits(machineId: string, now = Date.now()): boolean {
  const since = waitedForSince.get(machineId);
  return since !== undefined && now - since < SOMEONE_WAITS_MS;
}

/** The native code of a failed connect when it means the computer did not answer, else null. */
export function unansweredDialCode(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && UNANSWERED_CODES.has(code) ? code : null;
}

/**
 * A dial to `machineId` got no answer; `note` ends the log line ("; Tailscale off on this phone"). One that left Tailscale
 * out (`tailscaleRests`) does not make Tailscale's wait longer.
 */
export function noteDialFailure(
  machineId: string,
  code: string,
  message: string,
  note = '',
  elapsedMs = Number.POSITIVE_INFINITY,
  now = Date.now(),
  { onlyTailscale = false, tailscaleLeftOut = false } = {},
): void {
  const before = backoffs.get(machineId);
  if (tailscaleLeftOut && before !== undefined) {
    backoffs.set(machineId, { ...before, failedAt: now, code, message });
    return;
  }
  const since = before?.since ?? now;
  const counts = elapsedMs >= AT_ONCE_MS || now - since >= QUICK_RETRIES_MS;
  const failures = (before?.failures ?? 0) + (counts ? 1 : 0);
  const step = failures - QUICK_FAILURES; // 0 at the second failure
  const wait = step < 0 ? 0 : DIAL_BACKOFF_STEPS_MS[Math.min(step, DIAL_BACKOFF_STEPS_MS.length - 1)]!;
  backoffs.set(machineId, { since, failures, until: wait === 0 ? 0 : now + wait, failedAt: now, onlyTailscale, code, message });
  if (wait > 0) {
    logAppEvent(
      `Connection: ${machineId} did not answer ${failures} dials (${code}${note}); next dial in ${Math.round(dialWaitMs(machineId, now) / 1000)} s`,
    );
  }
}

/** A dial to `machineId` connected. */
export function noteDialSuccess(machineId: string): void {
  backoffs.delete(machineId);
  noteNobodyWaits(machineId);
}

/** Lets the next dial to `machineId` go out at once and starts the count again. */
export function clearDialBackoff(machineId: string, why: string): void {
  const backoff = backoffs.get(machineId);
  if (backoff === undefined) return;
  backoffs.delete(machineId);
  if (backoff.until > Date.now()) logAppEvent(`Connection: ${machineId} may dial again now (${why})`);
}

/** How long until `machineId` may be dialled again (0 when it may now). */
export function dialWaitMs(machineId: string, now = Date.now()): number {
  const backoff = backoffs.get(machineId);
  if (backoff === undefined) return 0;
  const pause = backoff.onlyTailscale ? WAITED_FOR_TAILSCALE_PAUSE_MS : WAITED_FOR_PAUSE_MS;
  const until = someoneWaits(machineId, now) ? Math.min(backoff.until, backoff.failedAt + pause) : backoff.until;
  return Math.max(0, until - now);
}

/** Whether a dial that goes out only because someone waits leaves Tailscale alone: on an iPhone, until its own wait is over. */
export function tailscaleRests(machineId: string, now = Date.now()): boolean {
  return Platform.OS === 'ios' && someoneWaits(machineId, now) && (backoffs.get(machineId)?.until ?? 0) > now;
}

/** The error a caller gets while `machineId` waits: the last dial's own failure, so it reads as it did. */
export function dialWaitError(machineId: string): Error | null {
  const backoff = backoffs.get(machineId);
  if (backoff === undefined || dialWaitMs(machineId) === 0) return null;
  return Object.assign(new Error(backoff.message), { code: backoff.code });
}
