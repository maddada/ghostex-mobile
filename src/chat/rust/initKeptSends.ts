/** When the messages this phone keeps for a computer go (`keptSends.ts`): at every sign that the phone reaches it. */

import { AppState } from 'react-native';

import { useInventoryStore } from '../../inventory/store';
import { useMachinesStore } from '../../machines/store';
import { onComputerAnswers } from './computer';
import { acquireRustChatHost, rustChatOpen } from './host';
import { createKeptSends } from './keptSends';
import { sweepPictures, withPendingPictures } from './pictureQueue';
import { readRecord, scanRecords } from './storage';

/** The messages that are not delivered yet (gx-chat-core `composer/unsend.rs`). */
const STORE = 'unsend';

type Inventories = ReturnType<typeof useInventoryStore.getState>['inventoriesByMachineId'];

function isThere(machineId: string, inventories: Inventories = useInventoryStore.getState().inventoriesByMachineId) {
  const inventory = inventories[machineId];
  return inventory?.hasLoaded === true && !inventory.fromCache && inventory.lastError === null;
}

let started = false;

export function initKeptSends(): void {
  if (started) return;
  started = true;
  sweepPictures();
  const machineOf = (machineId: string) =>
    useMachinesStore.getState().machines.find((candidate) => candidate.id === machineId);
  const kept = createKeptSends({
    scan: async (prefix) => {
      const records = await scanRecords(STORE, prefix, Date.now());
      try {
        return withPendingPictures(prefix, records);
      } catch {
        return records;
      }
    },
    read: (suffix) => readRecord({ store: STORE, suffix }, Date.now()),
    isOpen: (machineId, chat) => {
      const machine = machineOf(machineId);
      return machine !== undefined && rustChatOpen({ machine, ...chat });
    },
    open: (machineId, chat) => {
      const machine = machineOf(machineId);
      if (machine === undefined || machine.disabled === true) return null;
      const { host, release } = acquireRustChatHost({ machine, ...chat });
      // Nobody sees it; a screen that opens the chat meanwhile shows it (`NativeChatScreen`).
      host.setShown(false);
      return release;
    },
    isThere: (machineId) => isThere(machineId),
    pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
  });
  for (const { id } of useMachinesStore.getState().machines) if (isThere(id)) void kept.send(id);
  useInventoryStore.subscribe((state, previous) => {
    if (state.inventoriesByMachineId === previous.inventoriesByMachineId) return;
    for (const machineId of Object.keys(state.inventoriesByMachineId)) {
      if (isThere(machineId, state.inventoriesByMachineId) && !isThere(machineId, previous.inventoriesByMachineId)) {
        void kept.send(machineId);
      }
    }
  });
  // Its connection is back, also when the list never noticed that it was gone.
  onComputerAnswers((machineId) => void kept.send(machineId));
  AppState.addEventListener('change', (state) => {
    if (state !== 'active') return;
    for (const { id } of useMachinesStore.getState().machines) if (isThere(id)) void kept.send(id);
  });
}
