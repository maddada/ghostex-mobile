/**
 * The mark of an entry's pairing: a random name, saved with the entry. An entry gets another one before it can lead to
 * another computer (`updateMachine` in store.ts). The chat's core writes the mark with every message this phone may send
 * by itself later, and such a message goes only under that one (gx-chat-core `session/computer.rs`, `is_its_computer`).
 */

type Marked = { id: string; pairingMark?: string };

type Address = { host: string; port: number; username: string };

/**
 * While an entry tries another address (`groupTry.ts`): the mark it had at the address before, and the one the try gave
 * it. Back at that address, the mark before counts again, unless the entry was paired anew meanwhile in any way.
 */
export type MarkBefore = Address & { mark: string; tried: string };

type Tries = Address & { pairingMark?: string; markBefore?: MarkBefore };

const nameOf = (host: string): string => host.trim().toLowerCase();

/** The entry with a new mark. `step`: a try of another address starts, or goes back; anything else ends a try. */
export function pairedAnew<T extends Tries>(entry: T, step?: 'starts' | 'goesBack'): T {
  const { host, port, username, pairingMark: mark, markBefore: before } = entry;
  const pairingMark = newPairingMark();
  let markBefore: MarkBefore | undefined;
  if (step === 'starts' && mark !== undefined) markBefore = { host, port, username, mark, tried: pairingMark };
  if (step === 'goesBack' && before !== undefined && before.tried === mark) {
    markBefore = { ...before, tried: pairingMark };
  }
  return { ...entry, pairingMark, markBefore };
}

/** The entry once its try is over: with the mark before when it is back where it was. */
export function triedAddress<T extends Tries>(entry: T): T {
  const before = entry.markBefore;
  if (before === undefined) return entry;
  const back =
    before.tried === entry.pairingMark &&
    before.username === entry.username &&
    before.port === entry.port &&
    nameOf(before.host) === nameOf(entry.host);
  return { ...entry, pairingMark: back ? before.mark : entry.pairingMark, markBefore: undefined };
}

/** What answers at this address may be another computer: the entry there is paired anew, and no try goes back to it. */
export function addressAnew<T extends Tries>(entry: T, host: string, port: number): T {
  const there = (address: Address): boolean => address.port === port && nameOf(address.host) === nameOf(host);
  const marked = there(entry) ? { ...entry, pairingMark: newPairingMark() } : entry;
  return marked.markBefore !== undefined && there(marked.markBefore) ? { ...marked, markBefore: undefined } : marked;
}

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
