/**
 * Whether a computer's line is fast enough to load chats ahead over it (`readAhead.ts`).
 *
 * CDXC:SessionChat 2027-01-01 WHY: what is on its way can't be taken back, so a chat somebody taps waits behind it. In real
 * chats the first read is 54 to 151 KB packed, 1 to 3 seconds at 400 kbit/s, not the 3 to 9 KB this once reckoned with.
 * A line is tried with a few messages that are thrown away, and only a line that proved fast brings anything ahead.
 * It counted as fast by mistake when somebody opened a chat while the way there and back was timed: that chat's answers
 * made the way look longer than the messages took. So a try proves nothing when anything else was asked meanwhile, the
 * shorter of two ways counts, and after a slow try it takes two fast ones. What the computer and the phone do for an answer
 * is not the line's: the way is timed with an answer of one message, and a little more is taken off for the larger one.
 */

import { roundTrip } from '../../machines/connectionHealth';
import { connectionGeneration } from '../../remote/channelBudget';
import { linkAsked } from '../../remote/linkActivity';
import { firstRead } from './firstRead';
import type { RustChatTarget } from './host';
import { sessionChatRpc } from './transport';

/**
 * What the computer and the phone may take longer for a try than for one message. Less for a small one. By 92 tries in the
 * lab: with 50 a line of 1.2 Mbit/s counted as fast in 17 of 37, with 10 a good one as slow in 1 of 16.
 */
const OWN_WORK_MS = 25;
const OWN_WORK_BYTES = 7_000;
/** A chat that starts ahead: the largest first read seen in real chats (151 KB) and its other questions. */
const WHOLE_CHAT_BYTES = 170_000;
/** A line that takes longer than this for a whole chat brings nothing ahead. */
const WHOLE_CHAT_MS = 500;
/** An answer's text is about this many times larger than what travels: 3.2 to 3.5 in real chats. */
const PACKED = 4;
/** Below this size an answer's time says more about the computer than about the line. */
const LEAST_BYTES = 3_000;
/**
 * With less than `OWN_WORK_BYTES` on it a try has to take so much longer than the way to show a slow line. In the lab an
 * uneven computer took up to 74 ms longer on a good one.
 */
const UNEVEN_MS = 90;
/** So many messages try a line: 7 to 20 KB in real chats, enough to tell its speed from the way there and back. */
const TRY_MESSAGES = 40;
/** So many go first, 5 to 8 KB. Where a whole chat would take longer than `CLEARLY_SLOW_MS` by them, they are enough. */
const FEW_MESSAGES = 20;
const CLEARLY_SLOW_MS = 2_500;
const GIVE_UP_MS = 8_000;
/** A line that was fast is taken for that so long. */
const FAST_FOR_MS = 5 * 60_000;
/** After two slow tries the next one waits this long, and so many times as long as the last one took. */
const SLOW_AGAIN_MS = 60_000;
const SLOW_REST = 100;
const SLOW_AGAIN_MAX_MS = 10 * 60_000;
/** A try that took this long beside something else, or with little on it, was slow all the same. */
const LONG_MS = 1_000;
/** After a try that could not tell the line is left alone this long, each time twice as long as before. */
const UNSURE_AGAIN_MS = 10_000;
const UNSURE_AGAIN_MAX_MS = 5 * 60_000;

/** `slow`: how many tries in a row were. `proofs`: how many were fast since. `until`: how long the verdict holds, 0 for none yet. */
export type Tried = { slow: number; proofs: number; until: number };

const tried = new Map<string, Tried & { generation: number }>();
/** The lines that were slow twice and haven't proved fast since. A new connection doesn't change that: most are on the same network. */
const slowLines = new Set<string>();
/** Until when a line is left alone because the last try could not tell, and how long that was. */
const unsure = new Map<string, { until: number; restMs: number }>();

/** Whether a line brings a whole chat in time, by `size` more characters that came within `tookMs` where the way takes `wayMs`. */
export function fastLine(size: number, tookMs: number, wayMs: number): boolean {
  return size !== 0 && wholeChatMs(size, tookMs, wayMs) <= WHOLE_CHAT_MS;
}

/** Whether so few more characters took so long already that many more would only be in the way of whoever comes next. */
export function clearlySlow(size: number, tookMs: number, wayMs: number): boolean {
  // Hardly more than the one message, or the way itself was disturbed: that is no proof.
  if (size < (LEAST_BYTES * PACKED) / 2 || tookMs <= wayMs) return false;
  return wholeChatMs(size, tookMs, wayMs) > CLEARLY_SLOW_MS;
}

/** Whether a try that was not fast shows a slow line. Otherwise it may have been the computer that took its time. */
export function showsSlow(size: number, tookMs: number, wayMs: number): boolean {
  const longerMs = tookMs - wayMs;
  const bytes = size / PACKED;
  return longerMs >= LONG_MS || bytes >= OWN_WORK_BYTES || (bytes >= LEAST_BYTES && longerMs > UNEVEN_MS);
}

/** How long a whole chat would take, by what `fastLine` is told. */
function wholeChatMs(size: number, tookMs: number, wayMs: number): number {
  const bytes = size / PACKED;
  const ownMs = OWN_WORK_MS * Math.min(1, bytes / OWN_WORK_BYTES);
  // No answer is faster than the way: one of the two was disturbed, so the way is not taken off.
  const onLineMs = Math.max(0, (tookMs > wayMs ? tookMs - wayMs : tookMs) - ownMs);
  return (onLineMs * WHOLE_CHAT_BYTES) / Math.max(bytes, LEAST_BYTES);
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

/** How long a computer's line is left alone because it was slow or could not be told; 0 when it may be tried. */
export function lineRestsFor(machineId: string, nowMs: number): number {
  const line = triedOn(machineId);
  const slowUntil = line === undefined || line.slow === 0 ? 0 : line.until;
  return Math.max(0, slowUntil - nowMs, (unsure.get(machineId)?.until ?? 0) - nowMs);
}

/** What is known of a computer's line for what loads over a normal one, tried or not proved fast lately (`besideAhead.ts`). */
export function lineStands(machineId: string): 'slow' | 'untried' | 'fine' {
  if (slowLines.has(machineId)) return 'slow';
  const line = triedOn(machineId);
  // Slow once may have been the computer.
  return line === undefined || line.slow > 0 ? 'untried' : 'fine';
}

/** Something took long over a line that counts as fast: it has to prove itself anew. */
export function doubtLine(machineId: string): void {
  tried.set(machineId, { slow: 1, proofs: 0, until: 0, generation: connectionGeneration(machineId) });
}

/** Asks for the chat's last `limit` messages. Null for the computer's own no, size 0 when no answer came. */
async function timed(target: RustChatTarget, limit: number): Promise<{ size: number; tookMs: number } | null> {
  const askedAt = Date.now();
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    giveUp = setTimeout(() => resolve(null), GIVE_UP_MS);
  });
  const answer = await Promise.race([
    sessionChatRpc(target.machine, 'readSessionChat', { ...firstRead(target), limit }),
    late,
  ]);
  clearTimeout(giveUp);
  const tookMs = Date.now() - askedAt;
  if (answer === null || answer.error?.code === 'unreachable') return { size: 0, tookMs };
  return answer.error === null ? { size: JSON.stringify(answer).length, tookMs } : null;
}

/** The way there and back; 0 when it can't be told, and then all of an answer's time counts as the line's. */
async function wayOf(machine: RustChatTarget['machine']): Promise<number> {
  return (await roundTrip(machine)) ?? 0;
}

/** The tries under way, by computer: a second one beside it would prove nothing, nor let the first. */
const trying = new Map<string, Promise<void>>();

/** Tries a computer's line with a few messages of one of its chats. `stopped`: whether somebody waits for something now. */
export function tryLine(target: RustChatTarget, stopped: () => boolean): Promise<void> {
  const { id } = target.machine;
  const running = trying.get(id);
  if (running !== undefined) return running;
  const one = tryOnce(target, stopped).finally(() => trying.delete(id));
  trying.set(id, one);
  return one;
}

async function tryOnce(target: RustChatTarget, stopped: () => boolean): Promise<void> {
  const { machine } = target;
  const generation = connectionGeneration(machine.id);
  const askedBefore = linkAsked(machine.id);
  let asked = 0;
  const ask = (limit: number): ReturnType<typeof timed> => {
    asked += 1;
    return timed(target, limit);
  };
  const conclude = (fast: boolean, tookMs: number, wayMs: number, slow = !fast): void => {
    const alone = linkAsked(machine.id) === askedBefore + asked && !stopped();
    if (generation !== connectionGeneration(machine.id)) return;
    if (!alone && (fast || tookMs - wayMs < LONG_MS)) return;
    if (!fast && !slow) {
      const restMs = Math.min((unsure.get(machine.id)?.restMs ?? UNSURE_AGAIN_MS / 2) * 2, UNSURE_AGAIN_MAX_MS);
      return void unsure.set(machine.id, { until: Date.now() + restMs, restMs });
    }
    unsure.delete(machine.id);
    const verdict = judged(triedOn(machine.id), fast, tookMs, Date.now());
    tried.set(machine.id, { ...verdict, generation });
    if (verdict.slow > 1 && !fast) slowLines.add(machine.id);
    else if (verdict.slow === 0) slowLines.delete(machine.id);
  };
  // Once somebody waits for something no further question goes out. The computer's own no, for a chat that is gone for
  // example, says nothing about the line; an answer that never came does.
  const first = await ask(1);
  if (first === null || stopped()) return;
  if (first.size === 0) return conclude(false, first.tookMs, 0);
  const few = await ask(FEW_MESSAGES);
  if (few === null) return;
  if (few.size === 0) return conclude(false, few.tookMs, 0);
  const more = few.size - first.size;
  if (clearlySlow(more, few.tookMs, first.tookMs)) {
    return conclude(false, few.tookMs, first.tookMs, showsSlow(more, few.tookMs, first.tookMs));
  }
  if (stopped()) return;
  const large = await ask(TRY_MESSAGES);
  if (large === null) return;
  if (large.size === 0) return conclude(false, large.tookMs, 0);
  const last = stopped() ? first : await ask(1);
  if (last === null) return;
  if (last.size === 0) return conclude(false, large.tookMs, 0);
  let wayMs = Math.min(first.tookMs, last.tookMs);
  let size = large.size - Math.min(first.size, last.size);
  if (size < LEAST_BYTES * PACKED && !stopped()) {
    // A short chat: both were nearly the same, so the large one is held against a question with hardly any answer.
    size = large.size;
    wayMs = Math.min(await wayOf(machine), await wayOf(machine));
  }
  const fast = fastLine(size, large.tookMs, wayMs);
  conclude(fast, large.tookMs, wayMs, !fast && showsSlow(size, large.tookMs, wayMs));
}
