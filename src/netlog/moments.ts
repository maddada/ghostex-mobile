/** Marks the first fresh sessions list of each computer after the app opened, came back or reconnected. */
import { netEvent, netStep } from './netlog';

let moment = 0;
const listAt = new Map<string, number>();

/** From now on each computer owes a fresh list. */
export function newMoment(): void {
  moment += 1;
}

export function listFresh(machineId: string): void {
  if (listAt.get(machineId) === moment) return;
  listAt.set(machineId, moment);
  netEvent(machineId, 'list.fresh');
}

/** Replaced connections whose drop is told already: their end is heard only once the new one is up. */
const replaced = new Set<string>();

/**
 * The phone put a new connection in the place of an old one it had given up at `since` (`netNow`). Before 15.2 the old
 * one ended at that moment, so the drop counts from there and not from when the new one was up.
 */
export function connectionReplaced(machineId: string, since: number, why: string | undefined): void {
  replaced.add(machineId);
  // The reader sorts by time: the dial that began at the same moment comes after the drop.
  netStep(machineId, 'drop.detected', since - 1, 0, 'ok', { cause: 'replaced', why });
}

/** A computer's connection ended (`disconnected`) or could not be made. */
export function connectionEnded(machineId: string, dropped: boolean, code: string | undefined): void {
  if (dropped && !replaced.delete(machineId)) netEvent(machineId, 'drop.detected', { cause: 'sshEnded', code });
  newMoment();
}
