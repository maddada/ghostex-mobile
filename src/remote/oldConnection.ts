/**
 * The connection a computer had until the phone put a new one in its place, while answers are still on their way over it.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * On a slow link a connection can say nothing for so long that it looks dead. Closing it as soon as a new one was in use
 * threw away what was nearly there: a list, a picture, a file. So it runs on beside the new one until what was asked on it
 * is answered or has run out of time, and taking a slow connection for a dead one costs some traffic and nothing else.
 * SEE-ALSO: src/remote/linkActivity.ts (what is still asked on which connection), `putInUse` in src/remote/connection.ts.
 */

import { logAppEvent } from '../app/appLog';
import { connectionOwes, connectionSpokeAt, whenConnectionOwesNothing } from './linkActivity';

/** The longest a command or a file read over SSH may take by its own limit. */
const LONGEST_MS = 60_000;

type Old = { slot: string; end(why: string): void };
const olds = new Map<string, Old>();
const replacedListeners = new Map<string, Set<() => void>>();

/** Whether `machineId`'s connection before the one in use still runs. */
export function oldConnectionRuns(machineId: string): boolean {
  return olds.has(machineId);
}

/** Ends it now: its Easy Connect key is needed, or the computer is no longer connected at all. */
export function endOldConnection(machineId: string, why: string): string | null {
  const old = olds.get(machineId);
  old?.end(why);
  return old?.slot ?? null;
}

/**
 * `slot` is no longer `machineId`'s connection: `close` ends it once nothing asked on it is open. `spoke` runs when an
 * answer still came over it, so it was only slow. Called before the app hears of the new connection, so that whoever hears
 * it can keep what is on its way; the returned function is called after, and lets go of a connection that owes nothing.
 */
export function letOldFinish(machineId: string, slot: string, close: () => void, spoke: () => void): () => void {
  endOldConnection(machineId, 'a newer one was replaced');
  const from = Date.now();
  let stop: (() => void) | null = null;
  const end = (why: string): void => {
    if (olds.get(machineId) !== old) return;
    olds.delete(machineId);
    clearTimeout(timer);
    stop?.();
    const answered = connectionSpokeAt(slot) >= from;
    if (answered) spoke();
    logAppEvent(
      `Connection: ${machineId} old connection closed after ${Date.now() - from}ms beside the new one (${why}; ${answered ? 'it still answered' : 'it said nothing'})`,
    );
    close();
  };
  const old: Old = { slot, end };
  olds.set(machineId, old);
  const timer = setTimeout(() => end('out of time'), LONGEST_MS);
  return () => {
    if (!connectionOwes(slot)) end('nothing left open');
    else stop = whenConnectionOwesNothing(slot, () => end('nothing left open'));
    for (const listener of [...(replacedListeners.get(machineId) ?? [])]) listener();
  };
}

/**
 * Runs `read`, which only reads, and once more over the new connection when the one it was asked on is replaced: the first
 * answer counts. It fails only when neither brought one.
 */
export function readAlsoOverNew<T>(machineId: string, read: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let open = 0;
    const listeners = replacedListeners.get(machineId) ?? new Set<() => void>();
    replacedListeners.set(machineId, listeners);
    const done = (): void => {
      listeners.delete(ask);
      if (listeners.size === 0 && replacedListeners.get(machineId) === listeners) replacedListeners.delete(machineId);
    };
    function ask(): void {
      open += 1;
      read().then(
        (answer) => {
          done();
          resolve(answer);
        },
        (error: unknown) => {
          open -= 1;
          if (open > 0) return;
          done();
          reject(error);
        },
      );
    }
    listeners.add(ask);
    ask();
  });
}
