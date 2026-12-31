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
import { chatLinkKeptInBackground, chatMachineLink } from '../chat/rust/machine-link';
import { connectionOwes } from '../remote/linkActivity';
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

/** The computers whose second key is still to be registered, with how to try it now. */
const waiting = new Map<string, (may: () => boolean) => void>();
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
    let asking = false;
    const ask = (may: () => boolean): void => {
      if (asking) return;
      asking = true;
      registerSpareKey(machine, register, redial, may)
        .catch((error: unknown) => {
          logAppEvent(`Easy Connect: ${id} has no second key (${error instanceof Error ? error.message : String(error)})`);
          return false;
        })
        .then((settled) => {
          asking = false;
          if (!settled) return;
          subscription.remove();
          waiting.delete(id);
        });
    };
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') ask(() => mayBeCutOff(id));
    });
    waiting.set(id, ask);
  }
  const justPaired = Date.now() - (pairedAt.get(id) ?? -Infinity) < JUST_PAIRED_MS;
  pairedAt.delete(id);
  if (justPaired) waiting.get(id)?.(() => getActiveRoute(id) !== 'easyConnect');
}

/** Whether nothing goes over the computer's Easy Connect helper now. Looked at, not waited for: timers stand still. */
function mayBeCutOff(id: string): boolean {
  return (
    AppState.currentState === 'background' &&
    getActiveRoute(id) === 'easyConnect' &&
    !chatLinkKeptInBackground(id) &&
    !oldConnectionRuns(id) &&
    !connectionOwes(currentSlot(id)) &&
    plainShellsOnLink(id) === 0
  );
}

/** Registers it if `may` allows. Answers false when it has to be tried again the next time the person leaves the app. */
async function registerSpareKey(
  machine: MachineConnectionTarget,
  register: string,
  redial: (machineId: string) => void,
  may: () => boolean,
): Promise<boolean> {
  const { id } = machine;
  const slot = spareKeySlot(id);
  const accepted = await loadRegistered();
  const own = accepted[id];
  if (own === undefined || accepted[slot] !== undefined) return true;
  const epoch = pairingEpoch(id);
  if (!may()) return false;
  const link = chatMachineLink(machine);
  const paired = await link.rpc('pairedDevices', {}, RPC_TIMEOUT_MS);
  if (paired.error !== null) return false;
  // The key registered before is replaced. Only where that is not the one in use may another be registered.
  if (!pairedWith(paired.result, own)) return true;
  const publicKey = await GhostexNative.tailcatMachineClientKey!(slotId(slot));
  if (!samePairing(id, epoch)) return true;
  if (!may()) return false;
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
