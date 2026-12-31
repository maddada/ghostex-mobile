/**
 * Finds out whether a computer still takes this phone's second Easy Connect key (machines/easyConnectSpareKey.ts).
 *
 * CDXC:RemotePairing 2026-12-31 WHY:
 * A key the computer no longer takes is not refused, it just gets no answer, as at a relay that is down. It was noticed
 * only where the first key got through at the same address beside it, twice in a row. With several addresses the first key
 * connects at another one, so it never was, and every change of network waited until the old connection was known to be
 * dead. Now, once the first key got through where the second had not, the second gets a tunnel of its own to that same
 * address, without a sign-in. The bridge gives it 20 s and several tries. If it stays silent while the connection in use
 * answers, the key is forgotten, and registered again the next time the person leaves the app. A wrong verdict, as with a
 * relay that was down just then, costs little: the computer still has the key and does not restart its helper for it.
 */

import { AppState } from 'react-native';

import { GhostexNative } from '../../modules/ghostex-native/src';
import { currentSlot, slotBusy, slotId, spareKeySlot } from '../../modules/ghostex-native/src/connectionSlots';
import { logAppEvent } from '../app/appLog';
import { forgetSpareKey } from '../machines/easyConnectLinkKeyState';
import { slotEmptied, tunnelWithSpareKey, withinDeadline } from './slotDial';

/** The dial that got no answer with the key ends first; on the iPhone that can take a while. */
const KEY_FREE_MS = 30_000;
const LOOK_MS = 100;
const ANSWER_MS = 5_000;
/** Native tries for 20 s. A tunnel that failed much sooner never asked the computer. */
const ASKED_MS = 15_000;
/** A dial that needs the key waits this long for it at the most. */
const GIVE_WAY_MS = 1_000;

/**
 * The check under way. One at a time for all computers: before 15.2 each holds one of the iPhone's few threads. A computer
 * that was passed over has its turn after the next change of network.
 */
let check: { machineId: string; end(): void } | null = null;

/** Asks `machineId` at `address`, where its first key has just got through. The connection in use goes on meanwhile. */
export async function checkSpareKey(machineId: string, address: string, port: number): Promise<void> {
  if (check !== null) return;
  const slot = spareKeySlot(machineId);
  let over = false;
  let endTunnel: (() => void) | null = null;
  const end = (): void => {
    if (over) return;
    over = true;
    leaving.remove();
    check = null;
    endTunnel?.();
  };
  // Timers and tunnels stand still in the background: silence there says nothing.
  const leaving = AppState.addEventListener('change', (next) => {
    if (next !== 'active') end();
  });
  check = { machineId, end };
  try {
    for (const until = Date.now() + KEY_FREE_MS; slotBusy(slot) && !over && Date.now() < until; )
      await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
    const tunnel = over ? null : tunnelWithSpareKey(machineId, address, port);
    if (tunnel === null) return;
    endTunnel = tunnel.end;
    const askedAt = Date.now();
    if ((await tunnel.answered) || over || Date.now() - askedAt < ASKED_MS) return;
    const inUse = slotId(currentSlot(machineId));
    const lives = await GhostexNative.exec(inUse, 'echo x', ANSWER_MS).then(
      () => true,
      () => false,
    );
    if (!lives || over) return;
    logAppEvent(`Easy Connect: ${machineId} no longer takes this phone's second key; it is registered again`);
    await forgetSpareKey(machineId);
  } finally {
    end();
  }
}

/** A dial begins that may need the key: the check gives way, and says nothing. */
export async function endSpareKeyCheck(machineId: string): Promise<void> {
  if (check?.machineId !== machineId) return;
  check.end();
  await withinDeadline(slotEmptied(spareKeySlot(machineId), GIVE_WAY_MS), GIVE_WAY_MS);
}
