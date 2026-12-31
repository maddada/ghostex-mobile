/**
 * A second Easy Connect key for a computer that was added over SSH or Tailscale, so a new tunnel can be made beside the one
 * in use.
 *
 * CDXC:RemotePairing 2026-12-31 WHY:
 * Two tunnels with one key starve each other (easyConnectLinkKeyState.ts), and such a computer accepts only the one key it
 * was paired with. When the phone moved from Wi-Fi to mobile data, the new tunnel had to wait until the old one was known
 * to be dead: 5.8 of the 7 s until the chat was back. The computer keeps a second key per paired phone, which the phone
 * registers itself (`/api/registerEasyConnectClientKey`) and which leaves with the phone's row; one paired through Easy
 * Connect uses it already. App builds that repair the tunnel in place (`sideDials`) need only one.
 *
 * The computer restarts its Easy Connect helper for a new key, which cuts off every device that is connected through it. So
 * a phone registers one right after the pairing, which restarts the helper anyway. One paired before does it only if it
 * reaches the computer over Easy Connect, once, as the person leaves the app and nothing is on its way.
 * SEE-ALSO: src/remote/slotDial.ts (which slot has which key), server/src/remote_access/paired_devices.rs.
 */

import { AppState } from 'react-native';

import { GhostexNative } from '../../modules/ghostex-native/src';
import { currentSlot, hasSideDials, slotId, spareKeySlot } from '../../modules/ghostex-native/src/connectionSlots';
import { logAppEvent } from '../app/appLog';
import { chatLinkKeptInBackground, chatMachineLink, chatWritesEnd } from '../chat/rust/machine-link';
import { connectionWouldLose, onLinkProgress } from '../remote/linkActivity';
import { oldConnectionRuns } from '../remote/oldConnection';
import { plainShellsOnLink } from '../remote/stallWatch';
import type { MachineConnectionTarget } from './credentials';
import { loadRegistered, nativeHasMachineKeys, saveRegistered } from './easyConnectLinkKeyState';
import { getActiveRoute, hasEasyConnectRoute } from './easyConnectRoute';
import { pairingEpoch, samePairing } from './pairingEpoch';

const RPC_TIMEOUT_MS = 15_000;

/**
 * The computer restarts its helper for the pairing and once more for the second key. Other devices need about 15 s to
 * notice the first restart, so within that time the second costs them nothing more.
 */
const JUST_PAIRED_MS = 15_000;

/**
 * How long after the person left the app the computer may still be asked. The phone's system freezes the app soon after,
 * and what waited until then would go out as they come back to the chat.
 */
const LEAVING_MS = 5_000;

/** Why the key can't be registered now; null when it can. */
type NotNow = () => string | null;

/** The computers whose second key is still to be registered, with how to try it now. */
const waiting = new Map<string, (notNow: NotNow) => void>();
const pairedAt = new Map<string, number>();

/** The computer has just taken this phone's first key, and restarted its helper for it. */
export function noteNewEasyConnectPairing(machineId: string): void {
  pairedAt.set(machineId, Date.now());
}

/**
 * Registers the second key right after a pairing, or else the next time the person leaves the app and the computer can be
 * cut off for a moment. `redial` reconnects it, should they be back already.
 */
export function registerSpareKeyWhenQuiet(
  machine: MachineConnectionTarget,
  register: string,
  redial: (machineId: string) => void,
): void {
  const { id } = machine;
  if (machine.transport === 'tailcat' || !hasEasyConnectRoute(machine)) return;
  if (!nativeHasMachineKeys() || hasSideDials(GhostexNative)) return;
  if (!waiting.has(id)) {
    const ask = (notNow: NotNow): void => {
      registerSpareKey(machine, register, redial, notNow).then(
        (settled) => {
          if (!settled) return;
          subscription.remove();
          waiting.delete(id);
        },
        (error: unknown) =>
          logAppEvent(`Easy Connect: ${id} has no second key (${error instanceof Error ? error.message : String(error)})`),
      );
    };
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'background') return;
      const leftAt = Date.now();
      ask(() => (Date.now() - leftAt > LEAVING_MS ? 'it took too long' : whyNotCutOff(id)));
    });
    waiting.set(id, ask);
  }
  const justPaired = Date.now() - (pairedAt.get(id) ?? -Infinity) < JUST_PAIRED_MS;
  pairedAt.delete(id);
  if (!justPaired) return;
  waiting.get(id)?.(() => {
    if (getActiveRoute(id) === 'easyConnect') return 'it is on Easy Connect';
    return oldConnectionRuns(id) ? 'an earlier connection still runs' : null;
  });
}

/** Why the computer's Easy Connect helper may not restart now, apart from what is just on its way. */
function whyNotCutOff(id: string): string | null {
  if (AppState.currentState !== 'background') return 'the person is back';
  if (getActiveRoute(id) !== 'easyConnect') return 'it is not on Easy Connect';
  if (chatLinkKeptInBackground(id)) return 'Voice mode is on';
  if (oldConnectionRuns(id)) return 'an earlier connection still runs';
  return plainShellsOnLink(id) > 0 ? 'a terminal is open' : null;
}

/**
 * Resolves once nothing that would be lost is on its way over the computer's connection. The app itself sends a few things
 * as it is left. It waits for their answers, not for a time: timers stand still in the background.
 */
async function nothingOnItsWay(id: string): Promise<void> {
  for (;;) {
    const written = chatWritesEnd(id);
    if (written !== null) await written;
    else if (connectionWouldLose(currentSlot(id))) await new Promise<void>((resolve) => onLinkProgress(id, resolve));
    else return;
  }
}

/** Registers it unless `notNow` has a reason. Answers false when it has to be tried again the next time the person leaves. */
async function registerSpareKey(
  machine: MachineConnectionTarget,
  register: string,
  redial: (machineId: string) => void,
  notNow: NotNow,
): Promise<boolean> {
  const { id } = machine;
  const slot = spareKeySlot(id);
  const accepted = await loadRegistered();
  const own = accepted[id];
  if (own === undefined || accepted[slot] !== undefined) return true;
  const epoch = pairingEpoch(id);
  const held = async (): Promise<boolean> => {
    let why = notNow();
    if (why === null) {
      await nothingOnItsWay(id);
      why = notNow();
    }
    if (why !== null) logAppEvent(`Easy Connect: ${id} gets no second key now (${why})`);
    return why !== null;
  };
  if (await held()) return false;
  const link = chatMachineLink(machine);
  const paired = await link.rpc('pairedDevices', {}, RPC_TIMEOUT_MS);
  if (paired.error !== null) {
    logAppEvent(`Easy Connect: ${id} gets no second key now (${paired.error.code ?? 'error'})`);
    return false;
  }
  // The key registered before is replaced. Only where that is not the one in use may another be registered.
  if (!pairedWith(paired.result, own)) {
    logAppEvent(`Easy Connect: ${id} gets no second key (it was paired with another one)`);
    return true;
  }
  const publicKey = await GhostexNative.tailcatMachineClientKey!(slotId(slot));
  // Once more: a message leaves a moment after its draft was saved, and the person may be back. What leaves even later still
  // gets through: the computer restarts its helper a second after its answer (`answer_before_restart` in supervisor.rs).
  if (await held()) return false;
  if (!samePairing(id, epoch)) return true;
  const answer = await link.rpc(register, { clientKey: publicKey }, RPC_TIMEOUT_MS);
  if (answer.error !== null) {
    logAppEvent(`Easy Connect: ${id} did not take a second key (${answer.error.code ?? 'error'})`);
    return true;
  }
  if (!samePairing(id, epoch)) return true;
  await saveRegistered((current) => ({ ...current, [slot]: publicKey }));
  logAppEvent(`Easy Connect: ${id} takes a second tunnel beside the first now`);
  const { changed } = (answer.result ?? {}) as { changed?: unknown };
  if (changed !== false && getActiveRoute(id) === 'easyConnect') redial(id);
  return true;
}

/** Whether the computer's list of paired devices has `key` as the one a device was paired with. */
export function pairedWith(answer: unknown, key: string): boolean {
  const devices = (answer as { devices?: unknown } | null)?.devices;
  return (
    Array.isArray(devices) &&
    devices.some(
      (device: { tailcatClientKey?: unknown; status?: unknown } | null) =>
        device !== null && device.tailcatClientKey === key && device.status !== 'legacy',
    )
  );
}
