/**
 * Whether a computer's line is fast enough to load chats ahead over it (`readAhead.ts`).
 *
 * CDXC:SessionChat 2027-01-01 WHY: what is on its way can't be taken back, so a chat somebody taps waits behind it. In real
 * chats the first read is 54 to 151 KB packed, 1 to 3 seconds at 400 kbit/s, not the 3 to 9 KB this once reckoned with.
 * A line is tried with a few messages that are thrown away, and only a line that proved fast brings anything ahead.
 * It counted as fast by mistake when somebody opened a chat while the way there and back was timed: that chat's answers
 * made the way look longer than the messages took. So a try proves nothing when anything else was asked meanwhile, the
 * shortest of three ways counts, and after a slow try it takes two fast ones.
 */

import { roundTrip } from '../../machines/connectionHealth';
import { connectionGeneration } from '../../remote/channelBudget';
import { linkAsked } from '../../remote/linkActivity';
import { firstRead, type RustChatTarget } from './host';
import { sessionChatRpc } from './transport';

/** A chat that starts ahead: the largest first read seen in real chats (151 KB) and its other questions. */
const WHOLE_CHAT_BYTES = 170_000;
/** A line that takes longer than this for a whole chat brings nothing ahead. */
const WHOLE_CHAT_MS = 500;
/** An answer's text is about this many times larger than what travels: 3.2 to 3.5 in real chats. */
const PACKED = 4;
/** Below this size an answer's time says more about the computer than about the line. */
const LEAST_BYTES = 3_000;
/** So many messages try a line: 7 to 20 KB in real chats, enough to tell its speed from the way there and back. */
const TRY_MESSAGES = 40;
const GIVE_UP_MS = 8_000;
/** A line that was fast is taken for that so long. */
const FAST_FOR_MS = 5 * 60_000;
/** After two slow tries the next one waits this long, and so many times as long as the last one took. */
const SLOW_AGAIN_MS = 60_000;
const SLOW_REST = 100;
const SLOW_AGAIN_MAX_MS = 10 * 60_000;
/** A try that took this long beside something else was slow all the same. */
const LONG_MS = 1_000;

/** `slow`: how many tries in a row were. `proofs`: how many were fast since. `until`: how long the verdict holds, 0 for none yet. */
export type Tried = { slow: number; proofs: number; until: number };

const tried = new Map<string, Tried & { generation: number }>();
/** The lines that were slow and haven't proved fast since. A new connection doesn't change that: most are on the same network. */
const slowLines = new Set<string>();

/** Whether a line brings a whole chat in time, by an answer of `size` characters that took `tookMs`, where the way there and back is `wayMs`. */
export function fastLine(size: number, tookMs: number, wayMs: number): boolean {
  if (size === 0) return false;
  // No answer is faster than the way: one of the two was disturbed, so the way is not taken off.
  const onLineMs = tookMs > wayMs ? tookMs - wayMs : tookMs;
  return (onLineMs * WHOLE_CHAT_BYTES) / Math.max(size / PACKED, LEAST_BYTES) <= WHOLE_CHAT_MS;
}

/** What is known of a line after one more try. */
export function judged(before: Tried | undefined, fast: boolean, tookMs: number, nowMs: number): Tried {
  const { slow = 0, proofs = 0 } = before ?? {};
  if (!fast) {
    // The first may have been the computer, reading a long chat.
    if (slow === 0) return { slow: 1, proofs: 0, until: 0 };
    const waitMs = Math.min(Math.max(SLOW_AGAIN_MS, tookMs * SLOW_REST), SLOW_AGAIN_MAX_MS);
    return { slow: slow + 1, proofs: 0, until: nowMs + waitMs };
  }
  if (slow > 0 && proofs === 0) return { slow, proofs: 1, until: 0 };
  return { slow: 0, proofs: 1, until: nowMs + FAST_FOR_MS };
}

/** What is known of the connection a computer has now, or undefined. */
function triedOn(machineId: string): Tried | undefined {
  const line = tried.get(machineId);
  if (line === undefined || line.generation === connectionGeneration(machineId)) return line;
  // Another connection, and maybe another network.
  tried.delete(machineId);
  return undefined;
}

/** Whether a computer's line proved fast, so that chats may come ahead over it. */
export function lineIsFast(machineId: string, nowMs: number): boolean {
  const line = triedOn(machineId);
  return line !== undefined && line.slow === 0 && line.until > nowMs;
}

/** How long a computer's line is left alone because it was slow; 0 when it may be tried. */
export function lineRestsFor(machineId: string, nowMs: number): number {
  const line = triedOn(machineId);
  return line === undefined || line.slow === 0 ? 0 : Math.max(0, line.until - nowMs);
}

/** What is known of a computer's line for what loads over a normal one, tried or not proved fast lately (`besideAhead.ts`). */
export function lineStands(machineId: string): 'slow' | 'untried' | 'fine' {
  if (slowLines.has(machineId)) return 'slow';
  return triedOn(machineId) === undefined ? 'untried' : 'fine';
}

/** Something took long over a line that counts as fast: it has to prove itself anew. */
export function doubtLine(machineId: string): void {
  tried.set(machineId, { slow: 1, proofs: 0, until: 0, generation: connectionGeneration(machineId) });
  slowLines.add(machineId);
}

/** The way there and back; 0 when it can't be told, and then all of an answer's time counts as the line's. */
async function wayOf(machine: RustChatTarget['machine']): Promise<number> {
  return (await roundTrip(machine)) ?? 0;
}

/** The tries under way, by computer: a second one beside it would prove nothing, nor let the first. */
const trying = new Map<string, Promise<boolean>>();

/**
 * Tries a computer's line with a few messages of one of its chats. `stopped`: whether somebody waits for something now.
 * False when they were not even asked for.
 */
export function tryLine(target: RustChatTarget, stopped: () => boolean): Promise<boolean> {
  const { id } = target.machine;
  const running = trying.get(id);
  if (running !== undefined) return running;
  const one = tryOnce(target, stopped).finally(() => trying.delete(id));
  trying.set(id, one);
  return one;
}

async function tryOnce(target: RustChatTarget, stopped: () => boolean): Promise<boolean> {
  const { machine } = target;
  const generation = connectionGeneration(machine.id);
  const askedBefore = linkAsked(machine.id);
  // The first may have to open what the others and the messages go over.
  const ways = [await wayOf(machine), await wayOf(machine)];
  if (stopped()) return false;
  const askedAt = Date.now();
  let limit: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    limit = setTimeout(() => resolve(null), GIVE_UP_MS);
  });
  const read = { ...firstRead(target), limit: TRY_MESSAGES };
  const answer = await Promise.race([sessionChatRpc(machine, 'readSessionChat', read), late]);
  clearTimeout(limit);
  const tookMs = Date.now() - askedAt;
  ways.push(await wayOf(machine));
  if (generation !== connectionGeneration(machine.id)) return true;
  // The computer's own no, for a chat that is gone for example, says nothing about the line.
  if (answer !== null && answer.error !== null && answer.error.code !== 'unreachable') return true;
  const size = answer === null || answer.error !== null ? 0 : JSON.stringify(answer).length;
  const wayMs = Math.min(...ways);
  const fast = fastLine(size, tookMs, wayMs);
  const alone = linkAsked(machine.id) === askedBefore + 1 && !stopped();
  if (!alone && (fast || tookMs - wayMs < LONG_MS)) return true;
  const verdict = judged(triedOn(machine.id), fast, tookMs, Date.now());
  tried.set(machine.id, { ...verdict, generation });
  if (!fast) slowLines.add(machine.id);
  else if (verdict.slow === 0) slowLines.delete(machine.id);
  return true;
}
