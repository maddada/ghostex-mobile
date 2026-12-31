/**
 * Computers saved with Tailscale whose connection attempt lets the list and chats go through their Easy Connect tunnel
 * before SSH has signed in. `planDial` (connection.ts) decides it for each attempt; gxserverPort.ts opens the port and has
 * the decision behind it (CDXC:RemotePairing 2026-12-27) with all its limits.
 */

const goesFirst = new Set<string>();
/** Computers that were connected in this run: from then on SSH goes first. */
const connected = new Set<string>();
const waiting = new Map<string, Set<() => void>>();
const listeners = new Set<(machineId: string) => void>();

/** SSH can only come through the tunnel in this attempt, and everything else that is asked for is there. */
export function letListGoFirst(machineId: string): void {
  if (connected.has(machineId)) return;
  goesFirst.add(machineId);
  for (const go of waiting.get(machineId) ?? []) go();
  waiting.delete(machineId);
}

export function listGoesFirst(machineId: string): boolean {
  return goesFirst.has(machineId);
}

/** Resolves once the computer's list may go first; `forget` ends the wait. */
export function untilListGoesFirst(machineId: string): { may: Promise<void>; forget(): void } {
  if (goesFirst.has(machineId)) return { may: Promise.resolve(), forget: () => undefined };
  const waits = waiting.get(machineId) ?? new Set();
  waiting.set(machineId, waits);
  let go!: () => void;
  const may = new Promise<void>((resolve) => waits.add((go = resolve)));
  return { may, forget: () => void waits.delete(go) };
}

/** The computer has a connection this attempt did not make: one from before the script restarted, or from an attempt before. */
export function noteConnectedBefore(machineId: string): void {
  connected.add(machineId);
}

/**
 * The computer is connected. Where SSH came through the tunnel, it has checked the computer behind it: what is open stays.
 * Where it came another way (`throughTunnel` is false), it has not, so that ends.
 */
export function noteConnectedOnce(machineId: string, throughTunnel: boolean): void {
  connected.add(machineId);
  if (throughTunnel) goesFirst.delete(machineId);
  else endListFirst(machineId);
}

/** From now on SSH goes first: Tailscale is on, or SSH came another way than the tunnel. */
export function endListFirst(machineId: string): void {
  if (!goesFirst.delete(machineId)) return;
  for (const listener of [...listeners]) listener(machineId);
}

/** Hears each computer whose list no longer goes first; call the result to stop. */
export function onListFirstEnded(listener: (machineId: string) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
