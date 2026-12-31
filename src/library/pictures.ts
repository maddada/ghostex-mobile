/**
 * The small pictures of the Library's files, made by their computer. A card asks once it is on the screen; what comes
 * together is asked together, and the newest ones are kept while the app runs.
 */

import { create } from 'zustand';

import type { MachineRecord } from '../machines/store';
import { askLibraryPictures } from './api';

/** Asked of a computer at a time. */
const AT_ONCE = 24;
const GATHER_MS = 60;
/** Kept at most; the ones asked for first go first. */
const KEPT = 400;

/** Null where a file has no picture. */
const usePictures = create<{ byKey: Readonly<Record<string, string | null>> }>()(() => ({ byKey: {} }));

const known = new Set<string>();
const waiting = new Map<string, { machine: MachineRecord; ids: number[] }>();
const running = new Set<string>();
/** Each file's key, by `<computer>:<file>`. */
const keys = new Map<string, string>();

/** A file written over is another picture. */
export function libraryPictureKey(machineId: string, file: { id: number; bytes: number }): string {
  return `${machineId}:${file.id}:${file.bytes}`;
}

function keep(entries: Readonly<Record<string, string | null>>): void {
  usePictures.setState(({ byKey }) => {
    const next = { ...byKey, ...entries };
    const keys = Object.keys(next);
    for (const old of keys.slice(0, Math.max(0, keys.length - KEPT))) {
      delete next[old];
      known.delete(old);
    }
    return { byKey: next };
  });
}

async function ask(machineId: string): Promise<void> {
  const job = waiting.get(machineId);
  if (job === undefined || job.ids.length === 0 || running.has(machineId)) return;
  running.add(machineId);
  // What came on the screen last is what is being looked at.
  const ids = job.ids.splice(-AT_ONCE);
  const keyOf = (id: number): string => keys.get(`${machineId}:${id}`) ?? '';
  try {
    const pictures = await askLibraryPictures(job.machine, ids);
    keep(Object.fromEntries(ids.map((id) => [keyOf(id), pictures.get(id) ?? null])));
  } catch {
    // Not reached: the card asks again when it comes back on the screen.
    for (const id of ids) known.delete(keyOf(id));
  } finally {
    running.delete(machineId);
  }
  void ask(machineId);
}

export function askForLibraryPicture(machine: MachineRecord, file: { id: number; bytes: number }): void {
  const key = libraryPictureKey(machine.id, file);
  if (known.has(key)) return;
  known.add(key);
  keys.set(`${machine.id}:${file.id}`, key);
  const job = waiting.get(machine.id);
  if (job === undefined) waiting.set(machine.id, { machine, ids: [file.id] });
  else {
    job.machine = machine;
    job.ids.push(file.id);
  }
  setTimeout(() => void ask(machine.id), GATHER_MS);
}

/** Its picture; null while there is none. */
export function useLibraryPicture(key: string): string | null {
  return usePictures((state) => state.byKey[key] ?? null);
}
