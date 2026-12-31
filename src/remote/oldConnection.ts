/**
 * The connection a computer had until the phone put a new one in its place, while answers are still on their way over it.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * On a slow link a connection can say nothing for so long that it looks dead. Closing it as soon as a new one was in use
 * threw away what was nearly there: a list, a picture, a file. So it runs on beside the new one until what was asked on it
 * is answered or has run out of time, and taking a slow connection for a dead one costs some traffic and nothing else.
 * SEE-ALSO: src/remote/linkActivity.ts (what is still asked on which connection), `putInUse` in src/remote/connection.ts.
 */

import { GhostexNative } from '../../modules/ghostex-native/src';
import { currentSlot, slotId } from '../../modules/ghostex-native/src/connectionSlots';
import { logAppEvent } from '../app/appLog';
import {
  connectionOwes,
  connectionPieceAt,
  connectionSends,
  connectionSpokeAt,
  onLinkProgress,
  whenConnectionOwesNothing,
} from './linkActivity';
import { hasNetFeature } from './netFeatures';
import { measureLink } from './routeProof';

/** What is asked has its own limit, an upload's is the longest; this is only for what never settles. */
const LONGEST_MS = 10 * 60_000;
/** How many run on beside the one in use; a further change ends the oldest. */
const MOST = 2;

type Old = {
  slot: string;
  end(why: string): void;
  /** When it last answered, or was replaced. */
  wordAt: number;
  /** Resolves once it brings nothing, or ended. */
  silent: Promise<void>;
  /** When it had brought nothing in all the time it can need, while the new one carried what was measured with. */
  timeUpAt: number | null;
  /** The phone is on yet another network and needs its Easy Connect key. */
  keyNeeded: boolean;
};
export type Finish = {
  /** The new one has carried an answer. */
  proven: boolean;
  /** This one opens nothing new, so not answering a question says nothing about what runs on it. */
  stuck: boolean;
  /** Both go over Tailscale, or both over Easy Connect. */
  sameWay: boolean;
};
/** By computer, the oldest first. */
const olds = new Map<string, Old[]>();
const replacedListeners = new Map<string, Set<() => void>>();

const changeListeners = new Set<(machineId: string, old: string) => void>();

/**
 * Hears that a new connection took the place of `machineId`'s one, which runs on for what it still owes: what lives as long
 * as a connection does moves to the new one now.
 */
export function onConnectionReplaced(listener: (machineId: string, old: string) => void): void {
  changeListeners.add(listener);
}

/** How many of `machineId`'s connections before the one in use still run. */
export function oldConnections(machineId: string): number {
  return olds.get(machineId)?.length ?? 0;
}

export function oldConnectionRuns(machineId: string): boolean {
  return olds.has(machineId);
}

const goneListeners = new Map<string, Set<() => void>>();

/** Runs `then` once no connection before the one in use runs any more: at once when none does. */
export function whenOldGone(machineId: string, then: () => void): void {
  if (!olds.has(machineId)) {
    then();
    return;
  }
  const waiting = goneListeners.get(machineId) ?? new Set<() => void>();
  goneListeners.set(machineId, waiting.add(then));
}

/**
 * Ends them now: an Easy Connect key is needed, or the computer is no longer connected at all. `onlySilent` spares one that
 * answered not long ago. Returns the slots of those that ended.
 */
export function endOldConnections(machineId: string, why: string, onlySilent = false): string[] {
  const running = (olds.get(machineId) ?? []).filter(
    ({ slot, wordAt }) => !onlySilent || Math.max(wordAt, connectionSpokeAt(slot)) < Date.now() - MAX_ASK_MS,
  );
  for (const old of running) old.end(why);
  return running.map(({ slot }) => slot);
}

const lastWord = ({ slot }: Old): number => Math.max(connectionSpokeAt(slot), connectionPieceAt(slot));

/** Ends `old` if its key is needed, its time is up and it still brought nothing. */
function endForKey(old: Old): void {
  if (!old.keyNeeded || old.timeUpAt === null || lastWord(old) >= old.timeUpAt) return;
  old.end('it brought nothing, and its Easy Connect key is needed on another network');
}

/**
 * The phone is on yet another network and needs an Easy Connect key: those whose time is up without a word end, now or as
 * soon as it is, also when the one in use can no longer be asked. Returns the slots of those that ended, and how to stop.
 */
export function needOldKeys(machineId: string): { ended: string[]; stop: () => void } {
  const running = [...(olds.get(machineId) ?? [])];
  for (const old of running) {
    old.keyNeeded = true;
    endForKey(old);
  }
  const ended = running.filter((old) => olds.get(machineId)?.includes(old) !== true).map(({ slot }) => slot);
  return { ended, stop: () => running.forEach((old) => (old.keyNeeded = false)) };
}

/**
 * `slot` is no longer `machineId`'s connection: `close` ends it once the new one has carried an answer
 * and nothing asked on this one is open. `spoke` runs when an answer still came over it, so it was only slow. Called before
 * the app hears of the new connection, so that whoever hears it can keep what is on its way; the returned function is called
 * after.
 */
export function letOldFinish(
  machineId: string,
  slot: string,
  close: () => void,
  spoke: () => void,
  finish: Finish = { proven: true, stuck: false, sameWay: true },
): () => void {
  const before = olds.get(machineId) ?? [];
  if (before.length >= MOST) before[0]!.end('too many');
  const from = Date.now();
  const stops: (() => void)[] = [];
  let fellSilent!: () => void;
  const silent = new Promise<void>((resolve) => (fellSilent = resolve));
  const end = (why: string): void => {
    const running = olds.get(machineId) ?? [];
    if (!running.includes(old)) return;
    const others = running.filter((one) => one !== old);
    if (others.length > 0) olds.set(machineId, others);
    else olds.delete(machineId);
    for (const stop of stops) stop();
    fellSilent();
    const answered = connectionSpokeAt(slot) >= from;
    if (answered) spoke();
    logAppEvent(
      `Connection: ${machineId} old connection closed after ${Date.now() - from}ms beside the new one (${why}; ${answered ? 'it still answered' : 'it said nothing'})`,
    );
    close();
    if (others.length > 0) return;
    const waiting = goneListeners.get(machineId);
    goneListeners.delete(machineId);
    waiting?.forEach((then) => then());
  };
  const old: Old = { slot, end, wordAt: from, silent, timeUpAt: null, keyNeeded: false };
  olds.set(machineId, [...(olds.get(machineId) ?? []), old]);
  const limit = setTimeout(() => end('out of time'), LONGEST_MS);
  stops.push(() => clearTimeout(limit));
  const endOnceDone = (): void => {
    if (!connectionOwes(slot)) end('nothing left open');
    else stops.push(whenConnectionOwesNothing(slot, () => end('nothing left open')));
  };
  return () => {
    for (const listener of changeListeners) listener(machineId, slot);
    if (connectionOwes(slot)) void watchOld(machineId, old, fellSilent, finish);
    if (finish.proven) endOnceDone();
    else {
      let done = false;
      const answered = (): void => {
        if (done) return;
        done = true;
        if (olds.get(machineId)?.includes(old) === true) endOnceDone();
      };
      const late = setTimeout(answered, PROOF_LONGEST_MS);
      stops.push(onLinkProgress(machineId, answered), () => clearTimeout(late));
    }
    for (const listener of [...(replacedListeners.get(machineId) ?? [])]) listener();
  };
}

/** How long the new connection has for its first answer; nothing may have been asked on it. */
const PROOF_LONGEST_MS = 15_000;
const LOOK_MS = 500;
/** Where the app build sees the bytes: this long without one, and what is still owed is asked over the new one as well. */
const SILENT_MS = 2_000;
/** This long without a byte, through three resends of what a poor network lost, and it is dead. */
const DEAD_MS = 10_000;
/**
 * Other app builds ask the old connection something small. Measured with OpenSSH on 2026-12-31: behind a large download
 * that answer waits for about 750 KB, 4 s at 2 Mbit/s and 15 s at 400 kbit/s, so for about six times what `measureLink`
 * fetches over the new one. Twice that without a word, and it is dead.
 */
const QUEUED_PARTS = 6;
const MIN_ASK_MS = 1_000;
const MAX_ASK_MS = 30_000;
const UNMEASURED_ASK_MS = 15_000;
const MIN_DEAD_MS = 3_000;
const LONGEST_ASK_MS = 3 * 60_000;
/** A picture's pieces come at least this often, also at 100 kbit/s shared by two connections: SSH hands over 32 KB at a time. */
const PIECES_MS = 6_000;

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

/**
 * Watches the old connection while something is owed on it: `silent` once it brings nothing, and its end once it had all
 * the time it can need to say something while the new one still carries answers, so that what waits on a dead one fails
 * there and can be asked again.
 */
async function watchOld(machineId: string, old: Old, silent: () => void, { stuck, sameWay }: Finish): Promise<void> {
  const runs = (): boolean => olds.get(machineId)?.includes(old) === true;
  // An upload holds up the question itself, and has its own limit.
  const mayBeDead = (): boolean => !stuck && !connectionSends(old.slot);
  if (hasNetFeature('linkPing')) return watchBytes(machineId, old, silent, runs, mayBeDead);
  let fetched: Promise<number | null> | null = null;
  while (runs()) {
    const askedAt = Date.now();
    // Its pieces are seen to arrive: no question, and no measuring on the line they share.
    if (askedAt - connectionPieceAt(old.slot) < PIECES_MS) {
      old.wordAt = askedAt;
      await pause(LOOK_MS);
      continue;
    }
    fetched ??= measureLink(currentSlot(machineId));
    const measured = fetched;
    const answer = GhostexNative.exec(slotId(old.slot), 'echo x', LONGEST_ASK_MS).then(
      () => true,
      (error: unknown) => {
        if ((error as { code?: unknown } | null)?.code === 'E_NOT_CONNECTED') old.end('it ended');
        return false;
      },
    );
    const within = (ms: number): Promise<boolean> =>
      Promise.race([
        answer.then((came) => came || pause(askedAt + ms - Date.now()).then(() => false)),
        pause(askedAt + ms - Date.now()).then(() => false),
      ]);
    const ms = await Promise.race([measured, answer.then((came) => (came ? 0 : measured))]);
    if (!runs()) return;
    const queued = ms === null ? UNMEASURED_ASK_MS : ms * QUEUED_PARTS;
    if (!(await within(Math.min(MAX_ASK_MS, Math.max(MIN_ASK_MS, queued))))) {
      if (connectionSpokeAt(old.slot) >= askedAt) continue;
      silent();
      // How fast another way is says nothing about this one, nor does a line nobody could measure: what waits has its own limit.
      if (ms === null || !sameWay) {
        if (!(await answer)) return;
      } else {
        let limit = Math.max(MIN_DEAD_MS, 2 * queued);
        while (!(await within(limit))) {
          if (!runs()) return;
          old.timeUpAt = mayBeDead() && lastWord(old) < askedAt ? Date.now() : null;
          endForKey(old);
          if (!runs()) return;
          // The line may have become slower meanwhile, or carry nothing at all for now.
          const again = await measureLink(currentSlot(machineId));
          const waited = Date.now() - askedAt;
          limit = again === null ? waited + LOOK_MS : 2 * QUEUED_PARTS * again;
          if (limit > waited) continue;
          if (runs() && mayBeDead() && connectionSpokeAt(old.slot) < askedAt) old.end('it answered nothing in time');
          return;
        }
      }
    }
    old.wordAt = Date.now();
    old.timeUpAt = null;
    await pause(LOOK_MS);
  }
}

/** The same where the app build sees the bytes that come in. */
async function watchBytes(
  machineId: string,
  old: Old,
  silent: () => void,
  runs: () => boolean,
  mayBeDead: () => boolean,
): Promise<void> {
  const silentMs = async (): Promise<number | null> =>
    (await GhostexNative.linkStats?.(slotId(old.slot)).catch(() => null))?.silentMs ?? null;
  /** Since when it has been asked for a byte: one with nothing to say is silent as well. */
  let askedAt: number | null = null;
  while (runs()) {
    const ms = await silentMs();
    if (ms === null) {
      if (!(await GhostexNative.isConnected(slotId(old.slot)).catch(() => true))) old.end('it ended');
      return silent();
    }
    if (ms < SILENT_MS) old.wordAt = Date.now();
    else {
      silent();
      if (askedAt === null) {
        askedAt = Date.now();
        void GhostexNative.pingConnection?.(slotId(old.slot), LONGEST_ASK_MS).then(
          () => (askedAt = null),
          () => undefined,
        );
      }
    }
    if (askedAt !== null && Math.min(ms, Date.now() - askedAt) >= DEAD_MS && mayBeDead()) {
      const carries = await (GhostexNative.pingConnection?.(slotId(currentSlot(machineId)), DEAD_MS) ?? Promise.reject()).then(
        () => true,
        () => false,
      );
      if (carries && runs() && mayBeDead() && ((await silentMs()) ?? DEAD_MS) >= DEAD_MS) return old.end('no byte came in');
    }
    await pause(LOOK_MS);
  }
}

/**
 * Resolves when what `machineId`'s old connection still owes should be asked over the new one as well. An app build that
 * can't see its bytes asks at once for an answer, which is worth asking twice, and for a `file` once the old one is silent.
 */
async function worthAskingAgain(machineId: string, file: boolean): Promise<void> {
  if (file || hasNetFeature('linkPing')) await olds.get(machineId)?.at(-1)?.silent;
}

/**
 * Runs `read`, which only reads, and once more over the new connection when the one it was asked on is replaced. The first
 * `usable` answer counts; `overOld` says that the connection it came over is no longer the one in use. Where none is
 * usable, the newest read's outcome is the answer.
 *
 * Both share the same line where only that is slow. So the second read waits as long as the old connection is seen to
 * bring something, and a `file` is never asked for a third time while two are on their way.
 */
export function readAlsoOverNew<T>(
  machineId: string,
  read: () => Promise<T>,
  { usable = () => true, file = false }: { usable?: (answer: T) => boolean; file?: boolean } = {},
): Promise<{ answer: T; overOld: boolean }> {
  return new Promise((resolve, reject) => {
    /** How many connections took the place of the first one. */
    let changes = 0;
    let open = 0;
    let over = false;
    let last: { nth: number; tell: () => void } | null = null;
    const listeners = replacedListeners.get(machineId) ?? new Set<() => void>();
    replacedListeners.set(machineId, listeners);
    const finish = (tell: () => void): void => {
      over = true;
      listeners.delete(replaced);
      if (listeners.size === 0 && replacedListeners.get(machineId) === listeners) replacedListeners.delete(machineId);
      tell();
    };
    const fell = (nth: number, tell: () => void): void => {
      open -= 1;
      if (last === null || nth > last.nth) last = { nth, tell };
      if (open === 0 && !over) finish(last.tell);
    };
    const ask = (): void => {
      const nth = changes;
      read().then(
        (answer) => {
          if (over) return;
          const tell = () => resolve({ answer, overOld: nth !== changes });
          if (usable(answer)) finish(tell);
          else fell(nth, tell);
        },
        (error: unknown) => {
          if (!over) fell(nth, () => reject(error));
        },
      );
    };
    function replaced(): void {
      changes += 1;
      if (file && open > 1) return;
      open += 1;
      void worthAskingAgain(machineId, file).then(() => {
        if (!over) ask();
      });
    }
    listeners.add(replaced);
    open = 1;
    ask();
  });
}
