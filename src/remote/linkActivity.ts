/**
 * Each computer's connection: the heavy transfers under way on it, and when it last delivered
 * anything. The connection's liveness checks read it before they judge a quiet link.
 *
 * - Progress: anything that came back over the connection (a command's output, a chat answer or
 *   frame, one piece of a picture, a finished upload) proves it alive (`noteLinkProgress`).
 * - Heavy transfers: an upload, a chat snapshot the phone subscribed to, a large chat read, a terminal's channel open
 *   on iOS (which holds the connection until it settles). While one is under way the link may say nothing for a long
 *   time and still work (`beginLinkTransfer`).
 *   Small commands (the Sessions poll) do not count: a link that cannot answer them is not busy.
 *
 * CDXC:RemoteMachines 2026-11-10 WHY:
 * All of a computer's traffic shares one SSH connection, so on a slow link (a relayed Easy Connect
 * path, weak cellular) a big chat snapshot or an upload holds everything queued behind it. The quiet
 * chat's `GET /api/health` and the reconnect's `echo` probe waited behind that transfer, ran out
 * after 5 s, and the phone tore down a connection that was working: the upload or the snapshot was
 * lost, and the reconnect asked for the same snapshot again, a loop of "Reconnecting…" on a slow
 * link (user report, 2026-11-09). A probe only means something on an idle link; while a heavy
 * transfer runs, its own outcome (it arrives, or fails within its own deadline) says whether the
 * connection lives.
 * SEE-ALSO: src/remote/connection.ts (`ensureConnected`'s probe), src/chat/rust/machine-link.ts
 * (`checkQuiet`).
 */

import { currentSlot, machineOfSlot } from '../../modules/ghostex-native/src/connectionSlots';

/** Something asked on one connection: `slot` is the one it was asked on, also after another took its place. */
type Asked = { slot: string };
type Transfer = Asked & { until: number; startedAt: number; pieceAt: number; brings: Brings };
/**
 * What a heavy transfer brings to the phone: an `answer` (a chat's snapshot), whose bytes show how fast the link must be,
 * a `file` (a picture, a page's source, a document), which can be many times larger, or `nothing`: an upload, whose direction a download says nothing about, or a terminal's open that holds the iPhone's
 * connection. A connection is never replaced for its silence while one of those runs (`oldSpeaksUp` in connection.ts).
 */
export type Brings = 'answer' | 'file' | 'nothing';

/** An answer this large can't have come in one packet: the way there carries full-sized ones. */
const SEVERAL_PACKETS_BYTES = 4 * 1024;
/** Commands without an answer yet, by computer. */
const commands = new Map<string, Set<Asked>>();
/** When each connection last answered something that was asked on it. */
const spokeAt = new Map<string, number>();
const severalPacketsAt = new Map<string, number>();
/** When each connection last brought a piece of an answer that is still coming in. */
const piecesAt = new Map<string, number>();
const settledListeners = new Map<string, Set<() => void>>();

const transfers = new Map<string, Set<Transfer>>();
/** Bumped whenever a heavy transfer starts on a machine, so passive RTT probes can discard overlapped samples. */
const transferVersions = new Map<string, number>();
/** Bumped whenever anything is asked on a computer's connection, small or heavy. */
const askedCounts = new Map<string, number>();
const lastProgressAt = new Map<string, number>();
/** When a computer's connection before the one in use last brought something. */
const oldBroughtAt = new Map<string, number>();
const progressListeners = new Map<string, Set<() => void>>();
const idleListeners = new Map<string, Set<() => void>>();

function notify(listeners: Map<string, Set<() => void>>, machineId: string): void {
  const set = listeners.get(machineId);
  if (set === undefined) return;
  listeners.delete(machineId);
  for (const listener of set) listener();
}

function listen(listeners: Map<string, Set<() => void>>, machineId: string, listener: () => void): () => void {
  let set = listeners.get(machineId);
  if (set === undefined) {
    set = new Set();
    listeners.set(machineId, set);
  }
  set.add(listener);
  return () => set.delete(listener);
}

/** Something came back over `machineId`'s connection. */
export function noteLinkProgress(machineId: string): void {
  lastProgressAt.set(machineId, Date.now());
  notify(progressListeners, machineId);
}

/** Calls `listener` once, the next time anything comes back over `machineId`'s connection. Returns how to stop. */
export function onLinkProgress(machineId: string, listener: () => void): () => void {
  return listen(progressListeners, machineId, listener);
}

/** When `machineId`'s connection last delivered anything (0 when never). */
export function linkProgressAt(machineId: string): number {
  return lastProgressAt.get(machineId) ?? 0;
}

/**
 * Something came over `machineId`'s connection before the one in use, which runs on for a chat (oldConnection.ts).
 *
 * CDXC:RemoteMachines 2027-01-01 WHY: it counted as a sign of life of the one in use. A new connection that died during
 * the change was kept for it, and nothing looked at it again for 15 s. Both share the line though: while the old one
 * still brings its chat on a slow one, what was asked on the new one gets the time it always got (`lineBroughtAt`).
 */
export function noteOldProgress(machineId: string): void {
  oldBroughtAt.set(machineId, Date.now());
}

/**
 * When anything last came from `machineId`, also over the connection before the one in use: the computer is there, and
 * its line may be full. Whether the connection in use lives is `linkProgressAt`'s to say.
 */
export function lineBroughtAt(machineId: string): number {
  return Math.max(linkProgressAt(machineId), oldBroughtAt.get(machineId) ?? 0);
}

/** The transfers under way on `slot`. */
function transfersOn(machineId: string, slot: string): Transfer[] {
  const set = transfers.get(machineId);
  if (set === undefined) return [];
  const now = Date.now();
  for (const transfer of set) if (transfer.until <= now) set.delete(transfer);
  if (set.size === 0) transfers.delete(machineId);
  return [...set].filter((transfer) => transfer.slot === slot);
}

/** The transfers under way on the connection in use; the one before it may still bring its own (oldConnection.ts). */
function liveTransfers(machineId: string): Transfer[] {
  return transfersOn(machineId, currentSlot(machineId));
}

function commandsOn(machineId: string, slot: string): number {
  return [...(commands.get(machineId) ?? [])].filter((command) => command.slot === slot).length;
}

/** Whether something asked on the connection in `slot` has no answer yet, a command or a heavy transfer. */
export function connectionOwes(slot: string): boolean {
  const machineId = machineOfSlot(slot);
  return commandsOn(machineId, slot) > 0 || transfersOn(machineId, slot).length > 0;
}

/** An answer that has brought nothing for this long may never come: a sleeping chat gets no snapshot. */
const ANSWER_STARTS_MS = 5_000;

/** Whether somebody may be waiting for something asked on `machineId`'s connection. */
export function linkOwes(machineId: string): boolean {
  const slot = currentSlot(machineId);
  const since = Date.now() - ANSWER_STARTS_MS;
  return (
    commandsOn(machineId, slot) > 0 ||
    transfersOn(machineId, slot).some(
      ({ brings, startedAt, pieceAt }) => brings !== 'answer' || Math.max(startedAt, pieceAt) > since,
    )
  );
}

/** How much was asked on `machineId`'s connections so far: whether anything was asked while something else was timed. */
export function linkAsked(machineId: string): number {
  return askedCounts.get(machineId) ?? 0;
}

/** `connectionOwes` for what would be lost with the connection: a chat that is loading is simply read again. */
export function connectionWouldLose(slot: string): boolean {
  const machineId = machineOfSlot(slot);
  return commandsOn(machineId, slot) > 0 || transfersOn(machineId, slot).some(({ brings }) => brings !== 'answer');
}

/** Whether an upload, or a terminal that is opening, is under way on the connection in `slot`: a small question waits behind it. */
export function connectionSends(slot: string): boolean {
  return transfersOn(machineOfSlot(slot), slot).some(({ brings }) => brings === 'nothing');
}

/** The connection in `from` goes on under `to` (`switchConnection` of the 15.2 build), with what is still asked on it. */
export function moveOpenWork(machineId: string, from: string, to: string): void {
  for (const asked of [...(commands.get(machineId) ?? []), ...(transfers.get(machineId) ?? [])]) {
    if (asked.slot === from) asked.slot = to;
  }
}

/** When the connection in `slot` last answered something that was asked on it (0 when never). */
export function connectionSpokeAt(slot: string): number {
  return spokeAt.get(slot) ?? 0;
}

/** When the connection in `slot` last brought a piece of an answer that wasn't whole yet (0 when never). */
export function connectionPieceAt(slot: string): number {
  return piecesAt.get(slot) ?? 0;
}

/** Calls `listener` once, when nothing asked on the connection in `slot` is open any more. Returns how to stop. */
export function whenConnectionOwesNothing(slot: string, listener: () => void): () => void {
  return listen(settledListeners, slot, listener);
}

/** When `machineId`'s connection in use last brought an answer of several packets (0 when never). */
export function severalPacketsCameAt(machineId: string): number {
  return severalPacketsAt.get(currentSlot(machineId)) ?? 0;
}

/** Something asked on the connection in `slot` came back, whole or in part; `bytes` is how much, where the caller knows. */
function spoke(machineId: string, slot: string, bytes: number): void {
  spokeAt.set(slot, Date.now());
  if (bytes >= SEVERAL_PACKETS_BYTES) severalPacketsAt.set(slot, Date.now());
  // What the connection before it still brings says nothing about the one in use.
  if (slot === currentSlot(machineId)) noteLinkProgress(machineId);
}

/** What was asked on `asked`'s connection has settled; `bytes` is how large its answer was, where the caller knows. */
function settled(machineId: string, asked: Asked, delivered: boolean, bytes: number): void {
  const { slot } = asked;
  if (delivered) spoke(machineId, slot, bytes);
  if (!connectionOwes(slot)) notify(settledListeners, slot);
}

/** Whether a heavy transfer is under way on `machineId`'s connection. */
export function linkTransferring(machineId: string): boolean {
  return liveTransfers(machineId).length > 0;
}

/** Whether a heavy transfer that brings nothing to the phone is under way on `machineId`'s connection (`Brings`). */
export function linkBringsNothing(machineId: string): boolean {
  return liveTransfers(machineId).some(({ brings }) => brings === 'nothing');
}

/** The same without the uploads, which run on where the old connection does: a terminal that is just opening. */
export function linkOpensTerminal(machineId: string): boolean {
  return liveTransfers(machineId).some(({ brings, until }) => brings === 'nothing' && until === Infinity);
}

/** Whether a file, which can be far larger than any chat, is under way to the phone on `machineId`'s connection. */
export function linkBringsFile(machineId: string): boolean {
  return liveTransfers(machineId).some(({ brings }) => brings === 'file');
}

/** Monotonic count of heavy transfers started on `machineId`; changes if any transfer began during a probe. */
export function linkTransferVersion(machineId: string): number {
  return transferVersions.get(machineId) ?? 0;
}

/**
 * How long a heavy transfer keeps a liveness check waiting after the link last delivered anything (or the newest
 * transfer began).
 *
 * CDXC:RemoteMachines 2026-11-14 WHY:
 * A check used to wait as long as any transfer lasted (an upload may run 10 minutes), so a 5 s check took 30 to 50 s
 * in Sebastian's exports while the connection may already have been dead. After 15 s with nothing delivered the check
 * runs anyway. The native upload reports no progress to JavaScript (an upload in pieces does, once per piece), so a
 * check that runs while a transfer is under way never calls the link stalled (a slow upload is not a dead link): it can
 * only find it answering, gone or unknown (src/remote/connection.ts `probeConnection`).
 */
export const TRANSFER_SILENCE_MS = 15_000;

/** Whether a heavy transfer still keeps checks waiting: one is under way and the link spoke within the last 15 s. */
export function transferDefers(machineId: string, now = Date.now()): boolean {
  const set = liveTransfers(machineId);
  if (set.length === 0) return false;
  let newestStart = 0;
  for (const transfer of set) newestStart = Math.max(newestStart, transfer.startedAt);
  return now - Math.max(lineBroughtAt(machineId), newestStart) < TRANSFER_SILENCE_MS;
}

/** Hears of an `answer` still under way that has brought nothing for `TRANSFER_SILENCE_MS` (stallWatch.ts). */
let onAnswerSilent: ((machineId: string) => void) | null = null;
export function watchSilentAnswers(listener: (machineId: string) => void): void {
  onAnswerSilent = listener;
}

/**
 * Registers one heavy transfer on `machineId`'s connection for at most `maxMs`, its own deadline,
 * so one whose caller never ends it cannot keep the link exempt for good. Returns its end: pass
 * `true` when it delivered something, which counts as progress. Ending twice does nothing.
 * `Infinity` gives it no deadline of its own: it lasts until its caller ends it.
 *
 * `came` tells of each piece as it arrives, where the caller sees them. While they come, the deadline waits: a picture that
 * needs longer than that on a slow link still arrives.
 */
export function beginLinkTransfer(
  machineId: string,
  maxMs: number,
  brings: Brings = 'answer',
): ((delivered: boolean, bytes?: number) => void) & { came(bytes: number): void } {
  transferVersions.set(machineId, (transferVersions.get(machineId) ?? 0) + 1);
  askedCounts.set(machineId, linkAsked(machineId) + 1);
  const transfer: Transfer = { slot: currentSlot(machineId), until: Date.now() + maxMs, startedAt: Date.now(), pieceAt: 0, brings };
  let set = transfers.get(machineId);
  if (set === undefined) {
    set = new Set();
    transfers.set(machineId, set);
  }
  set.add(transfer);
  let ended = false;
  const end = (delivered: boolean, bytes = 0): void => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    clearTimeout(silence);
    transfers.get(machineId)?.delete(transfer);
    settled(machineId, transfer, delivered, bytes);
    if (liveTransfers(machineId).length === 0) notify(idleListeners, machineId);
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const endAfter = (ms: number): void => {
    timer = setTimeout(() => {
      const left = transfer.until - Date.now();
      if (left > 0) endAfter(left);
      else end(false);
    }, ms);
  };
  if (Number.isFinite(maxMs)) endAfter(maxMs);
  let arrived = 0;
  const came = (bytes: number): void => {
    if (ended) return;
    arrived += bytes;
    transfer.until = Math.max(transfer.until, Date.now() + TRANSFER_SILENCE_MS);
    transfer.pieceAt = Date.now();
    piecesAt.set(transfer.slot, Date.now());
    spoke(machineId, transfer.slot, arrived);
  };
  let silence: ReturnType<typeof setTimeout> | undefined;
  const askAfter = (ms: number): void => {
    silence = setTimeout(() => {
      // Another connection took over: this one's silence says nothing about it.
      if (transfer.slot !== currentSlot(machineId)) return;
      const left = Math.max(lineBroughtAt(machineId), transfer.startedAt) + TRANSFER_SILENCE_MS - Date.now();
      if (left > 0) askAfter(left);
      else onAnswerSilent?.(machineId);
    }, ms);
  };
  if (brings !== 'nothing') askAfter(TRANSFER_SILENCE_MS);
  return Object.assign(end, { came });
}

/** Runs `task`, an upload, as one heavy transfer on `machineId`'s connection. */
export async function trackLinkUpload<T>(machineId: string, maxMs: number, task: () => Promise<T>): Promise<T> {
  const end = beginLinkTransfer(machineId, maxMs, 'nothing');
  try {
    const result = await task();
    end(true);
    return result;
  } catch (error) {
    end(false);
    throw error;
  }
}

/**
 * Something small was asked on `machineId`'s connection. Returns its end: `true` when an answer came, and how large it was.
 * Ending twice does nothing.
 */
export function noteAsked(machineId: string): (delivered: boolean, bytes?: number) => void {
  askedCounts.set(machineId, linkAsked(machineId) + 1);
  const asked: Asked = { slot: currentSlot(machineId) };
  const open = commands.get(machineId) ?? new Set<Asked>();
  commands.set(machineId, open.add(asked));
  return (delivered, bytes = 0) => {
    if (!open.delete(asked)) return;
    if (open.size === 0 && commands.get(machineId) === open) commands.delete(machineId);
    settled(machineId, asked, delivered, bytes);
  };
}

/** Runs `task` over `machineId`'s connection; an answer counts as progress. */
export async function noteLinkAnswer<T>(machineId: string, task: Promise<T>): Promise<T> {
  const end = noteAsked(machineId);
  try {
    const result = await task;
    const text = (result as { stdout?: unknown } | null | undefined)?.stdout;
    end(true, typeof text === 'string' ? text.length : 0);
    return result;
  } catch (error) {
    end(false);
    throw error;
  }
}

/**
 * While heavy transfers are under way on `machineId`'s connection, waits until anything comes back
 * after `since` (`progress`), every transfer has ended without delivering (`idle`), or the transfers
 * stopped deferring checks (`silent`: one is still under way, but nothing came for `TRANSFER_SILENCE_MS`).
 * Answers at once when something already came back, or nothing heavy is under way.
 */
export function waitForLinkProgressOrIdle(machineId: string, since: number): Promise<'progress' | 'idle' | 'silent'> {
  if (linkProgressAt(machineId) > since) return Promise.resolve('progress');
  if (!linkTransferring(machineId)) return Promise.resolve('idle');
  if (!transferDefers(machineId)) return Promise.resolve('silent');
  return new Promise((resolve) => {
    let settled = false;
    const finish = (answer: 'progress' | 'idle' | 'silent'): void => {
      if (settled) return;
      settled = true;
      stopProgress();
      stopIdle();
      clearInterval(sweep);
      resolve(answer);
    };
    const stopProgress = listen(progressListeners, machineId, () => finish('progress'));
    const stopIdle = listen(idleListeners, machineId, () => finish('idle'));
    // A transfer past its deadline is swept here too, so the wait never outlives the longest one.
    const sweep = setInterval(() => {
      if (!linkTransferring(machineId)) finish('idle');
      else if (!transferDefers(machineId)) finish('silent');
    }, 1_000);
  });
}
