/**
 * Registers this phone's own Easy Connect key with each computer that can take one, after that
 * computer's handshake (CDXC:RemotePairing 2026-11-10 in easyConnectLinkKeyState.ts). Installed from
 * the app's root, apart from the connection code, which only reads the result.
 */

import { AppState } from 'react-native';

import { GhostexNative } from '../../modules/ghostex-native/src';
import { logAppEvent } from '../app/appLog';
import { ensureConnected } from '../remote/connection';
import { chatMachineLink, onChatLinkHandshake } from '../chat/rust/machine-link';
import type { MachineConnectionTarget } from './credentials';
import { loadRegistered, nativeHasMachineKeys, saveRegistered } from './easyConnectLinkKeyState';
import { hasEasyConnectRoute, useMachineRoutes } from './easyConnectRoute';
import { registerSpareKeyWhenQuiet } from './easyConnectSpareKey';
import { pairingEpoch, samePairing } from './pairingEpoch';
import { enabledMachines, useMachinesStore } from './store';

/** gxserver's capability for `/api/registerEasyConnectClientKey`. */
export const EASY_CONNECT_CLIENT_KEYS_CAPABILITY = 'easyConnectClientKeys';
const REGISTER_ENDPOINT = 'registerEasyConnectClientKey';
const REGISTER_TIMEOUT_MS = 15_000;

/**
 * How long the computer still serves the connection after it has answered: it starts its Easy Connect helper again with the
 * new key a second later (`answer_before_restart` in server/src/tailcat/supervisor.rs).
 */
const SERVED_ON_MS = 1_000;

const registering = new Set<string>();

/** Resolves when the computer is about to cut `machineId` off, or as soon as its connection ends or the person leaves the app. */
function servedOn(machineId: string): Promise<void> {
  // Timers stand still in the background: the switch would wait until the person is back.
  if (AppState.currentState === 'background') return Promise.resolve();
  return new Promise((resolve) => {
    const over = (): void => {
      clearTimeout(timer);
      connection.remove();
      app.remove();
      resolve();
    };
    const timer = setTimeout(over, SERVED_ON_MS);
    const connection = GhostexNative.addListener('onConnectionState', (event) => {
      if (event.machineId === machineId && event.state !== 'connected') over();
    });
    const app = AppState.addEventListener('change', (next) => {
      if (next === 'background') over();
    });
  });
}

async function registerLinkKey(
  machine: MachineConnectionTarget,
  capabilities: readonly string[],
  redial: (machineId: string) => void,
): Promise<void> {
  const usesEasyConnect = machine.transport === 'tailcat' || hasEasyConnectRoute(machine);
  if (!usesEasyConnect || !nativeHasMachineKeys()) return;
  if (!capabilities.includes(EASY_CONNECT_CLIENT_KEYS_CAPABILITY) || registering.has(machine.id)) return;
  registering.add(machine.id);
  // The computer that takes the key is the one the entry is paired with now; one it was paired
  // with before must not mark the key as accepted here (machines/pairingEpoch.ts).
  const epoch = pairingEpoch(machine.id);
  try {
    const publicKey = await GhostexNative.tailcatMachineClientKey!(machine.id);
    if ((await loadRegistered())[machine.id] === publicKey) return;
    // The handshake can come straight through the tunnel, before the sign-in is done (remote/gxserverPort.ts); the
    // computer's restart of its helper would cut that sign-in off, which looks like a refused one.
    await ensureConnected(machine);
    const answer = await chatMachineLink(machine).rpc(REGISTER_ENDPOINT, { clientKey: publicKey }, REGISTER_TIMEOUT_MS);
    if (answer.error !== null && answer.error !== undefined) {
      logAppEvent(`Easy Connect: ${machine.id} kept its shared key (${answer.error.code ?? 'error'})`);
      return;
    }
    const onTunnel = (): boolean =>
      machine.transport === 'tailcat' || useMachineRoutes.getState().active[machine.id] === 'easyConnect';
    /**
     * CDXC:RemotePairing 2027-01-01 WHY:
     * The bridge closes a computer's tunnel as soon as its key changes, and until the computer has restarted its helper
     * it turns the new key away. Switched at once, a computer just paired lost its good connection 40 ms after the
     * sessions list had opened and was back 2.5 s later (the user's phone, 1 January). So the first list still comes over
     * the connection there is. `changed: false`: it had the key already and restarts nothing.
     */
    const { changed } = (answer.result ?? {}) as { changed?: unknown };
    if (changed !== false && onTunnel()) await servedOn(machine.id);
    if (!samePairing(machine.id, epoch)) {
      logAppEvent(`Easy Connect: ${machine.id} was paired again while its own key was registered; not kept`);
      return;
    }
    // Not before: every dial takes the key that is saved here.
    await saveRegistered((current) => ({ ...current, [machine.id]: publicKey }));
    await GhostexNative.useTailcatMachineClientKey!(machine.id, true);
    // That ended an Easy Connect tunnel: dial again straight away, without dropping an active Tailscale/SSH link.
    if (onTunnel()) redial(machine.id);
  } catch (error) {
    logAppEvent(
      `Easy Connect: ${machine.id} kept its shared key (${error instanceof Error ? error.message : String(error)})`,
    );
  } finally {
    registering.delete(machine.id);
  }
}

let installed = false;

/**
 * Registers each Easy Connect computer's own key after its handshake; `redial` reconnects it on the new key, and
 * `redialLater` once the computer has restarted its helper for a second one (easyConnectSpareKey.ts).
 */
export function installEasyConnectLinkKeys(
  redial: (machineId: string) => void,
  redialLater: (machineId: string) => void,
): void {
  if (installed) return;
  installed = true;
  onChatLinkHandshake((machine, capabilities) => {
    void registerLinkKey(machine, capabilities, redial);
    if (capabilities.includes(EASY_CONNECT_CLIENT_KEYS_CAPABILITY)) {
      registerSpareKeyWhenQuiet(machine, REGISTER_ENDPOINT, redialLater);
    }
  });
  if (!nativeHasMachineKeys()) return;
  // The handshake runs when a chat or Voice first needs the computer; one that is only listed would never
  // register. A connected Easy Connect computer without its own key yet is asked here instead.
  GhostexNative.addListener('onConnectionState', (event) => {
    if (event.state !== 'connected') return;
    const machine = enabledMachines(useMachinesStore.getState()).find((entry) => entry.id === event.machineId);
    if (machine === undefined || machine.transport !== 'tailcat') return;
    void loadRegistered().then((accepted) => {
      if (accepted[machine.id] === undefined) void chatMachineLink(machine).route();
    });
  });
}
