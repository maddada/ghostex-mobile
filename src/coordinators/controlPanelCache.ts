/**
 * The Control panels this phone read, so one opens with what it showed last and is read again in place, and the read
 * ahead of a coordinator's menu (only over a link that is already up: it never dials a computer or wakes a cloud box).
 * SEE-ALSO: apps/desktop/src/app/gx_store/coordinator_actions.rs (main repo), the computer's cache.
 */

import { chatMachineLink } from '../chat/rust/machine-link';
import { cloudBoxEntryOfMachine } from '../cloudBoxes/store';
import { isCloudBoxMachineId, isReachable } from '../cloudBoxes/types';
import { isDemoMachine } from '../demo/identity';
import { useInventoryStore } from '../inventory/store';
import type { MachineConnectionTarget } from '../machines/credentials';
import { onPairingChanged, pairingEpoch, samePairing } from '../machines/pairingEpoch';
import type { Panel } from './controlPanel';

const MAX_PANELS = 32;
const MAX_READS_AHEAD = 4;
const FRESH_MS = 5_000;
const READ_TIMEOUT_MS = 10_000;

/** A coordinator's panel; `sessionId` is '' for one that isn't started yet. */
export type PanelIds = { machineId: string; projectId: string; sessionId: string };

/** The one read longest ago comes first. */
const panels = new Map<string, { panel: Panel; at: number }>();
/** Goes up with every save, so a read that began before one never brings the old panel back. */
const saves = new Map<string, number>();
const readingAhead = new Set<string>();

const keyOf = ({ machineId, projectId, sessionId }: PanelIds): string => `${machineId}\0${projectId}\0${sessionId}`;

onPairingChanged((machineId) => {
  for (const map of [panels, saves]) {
    for (const key of [...map.keys()]) if (key.startsWith(`${machineId}\0`)) map.delete(key);
  }
});

export const cachedPanel = (ids: PanelIds): Panel | null => panels.get(keyOf(ids))?.panel ?? null;

/** What `keepPanel` needs to know of a read: when it began. */
export type ReadStart = { saves: number; pairing: number };
export const readStart = (ids: PanelIds): ReadStart => ({
  saves: saves.get(keyOf(ids)) ?? 0,
  pairing: pairingEpoch(ids.machineId),
});

/** Keeps `panel` for the next opening; null forgets it. `read` is when its read began, absent after a save. */
export function keepPanel(ids: PanelIds, panel: Panel | null, read?: ReadStart): void {
  const key = keyOf(ids);
  if (read === undefined) saves.set(key, (saves.get(key) ?? 0) + 1);
  else if (read.saves !== (saves.get(key) ?? 0) || !samePairing(ids.machineId, read.pairing)) return;
  panels.delete(key);
  if (panel === null) return;
  panels.set(key, { panel, at: Date.now() });
  const [oldest] = panels.keys();
  if (panels.size > MAX_PANELS && oldest !== undefined) panels.delete(oldest);
}

/** Whether a read ahead costs nothing: the computer answers over a link that is up, and its list is live. */
function isReachableNow(machine: MachineConnectionTarget): boolean {
  if (isDemoMachine(machine)) return false;
  if (isCloudBoxMachineId(machine.id)) {
    const entry = cloudBoxEntryOfMachine(machine.id);
    if (entry === null || !isReachable(entry.box.state)) return false;
  }
  const link = chatMachineLink(machine);
  if (link.current() !== 'socket' || link.silentSince() !== null) return false;
  const inventory = useInventoryStore.getState().inventoriesByMachineId[machine.id];
  return inventory !== undefined && inventory.summary !== null && !inventory.fromCache && inventory.lastError === null;
}

/** Reads a coordinator's panel when its menu opens, so the panel stands there at once. */
export function readPanelAhead(machine: MachineConnectionTarget, projectId: string, sessionId: string): void {
  const ids = { machineId: machine.id, projectId, sessionId };
  const key = keyOf(ids);
  if (readingAhead.has(key) || readingAhead.size >= MAX_READS_AHEAD || !isReachableNow(machine)) return;
  if (Date.now() - (panels.get(key)?.at ?? 0) < FRESH_MS) return;
  const start = readStart(ids);
  readingAhead.add(key);
  void chatMachineLink(machine)
    .passiveRequest('coordinatorControlPanel', { op: 'read', projectId, sessionId, room: true }, READ_TIMEOUT_MS)
    .then((sent) => {
      if (sent.kind !== 'answered' || sent.answer.error !== null) return;
      const panel = sent.answer.result as Panel | null;
      if (panel?.draft) keepPanel(ids, panel, start);
    })
    .catch(() => undefined)
    .finally(() => readingAhead.delete(key));
}
