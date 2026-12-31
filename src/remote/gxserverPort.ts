/**
 * The phone's loopback port to a computer's gxserver.
 *
 * CDXC:RemoteMachines 2026-12-27 WHY:
 * User: "please make it INSTANT to connect". Over Easy Connect the tunnel is up about two seconds before the SSH
 * sign-in through it is done, and the computer's Easy Connect address serves the gxserver port as it is (pairing calls
 * it that way), with the same token. So the list, the chats and the notification feed go straight through the tunnel
 * (`openTailcatPort`, one tunnel with several ports: `OpenPort` in tailcat-bridge/bridge.go), and SSH, which terminals
 * and commands need, signs in beside them. Older apps, computers reached another way and a tunnel that does not carry
 * the port use the forward over SSH, as before.
 *
 * CDXC:RemotePairing 2026-12-27 DECISION:
 * Asked whether the phone may load the list 1 to 2 seconds before the SSH check of the computer is done (Q3200), the
 * user picked "Yes, use the fast way": only the Easy Connect key is checked first, and the SSH check "stops everything
 * if it fails". So the port goes ahead of SSH only for a computer's first connect of a run, only to load the list and
 * chats (everything else waits in `confirmed`, machine-link.ts), and only for `SSH_CHECK_MS`
 * (chat/rust/serverEndpoint.ts). If SSH fails before it has checked the computer, for any reason, the tunnel ends, and
 * SSH goes first until the computer is connected.
 * The lead applied that answer on 2026-12-31 to computers saved with Tailscale that also have Easy Connect, without asking
 * the user again, and with more limits: the person said yes to Easy Connect there on this phone, by a tap or by scanning
 * that computer's code (`personSaidYes`, machines/easyConnectRoute.ts), its key came by pairing or from the
 * computer once SSH had checked it (`checked`, machines/easyConnectAddresses.ts), Tailscale is off on this phone, and
 * SSH can only come through that same tunnel (`planDial`, connection.ts).
 */

import { AppState, Platform } from 'react-native';

import { GhostexNative, type ConnectionStateEvent } from '../../modules/ghostex-native/src';
import { GXSERVER_FORWARD_HOST } from '../chat/rust/serverEndpoint';
import type { MachineConnectionTarget } from '../machines/credentials';
import { hasEasyConnectRoute, tailscaleOnPhone } from '../machines/easyConnectRoute';
import { pairingEpoch, samePairing } from '../machines/pairingEpoch';
import { ensureConnected } from '../inventory/client';
import { earlyOutcomes, keepEarlyForward } from './earlyConnect';
import { endListFirst, listGoesFirst, onListFirstEnded, untilListGoesFirst } from './listFirst';
import { timed } from '../netlog/netlog';
import { onAttemptFailed, onSignInRefused } from './signInRefusal';

/** How often a port on the tunnel is asked for while the connection attempt has not begun the tunnel yet. */
const TUNNEL_POLL_MS = 100;
/** How long the tunnel's port is still waited for once SSH is up: it answers in a few ms, or is not there. */
const AFTER_CONNECT_MS = 300;
/** How often the phone looks whether Tailscale came on while a list goes first that may only do so without it. */
const TAILSCALE_LOOK_MS = 500;

type DirectPort = { remotePort: number; localPort: number; epoch: number };
const direct = new Map<string, DirectPort>();
/** The port being opened, by computer: everyone who asks meanwhile gets the same one, as each new one ends the last. */
const opening = new Map<string, { remotePort: number; port: Promise<number | null> }>();
/** Computers whose direct port carried nothing, or that refused the sign-in: SSH only until they are connected. */
const overSsh = new Set<string>();
/** Computers whose tunnel carries a port opened before SSH had checked the computer. */
const ahead = new Set<string>();
/** Computers SSH has checked in this run: their later connects wait for its check first. */
const checked = new Set<string>();

let listening = false;

function listen(): void {
  if (listening) return;
  listening = true;
  const end = (machineId: string): void => {
    ahead.delete(machineId);
    leaveToSsh(machineId);
    void GhostexNative.stopTailcatForward(machineId).catch(() => undefined);
  };
  /** SSH did not get through: nothing goes on beside it, not even while the next address or a second try is dialled. */
  const endAhead = (machineId: string): void => {
    if (ahead.has(machineId) || (opening.has(machineId) && !checked.has(machineId))) end(machineId);
    else leaveToSsh(machineId);
  };
  const onConnectionState = ({ machineId, state }: Pick<ConnectionStateEvent, 'machineId' | 'state'>): void => {
    if (state === 'connected') {
      overSsh.delete(machineId);
      noteChecked(machineId);
      return;
    }
    // A new dial may build another tunnel.
    direct.delete(machineId);
    if (state !== 'connecting') endAhead(machineId);
  };
  GhostexNative.addListener('onConnectionState', onConnectionState);
  // A connect made as the script started (earlyConnect.ts) can have ended before this listened.
  earlyOutcomes().forEach(onConnectionState);
  // A computer that turns the phone away over SSH (its key taken out, another host key) gets nothing around it either:
  // the tunnel ends, and with it every list, chat and feed that went straight through it.
  onSignInRefused(end);
  // Nor from one whose SSH never got far enough to say who it is.
  onAttemptFailed(endAhead);
  // The tunnel stays: SSH may still come through it.
  onListFirstEnded(leaveToSsh);
  AppState.addEventListener('change', (next) => {
    // iOS takes a suspended app's idle listeners away; the port is asked for again after.
    if (next === 'background' && Platform.OS === 'ios') direct.clear();
  });
}

function noteChecked(machineId: string): void {
  checked.add(machineId);
  ahead.delete(machineId);
}

/** Whether something is read from the computer that SSH has not checked yet. */
export function aheadOfSsh(machineId: string): boolean {
  return ahead.has(machineId);
}

/** From now on the computer is asked only over SSH, until it is connected. */
export function leaveToSsh(machineId: string): void {
  direct.delete(machineId);
  overSsh.add(machineId);
}

/** Whether a new port may be opened on the computer's tunnel now. */
function mayOpen(machine: MachineConnectionTarget): boolean {
  if (overSsh.has(machine.id)) return false;
  return machine.transport === 'tailcat' || listGoesFirst(machine.id);
}

/** Ends what goes first once Tailscale is on, or the phone can't tell any more. */
function watchTailscale(machineId: string): void {
  const timer = setInterval(() => {
    if (!ahead.has(machineId) || !listGoesFirst(machineId)) return clearInterval(timer);
    void tailscaleOnPhone().then((on) => {
      if (on !== false && ahead.has(machineId)) endListFirst(machineId);
    });
  }, TAILSCALE_LOOK_MS);
}

async function openDirect(machine: MachineConnectionTarget, remotePort: number): Promise<number | null> {
  if (!mayOpen(machine)) return null;
  const kept = keptPort(machine.id);
  if (kept?.remotePort === remotePort) return kept.localPort;
  const underWay = opening.get(machine.id);
  if (underWay?.remotePort === remotePort) return underWay.port;
  const epoch = pairingEpoch(machine.id);
  const port = (async () => {
    const opened = await timed(
      machine.id,
      'forward.open',
      () => GhostexNative.openTailcatPort?.(machine.id, remotePort) ?? Promise.resolve(null),
      { direct: true },
    ).catch(() => null);
    if (!opened || !mayOpen(machine) || !samePairing(machine.id, epoch)) return null;
    if (!checked.has(machine.id)) ahead.add(machine.id);
    if (machine.transport !== 'tailcat') watchTailscale(machine.id);
    direct.set(machine.id, { remotePort, localPort: opened.localPort, epoch });
    return opened.localPort;
  })();
  const entry = { remotePort, port };
  opening.set(machine.id, entry);
  void port.then(() => {
    if (opening.get(machine.id) === entry) opening.delete(machine.id);
  });
  return port;
}

/** The computer's direct port, unless its entry was paired again since. */
function keptPort(machineId: string): DirectPort | undefined {
  const kept = direct.get(machineId);
  return kept !== undefined && samePairing(machineId, kept.epoch) ? kept : undefined;
}

/**
 * The port through the tunnel of a computer that also has Tailscale, while its attempt lets the list go first; null once
 * SSH is there, or when it doesn't. One opened before stays in use until the connection changes.
 */
async function portWithTwoWays(
  machine: MachineConnectionTarget,
  remotePort: number,
  connecting: Promise<void>,
): Promise<number | null> {
  listen();
  let over = false;
  const ended = connecting.then(
    () => {
      over = true;
      noteChecked(machine.id);
      return null;
    },
    () => {
      over = true;
      return null;
    },
  );
  const { may, forget } = untilListGoesFirst(machine.id);
  await Promise.race([ended, may]);
  forget();
  while (!over && mayOpen(machine)) {
    const port = await Promise.race([openDirect(machine, remotePort), ended]);
    if (port !== null) return port;
    if (!over) await Promise.race([ended, new Promise((resolve) => setTimeout(resolve, TUNNEL_POLL_MS))]);
  }
  await connecting;
  const kept = keptPort(machine.id);
  return kept?.remotePort === remotePort ? kept.localPort : null;
}

/** The port, over what is up already or comes up first: the computer's tunnel, or its SSH connection. */
export async function gxserverPort(
  machine: MachineConnectionTarget,
  remotePort: number,
  connecting: Promise<void> = ensureConnected(machine),
): Promise<number> {
  if (machine.transport === 'tailcat' && typeof GhostexNative.openTailcatPort === 'function') {
    listen();
    void connecting.then(
      () => noteChecked(machine.id),
      () => undefined,
    );
    if (checked.has(machine.id) || overSsh.has(machine.id)) await connecting;
    let attempting = true;
    const pause = (ms: number) => new Promise<null>((resolve) => setTimeout(() => resolve(null), ms));
    const over = connecting.then(
      () => pause(AFTER_CONNECT_MS),
      () => null,
    );
    void over.then(() => (attempting = false));
    while (attempting && !overSsh.has(machine.id)) {
      const port = await Promise.race([openDirect(machine, remotePort), over]);
      if (port !== null) return port;
      if (attempting) await Promise.race([over, pause(TUNNEL_POLL_MS)]);
    }
  } else if (hasEasyConnectRoute(machine) && typeof GhostexNative.openTailcatPort === 'function') {
    const port = await portWithTwoWays(machine, remotePort, connecting);
    if (port !== null) return port;
  }
  await connecting;
  const { localPort } = await timed(
    machine.id,
    'forward.open',
    () => GhostexNative.startPortForward(machine.id, remotePort, GXSERVER_FORWARD_HOST),
    { direct: false },
  );
  keepEarlyForward(machine.id, { port: remotePort, host: GXSERVER_FORWARD_HOST });
  return localPort;
}

/** Whether `localPort` goes straight through the computer's tunnel. */
export function isDirectPort(machineId: string, localPort: number | undefined): boolean {
  return localPort !== undefined && keptPort(machineId)?.localPort === localPort;
}

/** Nothing came through `localPort`: a direct one is given up for SSH until the computer connects again. */
export function gxserverPortFailed(machineId: string, localPort: number | undefined): void {
  if (isDirectPort(machineId, localPort)) leaveToSsh(machineId);
}

/** Whether `localPort` still leads to `remotePort` there. Never dials or opens anything. */
export async function gxserverPortStands(machineId: string, remotePort: number, localPort: number): Promise<boolean> {
  if (isDirectPort(machineId, localPort)) return true;
  const forwards = await GhostexNative.listPortForwards(machineId).catch(() => []);
  return forwards.some((forward) => forward.remotePort === remotePort && forward.localPort === localPort);
}
