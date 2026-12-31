/**
 * Several ways to reach one computer, tried beside each other: the first that connects wins and the rest are called off.
 *
 * The ways come best first. Each gets a head start over the next one (`gapMs`), which begins sooner when the one before
 * it has failed, so a way that works at once is never raced and one that does not answer costs only its head start.
 * No React Native imports: tests and the network lab run this file directly.
 * SEE-ALSO: src/remote/connection.ts (which ways a computer has), src/machines/routeChoice.ts (the head starts).
 */

export type RaceEntry<T> = {
  /**
   * How long the entry before this one runs before this one begins too. Asked when that one begins and again once that
   * long has passed, so an answer that depends on what the running ones took is right by then.
   */
  gapMs(): number;
  /** Which entries share something only some of them can have at once (the keys of an Easy Connect tunnel). */
  lane?: string;
  /** Asked when it is about to begin: whether the entries of its lane still under way are called off for it first. */
  alone?(): boolean;
  /** Worth a short wait when it is still under way as a later one connects (`graceMs`). */
  preferred?: boolean;
  run(): Promise<T>;
  /**
   * Ends a run that has not settled: `overtaken` when one that began later connected first, `lost` when an earlier one
   * did (which says nothing against this one), else the whole race was called off.
   */
  callOff(why: CallOff): void;
};

export type CallOff = 'overtaken' | 'lost' | 'cancelled';

export type RaceOptions = {
  /** How long a winner waits for a preferred entry still under way. */
  graceMs: number;
  /** A failure nobody may dial around: it ends the race. */
  isFatal(error: unknown): boolean;
  /** Whether one more entry may begin beside those running now; asked again every `RECHECK_MS`. */
  mayJoin?(): boolean;
};

/** Every entry failed; `errors` holds each one's failure, in the entries' order. */
export class RaceLost extends Error {
  constructor(readonly errors: readonly unknown[]) {
    super('No way to the computer connected.');
  }
}

export type Race<T> = {
  /** The winner; rejects with a fatal failure, with `RaceLost`, or with what `cancel` was given. */
  outcome: Promise<{ value: T; index: number }>;
  cancel(reason: Error): void;
};

/** The failure of an entry that was called off for a later one of its lane. */
export class GaveWay extends Error {
  constructor() {
    super('Another way to the computer was tried instead.');
  }
}

const RECHECK_MS = 100;

export function startRace<T>(entries: readonly RaceEntry<T>[], options: RaceOptions): Race<T> {
  const failures = new Map<number, unknown>();
  const running = new Map<number, Promise<void>>();
  let next = 0;
  let over = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let grace: ReturnType<typeof setTimeout> | undefined;
  let leader: { value: T; index: number } | null = null;
  let win!: (winner: { value: T; index: number }) => void;
  let lose!: (error: unknown) => void;
  const outcome = new Promise<{ value: T; index: number }>((resolve, reject) => {
    win = resolve;
    lose = reject;
  });

  const callOffRunning = (why: 'lost' | 'cancelled', winner = -1, lane?: string): void => {
    for (const index of [...running.keys()]) {
      if (index === winner || (lane !== undefined && entries[index]!.lane !== lane)) continue;
      running.delete(index);
      entries[index]!.callOff(why === 'lost' && index < winner ? 'overtaken' : why);
    }
  };
  const finish = (settle: () => void, why: 'lost' | 'cancelled', winner = -1): void => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    clearTimeout(grace);
    // A connected entry that gave way to a better one within the grace is ended like any other loser.
    if (leader !== null && leader.index !== winner) entries[leader.index]!.callOff('lost');
    callOffRunning(why, winner);
    settle();
  };
  const crown = (winner: { value: T; index: number }): void =>
    finish(() => win(winner), 'lost', winner.index);

  const connected = (value: T, index: number): void => {
    // Called off meanwhile: whoever runs the entry ends what came up late.
    if (!running.delete(index) || over) return;
    if (leader !== null && leader.index < index) {
      entries[index]!.callOff('lost');
      return;
    }
    const waitsFor = [...running.keys()].some((other) => other < index && entries[other]!.preferred === true);
    if (!waitsFor) {
      crown({ value, index });
      return;
    }
    if (leader !== null) entries[leader.index]!.callOff('lost');
    leader = { value, index };
    clearTimeout(timer);
    grace ??= setTimeout(() => {
      if (leader !== null) crown(leader);
    }, options.graceMs);
  };

  const failed = (error: unknown, index: number): void => {
    if (!running.delete(index) || over) return;
    failures.set(index, error);
    if (options.isFatal(error)) {
      finish(() => lose(error), 'cancelled');
      return;
    }
    if (leader !== null) {
      const waitsFor = [...running.keys()].some((other) => other < leader!.index && entries[other]!.preferred === true);
      if (!waitsFor) crown(leader);
      return;
    }
    if (index === next - 1 || running.size === 0) begin();
  };

  /** Begins the next entry and times the one after it. */
  const begin = (): void => {
    clearTimeout(timer);
    if (over || leader !== null) return;
    if (next >= entries.length) {
      if (running.size === 0) finish(() => lose(new RaceLost(entries.map((_, index) => failures.get(index)))), 'cancelled');
      return;
    }
    const index = next;
    const entry = entries[index]!;
    const inLane = [...running.keys()].filter((other) => entry.lane !== undefined && entries[other]!.lane === entry.lane);
    if (inLane.length > 0 && entry.alone?.() === true) {
      for (const other of inLane) failures.set(other, new GaveWay());
      callOffRunning('cancelled', -1, entry.lane);
    }
    if (running.size > 0 && options.mayJoin?.() === false) {
      timer = setTimeout(begin, RECHECK_MS);
      return;
    }
    next = index + 1;
    // Asynchronous even when `run` throws at once, so a failure is always handled after it is registered.
    const run = Promise.resolve().then(() => {
      if (!running.has(index)) throw new Error('Called off before it began.');
      return entry.run();
    });
    running.set(
      index,
      run.then(
        (value) => connected(value, index),
        (error: unknown) => failed(error, index),
      ),
    );
    beginAfterGap(Date.now());
  };

  /** Begins the next entry once the one that began at `since` has had its head start. */
  const beginAfterGap = (since: number): void => {
    if (over || leader !== null || next >= entries.length) return;
    const left = since + entries[next]!.gapMs() - Date.now();
    timer = setTimeout(() => (left > 0 ? beginAfterGap(since) : begin()), Math.max(0, left));
  };

  begin();
  return {
    outcome,
    cancel: (reason) => finish(() => lose(reason), 'cancelled'),
  };
}
