/**
 * Which computers can't be reached right now, and when their list was last read. The Sessions page dims their chats
 * from this (components/sessions/AwayMark.tsx), and their menu opens a card about them
 * (screens/sessions-screen/AwayCard.tsx).
 *
 * CDXC:RemoteMachines 2026-12-28 DECISION:
 * The user called the red "Can't reach W · list from 14 min ago" above the list "very ugly" and picked, of six looks,
 * the dimmed chats, shown "After 1 minute", so short drops (a Ghostex that restarts) stay silent. Then, of what still
 * stood there: "i thought we agreed we show the sessions dimmed and that's it no saying can't connect in red at the
 * top", and "no machine icon on the lines". So a chat whose computer can't be reached is dim and that is all: no line
 * above any list, no crossed-out laptop on the row, no "not live" on a closed project. This supersedes those two marks
 * of the same day and, for such a computer, the alert line of 2026-12-06 (screens/sessions-screen/MachineNotice.tsx).
 */

import { AppState } from 'react-native';
import { create } from 'zustand';

import { isDemoMachine } from '../demo/identity';
import { LOADED_AT_HEARTBEAT_MS, useInventoryStore } from '../inventory/store';
import { enabledMachines, useMachinesStore } from './store';

/** A list this old is no longer live. An unchanged list notes that it was read only every 30 s, which comes on top. */
const AWAY_AFTER_MS = 60_000 + LOADED_AT_HEARTBEAT_MS;
/** The first try after the app comes back often fails before the phone's own network is up; the next one settles it. */
const SETTLE_MS = 5_000;
const INTERNET_CHECK_EVERY_MS = 15_000;
const INTERNET_CHECK_TIMEOUT_MS = 5_000;
/** Ghostex's own servers; any answer at all says the phone is online. */
const INTERNET_CHECKS = ['https://ota.ghostex.dev', 'https://ghostex.dev'];

type AwayComputers = {
  /** When the list of each computer that can't be reached was last read (epoch ms), by machine id. */
  away: Readonly<Record<string, number>>;
  /** Every computer is away because the phone itself has no internet. */
  phoneOffline: boolean;
};

export const useAwayComputersStore = create<AwayComputers>(() => ({ away: {}, phoneOffline: false }));

/** When each failing computer's first failure since its last answer came in. */
const failingSince = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
let internetTimer: ReturnType<typeof setTimeout> | null = null;

async function answers(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), INTERNET_CHECK_TIMEOUT_MS);
  try {
    await fetch(url, { method: 'HEAD', cache: 'no-store', signal: controller.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

/** Asked only while every computer is away: with one that answers, the phone's own network is not the reason. */
function watchInternet(everyComputerAway: boolean): void {
  if (!everyComputerAway) {
    if (internetTimer !== null) clearTimeout(internetTimer);
    internetTimer = null;
    if (useAwayComputersStore.getState().phoneOffline) useAwayComputersStore.setState({ phoneOffline: false });
    return;
  }
  if (internetTimer !== null) return;
  const check = async (): Promise<void> => {
    const mine = internetTimer;
    if (AppState.currentState === 'active') {
      const online = (await Promise.all(INTERNET_CHECKS.map(answers))).some(Boolean);
      // A computer answered meanwhile, so nothing waits for this any more.
      if (internetTimer !== mine) return;
      useAwayComputersStore.setState({ phoneOffline: !online });
    }
    internetTimer = setTimeout(() => void check(), INTERNET_CHECK_EVERY_MS);
  };
  internetTimer = setTimeout(() => void check(), 0);
}

function update(): void {
  const now = Date.now();
  const inventories = useInventoryStore.getState().inventoriesByMachineId;
  for (const machineId of [...failingSince.keys()]) {
    if (inventories[machineId]?.lastError == null) failingSince.delete(machineId);
  }
  const away: Record<string, number> = {};
  let nextDue = Infinity;
  for (const [machineId, inventory] of Object.entries(inventories)) {
    if (inventory.lastError === null) continue;
    const failing = failingSince.get(machineId) ?? now;
    failingSince.set(machineId, failing);
    if (inventory.summary === null) continue;
    const readAt = inventory.loadedAt ?? inventory.cachedAt ?? failing;
    const due = Math.max(readAt + AWAY_AFTER_MS, failing + SETTLE_MS);
    if (due <= now) away[machineId] = readAt;
    else nextDue = Math.min(nextDue, due);
  }
  const before = useAwayComputersStore.getState().away;
  const ids = Object.keys(away);
  if (ids.length !== Object.keys(before).length || ids.some((id) => before[id] !== away[id])) {
    useAwayComputersStore.setState({ away });
  }
  const computers = enabledMachines(useMachinesStore.getState()).filter((machine) => !isDemoMachine(machine));
  watchInternet(
    ids.length > 0 && computers.every(({ id }) => away[id] !== undefined || inventories[id]?.lastError != null),
  );
  if (timer !== null) clearTimeout(timer);
  timer = nextDue === Infinity ? null : setTimeout(update, nextDue - now + 20);
}

useInventoryStore.subscribe((state, before) => {
  if (state.inventoriesByMachineId !== before.inventoriesByMachineId) update();
});
