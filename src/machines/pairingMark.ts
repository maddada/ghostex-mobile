/**
 * The mark of an entry's pairing: a random name, saved with the entry. An entry gets another one before it can lead to
 * another computer (`updateMachine` in store.ts). The chat's core writes the mark with every message this phone may send
 * by itself later, and such a message goes only under that one (gx-chat-core `session/computer.rs`, `is_its_computer`).
 */

type Marked = { id: string; pairingMark?: string };

/** The marks of the saved computers, by id. */
export type PairingMarks = ReadonlyMap<string, string>;

export function newPairingMark(): string {
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
}

/** Every entry with a mark; the same list when all have one. */
export function markedPairings<T extends Marked>(machines: T[], mark: () => string): T[] {
  if (machines.every((machine) => machine.pairingMark)) return machines;
  return machines.map((machine) => (machine.pairingMark ? machine : { ...machine, pairingMark: mark() }));
}

export function pairingMarksOf(machines: readonly Marked[]): PairingMarks {
  return new Map(machines.flatMap(({ id, pairingMark }) => (pairingMark ? [[id, pairingMark] as const] : [])));
}
