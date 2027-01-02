/**
 * GitHub #495: the computer's approval requests, seen and answered from this phone.
 *
 * - `listApprovals`: what waits for the owner (`/api/listApprovalRequests`).
 * - `approveRequest`: enrolls this phone's approver key with that computer the first time (which
 *   itself waits for the owner to approve the phone on the computer), then signs the request after
 *   the system prompt and approves it.
 * - `denyRequest`: no prompt; saying no only closes a door.
 *
 * Contract: ai/security-tokens-and-approvals.md in the Ghostex repo.
 *
 * CDXC:Security 2026-11-10 DECISION:
 * User (Q2140 = B): "thinking of removing all these dumb blocks because they're adding friction and a lot
 * of bugs", and "add a toggle to require touch id/pin etc for access but disabled by default, add it to
 * security". A computer that says `plainApprovals` takes Approve as one tap: no approver key, no
 * signature. When its "Require Face ID to approve" switch is on (`requirePresence`, shared with the
 * computer's Settings > Permissions), the phone asks for Face ID or the fingerprint first. A computer from
 * before plain approvals (Ghostex 11.2.2 and earlier) still gets the signed approval below; delete that
 * path, `ensureEnrolled` and `waitForApproval` once those computers no longer matter.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { create } from 'zustand';

import { chatMachineLink } from '../chat/rust/machine-link';
import type { RpcAnswer } from '../chat/rust/transport';
import { useComputerIconsStore } from '../machines/computerIcons';
import type { MachineConnectionTarget } from '../machines/credentials';
import { NoAnswer, NotConfirmedHere } from '../machines/linkRun';
import { onPairingChanged } from '../machines/pairingEpoch';
import { useMachinesStore } from '../machines/store';
import {
  approvalSigningPayload,
  checkExecutorServerPin,
  EXECUTOR_APPROVER_PRESENCES,
  executorApprovalErrorMessage,
  executorSetupPayload,
  isExecutorSetup,
  MESH_CHANGE,
  sameExecutorRequest,
  type ApprovalRequest,
} from './approvalPayload';
import { APPROVER_KEY_ALGORITHM, approverKeyPublic, approverKeySign } from './approverKey';

const RPC_TIMEOUT_MS = 15_000;
const CALL_LIMIT_MS = 45_000;
const ENROLL_WAIT_MS = 10 * 60 * 1000;

async function rpc(machine: MachineConnectionTarget, method: string, params: Record<string, unknown>): Promise<RpcAnswer> {
  const link = chatMachineLink(machine);
  // The request's own limit starts once it is sent; making the connection it goes over has none.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new NoAnswer('The computer did not answer in time.')), CALL_LIMIT_MS);
  });
  try {
    return await Promise.race([link.route().then(() => link.rpc(method, params, RPC_TIMEOUT_MS)), late]);
  } finally {
    clearTimeout(timer);
  }
}

function failed(answer: RpcAnswer): Error | null {
  if (answer.error === null) return null;
  return answer.error.code === 'unreachable'
    ? new NoAnswer(answer.error.message)
    : new Error(answer.error.message);
}

/**
 * What the computer says about approving: one tap (`plainApprovals`), its Face ID switch, and its "Never stop for
 * approvals" switch (`undefined` from a computer that doesn't know the switch).
 */
export type ApprovalMode = { plain: boolean; requirePresence: boolean; neverStop: boolean | undefined };

/** Computers whose handshake said `plainApprovals` (machine-link's endpoint capabilities). */
export const usePlainApprovals = create<{ plain: Record<string, true> }>(() => ({ plain: {} }));

/** Records whether `machineId`'s gxserver approves plainly, from its handshake's capabilities. */
export function notePlainApprovals(machineId: string, plain: boolean): void {
  if ((usePlainApprovals.getState().plain[machineId] === true) === plain) return;
  usePlainApprovals.setState((state) => {
    const { [machineId]: _was, ...rest } = state.plain;
    return { plain: plain ? { ...rest, [machineId]: true } : rest };
  });
}

export async function approvalMode(machine: MachineConnectionTarget): Promise<ApprovalMode> {
  const answer = await rpc(machine, 'securityStatus', {});
  const error = failed(answer);
  if (error !== null) throw error;
  const result = (answer.result ?? {}) as {
    plainApprovals?: boolean;
    requirePresence?: boolean;
    nativeNeverStopApprovals?: boolean;
  };
  return {
    plain: result.plainApprovals === true,
    requirePresence: result.requirePresence === true,
    neverStop: typeof result.nativeNeverStopApprovals === 'boolean' ? result.nativeNeverStopApprovals : undefined,
  };
}

/**
 * Turns the computer's "Never stop for approvals" (Settings > Agents) on or off. Turning it on asks for Face ID or
 * the fingerprint here first, through the approver key's own prompt; the computer takes the turn-on only from a
 * paired phone or its own Settings window.
 *
 * CDXC:NativeApprovals 2026-12-05 SEE-ALSO: packages/settings-catalog/src/never_stop.rs in the Ghostex repo (the
 * user's decision: a confirm dialog, then the device's own prompt, on the user's own devices only).
 */
export async function setNeverStop(machine: MachineConnectionTarget, on: boolean, reason: string): Promise<void> {
  if (on) {
    // The key is made on first use; a phone that never approved anything has none yet.
    await approverKeyPublic();
    await approverKeySign(`ghostex-never-stop\n${Date.now()}`, reason);
  }
  const error = failed(
    await rpc(machine, 'dispatchRendererCommand', {
      action: 'updateSettingsPatch',
      payload: {
        patch: {
          nativeNeverStopApprovals: on,
          nativeNeverStopApprovalsConfirmedAt: on ? new Date().toISOString() : '',
        },
      },
    }),
  );
  if (error !== null) throw error;
}

/** Turns the computer's "Require Face ID to approve" switch on or off (its Settings > Permissions). */
export async function setRequirePresence(machine: MachineConnectionTarget, on: boolean): Promise<void> {
  const error = failed(
    await rpc(machine, 'dispatchRendererCommand', {
      action: 'updateSettingsPatch',
      payload: { patch: { approvalsRequirePresence: on } },
    }),
  );
  if (error !== null) throw error;
}

export async function listApprovals(machine: MachineConnectionTarget): Promise<ApprovalRequest[]> {
  const answer = await rpc(machine, 'listApprovalRequests', { includeStepDisplay: true });
  const error = failed(answer);
  if (error !== null) throw error;
  const requests = (answer.result as { requests?: ApprovalRequest[] } | null)?.requests;
  return Array.isArray(requests) ? requests.filter((request) => request.action !== MESH_CHANGE) : [];
}

export async function denyRequest(machine: MachineConnectionTarget, id: string): Promise<void> {
  const error = failed(await rpc(machine, 'denyApprovalRequest', { id }));
  if (error !== null) throw error;
}

type ServerApproverKey = { keyId: string; deviceId?: string; publicKey: string; presence?: string };
type ServerCaller = { kind?: string; device_id?: string; deviceId?: string };

const EXECUTOR_SERVER_PINS_KEY = 'security.executorServerPins.v1';

async function loadExecutorServerPins(): Promise<Record<string, string>> {
  try {
    const raw = await AsyncStorage.getItem(EXECUTOR_SERVER_PINS_KEY);
    if (raw === null) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const liveIds = new Set(useMachinesStore.getState().machines.map((machine) => machine.id));
    const pins: Record<string, string> = {};
    let pruned = false;
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v.length > 0 && (liveIds.size === 0 || liveIds.has(k))) {
        pins[k] = v;
      } else {
        pruned = true;
      }
    }
    if (pruned) {
      await AsyncStorage.setItem(EXECUTOR_SERVER_PINS_KEY, JSON.stringify(pins)).catch(() => undefined);
    }
    return pins;
  } catch {
    return {};
  }
}

onPairingChanged((machineId) => {
  void loadExecutorServerPins()
    .then((pins) => {
      if (!(machineId in pins)) return;
      const { [machineId]: _removed, ...rest } = pins;
      return AsyncStorage.setItem(EXECUTOR_SERVER_PINS_KEY, JSON.stringify(rest));
    })
    .catch(() => undefined);
});

async function checkExecutorPin(machineId: string, serverId: string): Promise<Record<string, string>> {
  const pinned = await loadExecutorServerPins();
  const facts = useComputerIconsStore.getState().facts;
  const known: Record<string, string | null | undefined> = {};
  for (const [id, entry] of Object.entries(facts)) known[id] = entry.serverId;
  const problem = checkExecutorServerPin(machineId, serverId, pinned, known);
  if (problem !== null) throw new Error(problem);
  return pinned;
}

async function saveExecutorPin(pinned: Record<string, string>, machineId: string, serverId: string): Promise<void> {
  if (pinned[machineId] === serverId) return;
  const next = { ...pinned, [machineId]: serverId };
  await AsyncStorage.setItem(EXECUTOR_SERVER_PINS_KEY, JSON.stringify(next));
}

/** What the computer said its id is (part of every signed approval). */
async function serverStatus(
  machine: MachineConnectionTarget,
): Promise<{ serverId: string; caller?: ServerCaller; keys: ServerApproverKey[] }> {
  const answer = await rpc(machine, 'securityStatus', {});
  const error = failed(answer);
  if (error !== null) throw error;
  const result = answer.result as {
    serverId?: string;
    caller?: ServerCaller;
    approverKeys?: ServerApproverKey[];
  };
  if (typeof result?.serverId !== 'string') throw new Error('The computer did not say which Ghostex it is.');
  return { serverId: result.serverId, caller: result.caller, keys: result.approverKeys ?? [] };
}

/**
 * gxserver names the request in its `approvalRequired` message (`approvalId "apr_…"`); the
 * phone's link keeps only the code and message of an error.
 */
export function approvalIdOf(message: string): string | null {
  return /approvalId "(apr_[A-Za-z0-9_-]+)"/.exec(message)?.[1] ?? null;
}

async function waitForApproval(machine: MachineConnectionTarget, id: string): Promise<boolean> {
  const deadline = Date.now() + ENROLL_WAIT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const answer = await rpc(machine, 'readApprovalRequest', { id });
    const status = (answer.result as { request?: ApprovalRequest } | null)?.request?.status;
    if (status === 'approved') return true;
    if (status === 'denied' || status === 'expired' || status === 'consumed') return false;
  }
  return false;
}

/**
 * This phone's approver key id on `machine`, enrolling it the first time. `onWaiting` runs while
 * the computer asks its owner to approve adding this phone.
 */
async function ensureEnrolled(machine: MachineConnectionTarget, onWaiting: () => void): Promise<{ keyId: string; serverId: string }> {
  const publicKey = await approverKeyPublic();
  const status = await serverStatus(machine);
  const known = status.keys.find((key) => key.publicKey === publicKey);
  if (known !== undefined) return { keyId: known.keyId, serverId: status.serverId };
  const key = {
    keyId: '',
    deviceId: `phone-${publicKey.slice(0, 12)}`,
    label: 'Phone',
    platform: Platform.OS,
    algorithm: APPROVER_KEY_ALGORITHM,
    publicKey,
    presence: 'biometric',
    addedAtMs: 0,
  };
  let answer = await rpc(machine, 'enrollApproverKey', { key });
  if (answer.error !== null && answer.error.code === 'approvalRequired') {
    const id = approvalIdOf(answer.error.message);
    if (id === null) throw new Error(answer.error.message);
    onWaiting();
    if (!(await waitForApproval(machine, id))) throw new Error('Adding this phone as an approver was not approved.');
    answer = await rpc(machine, 'enrollApproverKey', { key, approvalId: id });
  }
  const error = failed(answer);
  if (error !== null) throw error;
  const keyId = (answer.result as { key?: { keyId?: string } } | null)?.key?.keyId;
  if (typeof keyId !== 'string') throw new Error('The computer did not keep this phone’s key.');
  return { keyId, serverId: status.serverId };
}

/**
 * What this phone's cards word in their own way (`security/plainAsk.ts`): a server link's ask as a
 * link (Ghostex GitHub #674). gxserver lets a link in only through an approval that says so; an
 * older gxserver ignores the field.
 */
const UNDERSTANDS = ['serverLink'];

/** The system prompt, whose cancelled or refused end is `NotConfirmedHere`. */
async function confirmHere(payload: string, reason: string): Promise<string> {
  try {
    return await approverKeySign(payload, reason);
  } catch (error) {
    throw new NotConfirmedHere(error instanceof Error ? error.message : String(error));
  }
}

/**
 * CDXC:Connectors 2026-12-28 WHY:
 * Executor setup (`installExecutor`, `useLocalExecutor`) never accepts a plain one-tap approval:
 * gxserver verifies a fresh signature from this paired phone's biometric approver key over
 * `executorSetupPayload` (CDXC:Connectors 2026-12-13 DECISION in packages/gx-protocol/src/approval.rs).
 * Pin `machine.id -> serverId`, fail closed unless this phone is authenticated as a paired device
 * with an enrolled presence-gated key, re-read the live request first, and only sign the exact
 * card text the user saw on screen.
 */
async function approveExecutorSetup(machine: MachineConnectionTarget, request: ApprovalRequest): Promise<void> {
  const status = await serverStatus(machine);
  const pinned = await checkExecutorPin(machine.id, status.serverId);
  const callerDeviceId = status.caller?.device_id ?? status.caller?.deviceId;
  if (status.caller?.kind !== 'device' || typeof callerDeviceId !== 'string' || callerDeviceId.length === 0) {
    throw new Error('Pair this phone with this computer, or approve in Ghostex on an owner computer.');
  }
  const publicKey = await approverKeyPublic();
  const pairedKey = status.keys.some(
    (key) =>
      key.publicKey === publicKey &&
      typeof key.presence === 'string' &&
      EXECUTOR_APPROVER_PRESENCES.has(key.presence),
  );
  if (!pairedKey) {
    throw new Error(
      'This phone’s approval key isn’t paired on this computer. Pair this phone again, or approve in Ghostex on an owner computer.',
    );
  }
  const read = await rpc(machine, 'readApprovalRequest', { id: request.id });
  const readError = failed(read);
  if (readError !== null) throw readError;
  const live = (read.result as { request?: ApprovalRequest } | null)?.request;
  if (live === undefined || live.status !== 'pending' || !sameExecutorRequest(request, live)) {
    throw new Error('This request changed or is no longer waiting. Review the current request before approving.');
  }
  const payload = executorSetupPayload(status.serverId, request);
  const signature = await confirmHere(payload, request.summary);
  await saveExecutorPin(pinned, machine.id, status.serverId);
  const error = failed(await rpc(machine, 'approveApprovalRequest', { id: request.id, signature }));
  if (error !== null) {
    const rewritten = executorApprovalErrorMessage(error.message);
    throw rewritten === error.message ? error : new Error(rewritten);
  }
}

/** Signs `request` after the system prompt and approves it on `machine`; `choice` is one of its other ways to say yes. */
export async function approveRequest(
  machine: MachineConnectionTarget,
  request: ApprovalRequest,
  onWaitingForComputer: () => void = () => {},
  choice?: string,
): Promise<void> {
  if (isExecutorSetup(request.action)) {
    await approveExecutorSetup(machine, request);
    return;
  }
  const answer =
    choice === undefined ? request.approveLabel : request.choices?.find((other) => other.id === choice)?.label;
  const words = answer === undefined ? request.summary : `${request.summary} (${answer})`;
  const mode = await approvalMode(machine);
  if (mode.plain) {
    // The computer's Face ID switch: the system prompt first (the approver key's own prompt, over a
    // payload nobody checks), then the same one-tap approval.
    if (mode.requirePresence) await confirmHere(`ghostex-approve-check\n${request.id}`, words);
    const error = failed(await rpc(machine, 'approveApprovalRequest', { id: request.id, understands: UNDERSTANDS, choice }));
    if (error !== null) throw error;
    return;
  }
  const { keyId, serverId } = await ensureEnrolled(machine, onWaitingForComputer);
  const signature = await confirmHere(approvalSigningPayload(serverId, request), words);
  const error = failed(await rpc(machine, 'approveApprovalRequest', { id: request.id, keyId, signature, understands: UNDERSTANDS, choice }));
  if (error !== null) throw error;
}
