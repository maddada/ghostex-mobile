/**
 * Whether a computer's Tailscale connection carries more than small packets.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * On some networks large packets inside Tailscale vanish while small ones pass. The sign-in is small enough to get
 * through, so Tailscale won every race, and the first large answer (the sessions list, a chat) never came and held up
 * all that followed on the connection. It was replaced by the next one over Tailscale, without end, though Easy Connect
 * worked beside it. The order stays: Tailscale first, Easy Connect where Tailscale doesn't answer (routeChoice.ts,
 * CDXC:RemotePairing 2026-11-13). After such a connection Tailscale has answered only once a full-sized answer came.
 * SEE-ALSO: src/remote/connection.ts (`planDial`), src/app/routeMoveBack.ts.
 */

import { AppState } from 'react-native';

import { GhostexNative } from '../../modules/ghostex-native/src';
import { machineOfSlot, slotId } from '../../modules/ghostex-native/src/connectionSlots';
import { cachedRemoteEnvironment } from './commands';
import { severalPacketsCameAt } from './linkActivity';

/** A connection that went silent this soon after it came up may never have carried a large answer. */
const YOUNG_MS = 60_000;
/** Several full packets, yet no more than a new connection sends in one go. */
const PROOF_BYTES = 8 * 1024;
const PROOF_WAIT_MS = 8_000;

/** Since when each computer's Tailscale connection is in use, while nothing else explains why it would go silent. */
const upSince = new Map<string, number>();
let listening = false;
const doubted = new Set<string>();

/** `machineId`'s connection in use is a new one; `route` is the way it goes, for a computer with two. */
export function noteRouteInUse(machineId: string, route: 'tailscale' | 'easyConnect'): void {
  if (route === 'tailscale') upSince.set(machineId, Date.now());
  else upSince.delete(machineId);
  if (listening) return;
  listening = true;
  AppState.addEventListener('change', (next) => {
    if (next !== 'background') return;
    upSince.clear();
    onlySlow.clear();
  });
}

/** The network changed: silence on the connection in use now says nothing about what Tailscale carries. */
export function noteRouteDisturbed(machineId: string): void {
  upSince.delete(machineId);
  onlySlow.delete(machineId);
}

/**
 * Computers whose Tailscale connection was given up for Easy Connect and still answered.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * The phone goes back to Tailscale as soon as that reaches the computer (CDXC:RemotePairing 2026-11-13 in
 * src/machines/routeChoice.ts). On a slow one, the next large answer would look like silence again, and the phone would
 * change ways every few seconds. So a Tailscale that proved to be only slow is waited for from then on, until the network
 * changes, the app leaves the front, or that wait too ends in silence.
 */
const onlySlow = new Set<string>();

export function noteRouteOnlySlow(machineId: string): void {
  onlySlow.add(machineId);
}

/** Whether to wait for `machineId`'s silent Tailscale; asked once per silence, so that a dead one is waited for once. */
export function routeIsOnlySlow(machineId: string): boolean {
  return onlySlow.delete(machineId);
}

/**
 * The connection in use got no answer: over Tailscale and still young, it makes the next one prove itself. Returns how to
 * take that back, for one that speaks up after all: a slow link is not a silent one.
 */
export function noteRouteSilent(machineId: string): () => void {
  const since = upSince.get(machineId);
  if (since === undefined || Date.now() - since >= YOUNG_MS || doubted.has(machineId)) return () => undefined;
  // It has carried full-sized answers, so something else silenced it.
  if (severalPacketsCameAt(machineId) >= since) return () => undefined;
  doubted.add(machineId);
  return () => void doubted.delete(machineId);
}

/** Resolves at once unless Tailscale is in doubt for `machineId`; then once a full-sized answer came over `connectionId`. */
export async function proveTailscale(machineId: string, connectionId: string): Promise<void> {
  if (!doubted.has(machineId)) return;
  const { stdout } = await GhostexNative.exec(connectionId, printBytes(machineId, PROOF_BYTES), PROOF_WAIT_MS);
  // Fewer bytes come from a shell that doesn't know the command, and say nothing against the way.
  if (stdout.length >= PROOF_BYTES * 0.9) doubted.delete(machineId);
}

/**
 * Resolves once the new connection `connectionId` has carried an answer, before it takes the place of one that may only be
 * slow: one of several packets where there is another way to the computer (`full`). Where there is none, one that brings
 * only small answers is still better than one that brings nothing.
 */
export async function carriesAnswer(machineId: string, connectionId: string, full: boolean): Promise<void> {
  await GhostexNative.exec(connectionId, full ? printBytes(machineId, PROOF_BYTES) : 'echo x', PROOF_WAIT_MS);
}

/** A command that prints about `bytes` bytes on `machineId`. */
export function printBytes(machineId: string, bytes: number): string {
  const line = 'x'.repeat(126);
  // Not known yet on a computer's very first connection: asked the POSIX way, which Windows answers with an error.
  return (cachedRemoteEnvironment(machineId)?.kind ?? 'posix') === 'posix'
    ? `yes ${line} | head -c ${bytes}`
    : `cmd /d /c "for /L %i in (1,1,${bytes / 128}) do @echo ${line}"`;
}

const MEASURE_BYTES = 128 * 1024;
const MEASURE_WAIT_MS = 15_000;

/** How long `MEASURE_BYTES` take over the connection in `slot`; null when the computer's shell can't say. */
export async function measureLink(slot: string): Promise<number | null> {
  const machineId = machineOfSlot(slot);
  const run = async (what: string): Promise<{ ms: number; bytes: number }> => {
    const startedAt = Date.now();
    const { stdout } = await GhostexNative.exec(slotId(slot), what, MEASURE_WAIT_MS);
    return { ms: Date.now() - startedAt, bytes: stdout.length };
  };
  try {
    const [echo, large] = await Promise.all([run('echo x'), run(printBytes(machineId, MEASURE_BYTES))]);
    return large.bytes < MEASURE_BYTES * 0.9 ? null : Math.max(0, large.ms - echo.ms);
  } catch {
    return null;
  }
}
