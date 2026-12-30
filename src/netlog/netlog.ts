/**
 * Timings of everything between "the app opened" and "the chat is on screen": one record per step, kept in memory.
 * Saving them and sending them to the person's own computer is `subscribeNetlog`'s listener's job, not this file's.
 *
 * It imports nothing, because src/remote/earlyConnect.ts uses it before the rest of the script has loaded.
 * Records never hold an address, a token, a key, a name or text from a chat: `attrs` takes numbers, booleans and short
 * fixed words (a route, an error code) only.
 */

export type NetAttrs = Record<string, number | boolean | string | null | undefined>;
export type NetOutcome = 'ok' | 'failed' | 'cancelled' | 'timeout';

export type NetRecord = {
  /** Rises by one for each record of this run. */
  seq: number;
  kind: 'start' | 'end' | 'event';
  /** `area.step`, such as `dial.tailscale`, `ssh.auth`, `link.socketOpen`, `chat.firstSnapshot`, `chat.painted`. */
  name: string;
  machineId: string | null;
  /** Shared by the start and the end of one step. */
  span: number | null;
  /** The span this one is part of. */
  parent: number | null;
  /** The phone's clock, for lining records up with the computer's log. */
  at: number;
  /** A clock that never jumps, for durations. */
  mono: number;
  ms?: number;
  outcome?: NetOutcome;
  attrs?: NetAttrs;
};

export type NetSpan = {
  id: number;
  /** Ends the step. Only the first call counts, so a `finally` may repeat it. */
  end(outcome?: NetOutcome, attrs?: NetAttrs): void;
};

const MAX_RECORDS = 4_000;
/** Longer text is not a fixed word: it is cut, so a message or an address cannot slip in whole. */
const MAX_WORD = 40;

const records: NetRecord[] = [];
const listeners = new Set<(record: NetRecord) => void>();
let lastSeq = 0;
let lastSpan = 0;

function monotonic(): number {
  return globalThis.performance?.now() ?? Date.now();
}

function clean(attrs: NetAttrs | undefined): NetAttrs | undefined {
  if (attrs === undefined) return undefined;
  const kept: NetAttrs = {};
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined) continue;
    kept[key] = typeof value === 'string' ? value.replace(/[^\w .:+-]/gu, '').slice(0, MAX_WORD) : value;
  }
  return kept;
}

function add(record: Omit<NetRecord, 'seq' | 'at'>, at = Date.now()): void {
  lastSeq += 1;
  const full: NetRecord = { ...record, seq: lastSeq, at };
  records.push(full);
  if (records.length > MAX_RECORDS) records.splice(0, records.length - MAX_RECORDS);
  for (const listener of listeners) {
    try {
      listener(full);
    } catch {
      // Logging never breaks a connection.
    }
  }
}

/** Something that happened at one moment, such as a network change. */
export function netEvent(machineId: string | null, name: string, attrs?: NetAttrs): void {
  add({ kind: 'event', name, machineId, span: null, parent: null, mono: monotonic(), attrs: clean(attrs) });
}

/** Starts timing a step; call `end` on what it returns. */
export function netSpan(machineId: string | null, name: string, attrs?: NetAttrs, parent?: NetSpan | null): NetSpan {
  lastSpan += 1;
  const id = lastSpan;
  const parentId = parent?.id ?? null;
  const startedAt = monotonic();
  let ended = false;
  add({ kind: 'start', name, machineId, span: id, parent: parentId, mono: startedAt, attrs: clean(attrs) });
  return {
    id,
    end(outcome = 'ok', endAttrs) {
      if (ended) return;
      ended = true;
      const mono = monotonic();
      const ms = Math.round(mono - startedAt);
      add({ kind: 'end', name, machineId, span: id, parent: parentId, mono, ms, outcome, attrs: clean(endAttrs) });
    },
  };
}

/** The clock `netStep` takes its start from. */
export function netNow(): number {
  return monotonic();
}

/**
 * Adds a step that already ended, such as one the native side timed: it began at `startedMono` (`netNow`'s clock) and
 * took `ms`. Its records come after ones that began later, so a reader orders by `mono`, not by `seq`.
 */
export function netStep(
  machineId: string | null,
  name: string,
  startedMono: number,
  ms: number,
  outcome: NetOutcome = 'ok',
  attrs?: NetAttrs,
  parent?: NetSpan | null,
): void {
  lastSpan += 1;
  const step = { name, machineId, span: lastSpan, parent: parent?.id ?? null };
  const startedAt = Date.now() - (monotonic() - startedMono);
  add({ ...step, kind: 'start', mono: startedMono }, Math.round(startedAt));
  add(
    { ...step, kind: 'end', mono: startedMono + ms, ms: Math.round(ms), outcome, attrs: clean(attrs) },
    Math.round(startedAt + ms),
  );
}

/** Times `work`; a failure is recorded with its error code and thrown on. */
export async function timed<T>(
  machineId: string | null,
  name: string,
  work: (span: NetSpan) => Promise<T>,
  attrs?: NetAttrs,
  parent?: NetSpan | null,
): Promise<T> {
  const span = netSpan(machineId, name, attrs, parent);
  try {
    const result = await work(span);
    span.end('ok');
    return result;
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    span.end(code === 'E_TIMEOUT' ? 'timeout' : 'failed', { code: typeof code === 'string' ? code : 'error' });
    throw error;
  }
}

/** The records of this run, oldest first. */
export function netRecords(): readonly NetRecord[] {
  return records;
}

/** Hears each new record. */
export function subscribeNetlog(listener: (record: NetRecord) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
