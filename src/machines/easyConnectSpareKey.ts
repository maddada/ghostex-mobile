/**
 * A second Easy Connect key for a computer that was added over SSH or Tailscale, so a new tunnel can be made beside the one
 * in use.
 *
 * CDXC:RemotePairing 2026-12-31 WHY:
 * Two tunnels with one key starve each other (easyConnectLinkKeyState.ts), and such a computer accepts only the one key it
 * was paired with. When the phone moved from Wi-Fi to mobile data, the new tunnel had to wait until the old one was known
 * to be dead: 5.8 of the 7 s until the chat was back. The computer keeps a second key per paired phone, which the phone
 * registers itself (`/api/registerEasyConnectClientKey`) and which leaves with the phone's row; one paired through Easy
 * Connect uses it already. The computer restarts its Easy Connect helper for a new key, which ends what goes through it, so
 * over Easy Connect the key is registered when the person leaves the app, never while they use it. App builds that repair the tunnel in place (`sideDials`) need only one.
 * SEE-ALSO: src/remote/slotDial.ts (which slot has which key), server/src/remote_access/paired_devices.rs.
 */

import { AppState } from 'react-native';

import { GhostexNative } from '../../modules/ghostex-native/src';
import { currentSlot, hasSideDials, slotId, spareKeySlot } from '../../modules/ghostex-native/src/connectionSlots';
import { logAppEvent } from '../app/appLog';
import { chatLinkKeptInBackground, chatMachineLink } from '../chat/rust/machine-link';
import { connectionOwes } from '../remote/linkActivity';
import { plainShellsOnLink } from '../remote/stallWatch';
import type { MachineConnectionTarget } from './credentials';
import { loadRegistered, nativeHasMachineKeys, saveRegistered } from './easyConnectLinkKeyState';
import { getActiveRoute, hasEasyConnectRoute } from './easyConnectRoute';
import { pairingEpoch, samePairing } from './pairingEpoch';

/** After the handshake: what the person opened comes first. */
export const SPARE_KEY_DELAY_MS = 15_000;
const RPC_TIMEOUT_MS = 15_000;

const waiting = new Set<string>();

/** Registers the second key some time after a handshake, once per computer. `redial` reconnects one reached over Easy Connect. */
export function spareKeySoon(machine: MachineConnectionTarget, register: string, redial: (machineId: string) => void): void {
  const { id } = machine;
  if (machine.transport === 'tailcat' || !hasEasyConnectRoute(machine) || waiting.has(id)) return;
  if (!nativeHasMachineKeys() || hasSideDials(GhostexNative)) return;
  waiting.add(id);
  setTimeout(() => {
    void registerSpareKey(machine, register, redial)
      .catch((error: unknown) =>
        logAppEvent(`Easy Connect: ${id} has no second key (${error instanceof Error ? error.message : String(error)})`),
      )
      .finally(() => waiting.delete(id));
  }, SPARE_KEY_DELAY_MS);
}

/** Resolves once the person has left the app. */
function inBackground(): Promise<void> {
  if (AppState.currentState === 'background') return Promise.resolve();
  return new Promise((resolve) => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'background') return;
      subscription.remove();
      resolve();
    });
  });
}

async function registerSpareKey(
  machine: MachineConnectionTarget,
  register: string,
  redial: (machineId: string) => void,
): Promise<void> {
  const { id } = machine;
  const slot = spareKeySlot(id);
  const accepted = await loadRegistered();
  const own = accepted[id];
  if (own === undefined || accepted[slot] !== undefined) return;
  const epoch = pairingEpoch(id);
  const direct = (): boolean => getActiveRoute(id) === 'tailscale';
  const free = (): boolean =>
    direct() ||
    (AppState.currentState === 'background' &&
      !chatLinkKeptInBackground(id) &&
      !connectionOwes(currentSlot(id)) &&
      plainShellsOnLink(id) === 0);
  if (!direct()) await inBackground();
  if (!free()) return;
  const link = chatMachineLink(machine);
  const paired = await link.rpc('pairedDevices', {}, RPC_TIMEOUT_MS);
  // The key registered before is replaced. Only where that is not the one in use may another be registered.
  if (paired.error !== null || !pairedWith(paired.result, own)) return;
  const publicKey = await GhostexNative.tailcatMachineClientKey!(slotId(slot));
  if (!free() || !samePairing(id, epoch)) return;
  const answer = await link.rpc(register, { clientKey: publicKey }, RPC_TIMEOUT_MS);
  if (answer.error !== null) {
    logAppEvent(`Easy Connect: ${id} did not take a second key (${answer.error.code ?? 'error'})`);
    return;
  }
  if (!samePairing(id, epoch)) return;
  await saveRegistered((current) => ({ ...current, [slot]: publicKey }));
  logAppEvent(`Easy Connect: ${id} takes a second tunnel beside the first now`);
  const { changed } = (answer.result ?? {}) as { changed?: unknown };
  if (changed !== false && getActiveRoute(id) === 'easyConnect') redial(id);
}

/** Whether the computer's list of paired devices has `key` as the one a device was paired with. */
export function pairedWith(answer: unknown, key: string): boolean {
  const devices = (answer as { devices?: unknown } | null)?.devices;
  return (
    Array.isArray(devices) &&
    devices.some((device: { tailcatClientKey?: unknown; status?: unknown } | null) =>
      device !== null && device.tailcatClientKey === key && device.status !== 'legacy',
    )
  );
}
