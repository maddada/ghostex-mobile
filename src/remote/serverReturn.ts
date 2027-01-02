/**
 * Asks a computer whose Ghostex server went away whether it is there again, while the SSH connection to it stays up.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * A gxserver restart (an update, `ghostex server restart`) ends the sessions list's stream and the chat socket, but not SSH.
 * The list then waited 5 s before it opened again, and the chat link another 5 s after one failed try, so both were back
 * about 4.5 s after a server that was ready long before. The small question `GET /api/health`, which every version
 * answers, finds out when to open them, so each is opened once.
 */

import { GhostexNative } from '../../modules/ghostex-native/src';
import type { MachineConnectionTarget } from '../machines/credentials';
import { gxserverPort } from './gxserverPort';

/** From one question to the next. Slower once a restart would long be over: then the server is just off. */
const ASK_AGAIN_MS = 500;
const ASK_OFTEN_FOR_MS = 30_000;
const ASK_LATER_MS = 5_000;
const ANSWER_WITHIN_MS = 3_000;
/** A server that is starting holds its port and says so (503, `startup_gate.rs`): it is ready in a moment. */
const ASK_STARTING_MS = 250;
/** A server that said it is stopping still answers for a moment. One that was never seen away is taken to be the new one after this. */
const STOPPED_BY_MS = 2_000;

const asking = new Map<string, symbol>();

/** Stops asking for one computer, or for all of them. */
export function stopAskingForServer(machineId?: string): void {
  if (machineId === undefined) asking.clear();
  else asking.delete(machineId);
}

/**
 * Asks on `port` until the server answers after it was away, then calls `back`; asks on while that returns false.
 * `machine` answers null once nobody wants to know any more. Never dials: while the computer is not connected, it waits.
 * `neverAway`: whether `back` is also called for a server that answers the first question.
 */
export function askForServer(
  machineId: string,
  port: number,
  {
    machine,
    saidStopping,
    neverAway,
    back,
  }: {
    machine: () => MachineConnectionTarget | null;
    saidStopping: boolean;
    neverAway: boolean;
    /** `wasAway`: it stopped, or did not answer meanwhile. */
    back: (wasAway: boolean) => boolean;
  },
): void {
  if (asking.has(machineId)) return;
  const mine = Symbol(machineId);
  asking.set(machineId, mine);
  const from = Date.now();
  let away = false;
  const ask = async (): Promise<void> => {
    const target = asking.get(machineId) === mine ? machine() : null;
    if (target === null) return stop();
    const askedAt = Date.now();
    const status = await askOnce(target, port);
    if (asking.get(machineId) !== mine) return;
    const passed = Date.now() - from;
    if (status !== 200) away = true;
    else if (away || (saidStopping ? passed >= STOPPED_BY_MS : neverAway)) {
      if (back(away || saidStopping)) return stop();
    } else if (!saidStopping) {
      return stop();
    }
    if (passed >= ASK_OFTEN_FOR_MS) next(ASK_LATER_MS);
    else next(status === 503 ? ASK_STARTING_MS : Math.max(ASK_STARTING_MS, ASK_AGAIN_MS - (Date.now() - askedAt)));
  };
  const stop = (): void => {
    if (asking.get(machineId) === mine) asking.delete(machineId);
  };
  const next = (ms: number): void => void setTimeout(() => void ask(), ms);
  next(saidStopping ? ASK_AGAIN_MS : 0);
}

/** The status gxserver answers with, or null for none. */
async function askOnce(machine: MachineConnectionTarget, port: number): Promise<number | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ANSWER_WITHIN_MS);
  try {
    if (!(await GhostexNative.isConnected(machine.id))) return null;
    const localPort = await gxserverPort(machine, port);
    const response = await fetch(`http://127.0.0.1:${localPort}/api/health`, { signal: controller.signal });
    if (response.status !== 200) return response.status;
    const body = (await response.json()) as { product?: unknown } | null;
    return body?.product === 'gxserver' ? 200 : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
