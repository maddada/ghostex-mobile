/**
 * Hides the extra entry of a computer this phone saved twice (sameServer.ts), the next time the app starts.
 *
 * CDXC:RemoteMachines 2026-12-28 WHY:
 * It waits for a start because the entry's drafts, folds and open chats go over to the one kept, which only works
 * before anything reads them; until then the lists already show the computer once. Nothing is deleted: the person may
 * have typed that login in, so the entry stays under Devices with its login, and once they show it again it is theirs.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import { logAppEvent } from '../app/appLog';
import { clearStartupStorageCache, readStartupKey } from '../app/startupStorage';
import { invalidateStorageKeyCache } from '../chat/rust/storage';
import { noteDuplicateEntries } from './duplicateNotice';
import { adoptEasyConnectRoute } from './easyConnectAdopt';
import { migrateMachineData } from './machineDataMigration';
import { pairingMarksOf } from './pairingMark';
import { answers, entryToHide, listsOfOneComputer, setHiddenDoubles, type EntryList } from './sameServer';
import type { MachineRecord } from './store';

export const SAME_COMPUTER_STORAGE_KEY = 'machines.sameComputer.v1';

type Saved = {
  /** Entry to hide → entry to keep, found while both answered. */
  hide: Record<string, string>;
  /** Hidden here before → the one kept; shown again since means the person wants both. */
  hidden: Record<string, string>;
};

function parse(text: string | null): Saved {
  try {
    const { hide, hidden } = (JSON.parse(text ?? '{}') ?? {}) as Partial<Saved>;
    return { hide: hide ?? {}, hidden: hidden ?? {} };
  } catch {
    return { hide: {}, hidden: {} };
  }
}

const noted = new Set<string>();

/** `machineId`'s list just came in: notes the other entries that are the same computer, for the next start. */
export async function noteSameComputer(
  machineId: string,
  machines: readonly MachineRecord[],
  lists: Readonly<Record<string, EntryList>>,
  anywhere: (machine: MachineRecord) => boolean,
): Promise<void> {
  const machine = machines.find((entry) => entry.id === machineId);
  if (machine === undefined || !answers(lists[machineId])) return;
  for (const other of machines) {
    const pair = [machineId, other.id].sort().join(' ');
    if (other.id === machineId || noted.has(pair) || !answers(lists[other.id])) continue;
    if (!listsOfOneComputer(lists[machineId]?.summary, lists[other.id]?.summary)) continue;
    noted.add(pair);
    // The one line that tells doubled chats from everything else in a sent log.
    logAppEvent(`Your computers: ${machineId} and ${other.id} are one computer, saved twice; its chats show once`);
    const found = entryToHide(machine, other, anywhere);
    if (found === null) continue;
    const saved = parse(await AsyncStorage.getItem(SAME_COMPUTER_STORAGE_KEY).catch(() => null));
    if (found.hide.id in saved.hidden) continue;
    saved.hide[found.hide.id] = found.keep.id;
    await AsyncStorage.setItem(SAME_COMPUTER_STORAGE_KEY, JSON.stringify(saved)).catch(() => undefined);
  }
}

/** Whether this start hides an entry, so whatever is saved by entry must be read after the computers. */
export async function movesSavedData(): Promise<boolean> {
  const text = await AsyncStorage.getItem(SAME_COMPUTER_STORAGE_KEY).catch(() => null);
  return Object.keys(parse(text).hide).length > 0;
}

/** At the start, before anything connects or reads its data: hides what was noted and moves its data over. */
export async function hideSameComputers(
  machines: MachineRecord[],
  machinesKey: string,
  skipKeys: ReadonlySet<string>,
): Promise<MachineRecord[]> {
  const saved = parse(await readStartupKey(SAME_COMPUTER_STORAGE_KEY).catch(() => null));
  setHiddenDoubles(saved.hidden);
  const pairs = Object.entries(saved.hide);
  if (pairs.length === 0) return machines;
  const next = [...machines];
  const moved = new Map<string, string>();
  try {
    for (const [hideId, keepId] of pairs) {
      const [hideAt, keepAt] = [hideId, keepId].map((id) => next.findIndex((entry) => entry.id === id)) as [
        number,
        number,
      ];
      const [hide, keep] = [next[hideAt], next[keepAt]];
      // Removed or hidden since, by the person or as another entry's double.
      if (hide === undefined || keep === undefined || hide.disabled === true || keep.disabled === true) continue;
      const easy = hide.transport === 'tailcat' ? await adoptEasyConnectRoute(keep, [hide]) : null;
      next[keepAt] = {
        ...keep,
        ...(easy === null ? {} : { easyConnectPairedAt: easy.easyConnectPairedAt }),
        ...(easy?.deviceId === undefined || keep.deviceId !== undefined ? {} : { deviceId: easy.deviceId }),
        // A No to syncing settings holds for the computer, whichever of its entries is kept.
        ...(hide.syncsSettings === false ? { syncsSettings: false } : {}),
      };
      next[hideAt] = { ...hide, disabled: true };
      moved.set(hideId, keepId);
    }
    if (moved.size > 0) {
      await migrateMachineData(
        AsyncStorage,
        moved,
        new Set([...skipKeys, machinesKey, SAME_COMPUTER_STORAGE_KEY]),
        pairingMarksOf(machines),
      );
      clearStartupStorageCache();
      invalidateStorageKeyCache();
    }
    const hidden = { ...saved.hidden, ...Object.fromEntries(moved) };
    await AsyncStorage.multiSet([
      [machinesKey, JSON.stringify(next)],
      [SAME_COMPUTER_STORAGE_KEY, JSON.stringify({ hide: {}, hidden } satisfies Saved)],
    ]);
  } catch {
    // Left as it was; the next start tries again.
    return machines;
  }
  setHiddenDoubles({ ...saved.hidden, ...Object.fromEntries(moved) });
  for (const [hideId, keepId] of moved) {
    // Without the ids: the log knows no computer yet and would only redact them.
    logAppEvent('Your computers: the extra entry of a computer that was saved twice is hidden');
    await noteDuplicateEntries(keepId, 'same', [hideId]);
  }
  return next;
}
