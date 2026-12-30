/** Marks the first fresh sessions list of each computer after the app opened, came back or reconnected. */
import { netEvent } from './netlog';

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
