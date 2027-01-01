/**
 * The phone's half of the chat's offline-computer card and the messages held for it
 * (gx-chat-core `session/computer.rs`; the desktop's half is
 * `apps/desktop/src/app/remote_conn/chat_computers.rs`).
 *
 * CDXC:RemoteMachines 2026-11-08 DECISION:
 * User, on the offline-notice page: the phone gets the same card and hold in this release
 * ("same release", Q1839). Every chat on the phone is on another computer, so it is always
 * `remote`; offline is the inventory's own test for a computer whose last poll failed. A message
 * held while it is offline waits on the gxserver of another of the phone's computers that has been
 * connected to it (`knowsComputer`, server/src/connected_computers/held_sends.rs): the page's "a
 * message held from the phone would go to whichever computer the phone is connected to". With no
 * such computer the hold is refused, and the phone keeps the message itself (next).
 *
 * CDXC:RemoteMachines 2026-12-31 DECISION: user, asked whether the phone itself should keep a message sent while its
 * computer is offline: "Keep it on the phone". It says "Sends when <computer> is back" with Cancel, survives closing the
 * app, goes exactly once when the phone reaches the computer again, and is the chat box's again after 24 hours
 * (gx-chat-core `session/computer.rs`; `keptSends.ts` for chats that are not open). Supersedes "Not sent" there.
 */

import type { MachineConnectionTarget } from '../../machines/credentials';
import type { FailureReasonCode } from '../../inventory/client';
import { useInventoryStore } from '../../inventory/store';
import { useMachinesStore, type MachineRecord } from '../../machines/store';
import { isCloudBoxMachineId } from '../../cloudBoxes/types';
import { onPairingChanged } from '../../machines/pairingEpoch';
import { linkProgressAt } from '../../remote/linkActivity';
import { giveUpSend } from './sendsOut';
import { knownCapabilities } from './serverEndpoint';
import { sessionChatRpc, type RpcAnswer } from './transport';

/** What the core reads (`SessionComputer` in gx-chat-core). */
export type ChatSessionComputer = {
  name: string;
  remote: boolean;
  offline: boolean;
  /** The link failed on sign-in, a changed host key or a missing Ghostex, not the network: the
   * card leaves out its "check Tailscale or your VPN" hint (gx-chat-core `setup_problem`). */
  setupProblem?: boolean;
  lastSeenMs?: number;
  serverId?: string;
  /** When the computer last gave a sign: it answered a check, or its connection was made or checked anew. */
  answeredAtMs?: number;
  /** How long a message keeps going to the computer itself before it is held (gx-chat-core `send_wait_ms`). */
  sendWaitMs?: number;
  /** The phone keeps a message itself when no other computer can hold it (gx-chat-core `keeps_sends`). */
  keepsSends?: boolean;
  /** The entry's pairing now: a kept message goes only under the one it was written under (`pairingMark.ts`). */
  pairing?: string;
};

/** The three calls that go to the computer holding the message, never the session's own. */
export const HELD_SEND_METHODS: ReadonlySet<string> = new Set([
  'holdSessionChatSend',
  'listHeldSessionChatSends',
  'cancelHeldSessionChatSend',
]);

/**
 * Poll failures that are not the network, so the chat's card does not tell the user to check
 * Tailscale or a VPN for them.
 *
 * CDXC:RemoteMachines 2026-12-17 DECISION: user, on "m7-arch is offline" shown while only this side's Tailscale was off: "it's wrong ... pls fix this". The card now says "Can't reach <computer>" with what to check (gx-chat-core `session/computer.rs`); a refused sign-in or changed host key keeps its own reason and gets no network hint.
 */
const SETUP_FAILURES: ReadonlySet<FailureReasonCode> = new Set<FailureReasonCode>([
  'authFailed',
  'hostKeyChanged',
  'ghostexMissing',
]);

/** How long the check a chat asks for waits for the computer to answer. */
const CHECK_TIMEOUT_MS = 4_000;

/** What the last check of each machine found, until its inventory loads again. */
const checks = new Map<string, { silent: boolean; answeredAtMs?: number }>();
const checkListeners = new Set<() => void>();

function machineName(machine: MachineRecord | undefined): string {
  if (machine === undefined) return 'The computer';
  return (machine.computerName ?? machine.name).trim() || machine.username || 'The computer';
}

/** The session's Global Ref names its computer's gxserver: `<serverId>:<projectId>:<sessionId>`. */
function serverIdOf(machineId: string, projectId: string, sessionId: string): string | undefined {
  const sessions = useInventoryStore.getState().inventoriesByMachineId[machineId]?.summary?.sessions ?? [];
  const globalRef = sessions.find(
    (session) => session.projectId === projectId && session.sessionId === sessionId,
  )?.globalRef;
  const serverId = globalRef?.split(':')[0];
  return serverId !== undefined && serverId.length > 0 ? serverId : undefined;
}

/** What the core is told about the chat's computer now. */
export function sessionComputer(machineId: string, projectId: string, sessionId: string): ChatSessionComputer {
  const machine = useMachinesStore.getState().machines.find((candidate) => candidate.id === machineId);
  const inventory = useInventoryStore.getState().inventoriesByMachineId[machineId];
  const check = checks.get(machineId);
  const pollFailed = inventory !== undefined && inventory.hasLoaded && inventory.lastError !== null;
  const offline = pollFailed || check?.silent === true;
  const setupProblem =
    pollFailed && check?.silent !== true && SETUP_FAILURES.has(inventory?.lastErrorCode ?? 'unknown');
  const lastSeen = machine?.lastConnectedAt != null ? Date.parse(machine.lastConnectedAt) : NaN;
  const computer: ChatSessionComputer = { name: machineName(machine), remote: true, offline };
  if (setupProblem) computer.setupProblem = true;
  if (offline && Number.isFinite(lastSeen)) computer.lastSeenMs = lastSeen;
  const serverId = serverIdOf(machineId, projectId, sessionId);
  if (serverId !== undefined) computer.serverId = serverId;
  if (check?.answeredAtMs !== undefined) computer.answeredAtMs = check.answeredAtMs;
  const waitMs = sendWaitMs(machineId);
  if (waitMs !== null) computer.sendWaitMs = waitMs;
  if (machine?.pairingMark !== undefined) {
    computer.pairing = machine.pairingMark;
    if (keepsSends(machineId)) computer.keepsSends = true;
  }
  return computer;
}

/**
 * As long as a change of network takes. After that the message is held: by another of the phone's computers, where it
 * goes out with the app closed too, or by the phone itself. Either way it says that it waits, and goes by itself.
 */
const SEND_WAIT_MS = 15_000;
/** Computers whose gxserver delivers a send at most once per its id; still known while their endpoint is asked for again. */
const sendsOnce = new Set<string>();
/** The entry that is being paired with another computer right now. */
let changingPair: string | null = null;
onPairingChanged((machineId) => {
  sendsOnce.delete(machineId);
  // An open chat gives up what it keeps: nothing written for the computer before goes to the next one by itself.
  changingPair = machineId;
  for (const listener of [...checkListeners]) listener();
  changingPair = null;
  for (const listener of [...checkListeners]) listener();
});

/** {@link SEND_WAIT_MS}, or null for a computer that gets each message only one time. */
function sendWaitMs(machineId: string): number | null {
  if (isCloudBoxMachineId(machineId)) return null;
  const capabilities = knownCapabilities(machineId);
  if (capabilities.includes('sendRequestLedger')) sendsOnce.add(machineId);
  // Its Ghostex went back to a version that can't.
  else if (capabilities.length > 0) sendsOnce.delete(machineId);
  // Sent again to an older gxserver, the message could be typed twice.
  if (!sendsOnce.has(machineId)) return null;
  return SEND_WAIT_MS;
}

/**
 * A message this phone keeps goes by itself later, so only to a gxserver that delivers a send once. Not known yet counts
 * as yes: the core sends nothing before `sendWaitMs` says so. A sleeping Cloud Box is woken by the message itself.
 */
function keepsSends(machineId: string): boolean {
  if (isCloudBoxMachineId(machineId) || changingPair === machineId) return false;
  return sendsOnce.has(machineId) || knownCapabilities(machineId).length === 0;
}

/** The phone's other computers whose last sessions read worked. */
function reachableBeside(machineId: string): MachineRecord[] {
  const inventories = useInventoryStore.getState().inventoriesByMachineId;
  return useMachinesStore
    .getState()
    .machines.filter(
      (machine) =>
        machine.id !== machineId &&
        machine.disabled !== true &&
        inventories[machine.id]?.hasLoaded === true &&
        inventories[machine.id]?.lastError === null,
    );
}

/** Whether another of the phone's computers has neither answered nor failed since the app opened. */
function stillConnecting(machineId: string): boolean {
  const inventories = useInventoryStore.getState().inventoriesByMachineId;
  return useMachinesStore.getState().machines.some((machine) => {
    if (machine.id === machineId || machine.disabled === true || isCloudBoxMachineId(machine.id)) return false;
    const inventory = inventories[machine.id];
    return inventory === undefined || ((!inventory.hasLoaded || inventory.fromCache === true) && inventory.lastError === null);
  });
}

/** Calls `listener` whenever what the chat's computer looks like changes. */
export function subscribeSessionComputer(
  machineId: string,
  projectId: string,
  sessionId: string,
  listener: (computer: ChatSessionComputer) => void,
): () => void {
  let last = JSON.stringify(sessionComputer(machineId, projectId, sessionId));
  const recheck = () => {
    const inventory = useInventoryStore.getState().inventoriesByMachineId[machineId];
    // A poll that loaded again ends a silent check.
    if (
      inventory?.hasLoaded === true &&
      !inventory.fromCache &&
      inventory.lastError === null &&
      checks.get(machineId)?.silent === true
    ) {
      checks.set(machineId, { ...checks.get(machineId), silent: false });
    }
    const next = sessionComputer(machineId, projectId, sessionId);
    const key = JSON.stringify(next);
    if (key === last) return;
    last = key;
    listener(next);
  };
  const unsubscribeInventory = useInventoryStore.subscribe((state, previous) => {
    const nextInv = state.inventoriesByMachineId[machineId];
    const prevInv = previous.inventoriesByMachineId[machineId];
    if (nextInv === prevInv) return;
    if (
      nextInv?.summary === prevInv?.summary &&
      nextInv?.hasLoaded === prevInv?.hasLoaded &&
      (nextInv?.lastError !== null) === (prevInv?.lastError !== null)
    ) {
      return;
    }
    recheck();
  });
  const unsubscribeMachines = useMachinesStore.subscribe((state, previous) => {
    if (state.machines !== previous.machines) recheck();
  });
  checkListeners.add(recheck);
  return () => {
    unsubscribeInventory();
    unsubscribeMachines();
    checkListeners.delete(recheck);
  };
}

/**
 * A message to the chat's computer got no answer for 10 s (Q1838 "check fast"): ask it directly
 * instead of waiting for the next poll to fail. On a slow link both answers wait behind a picture that is loading:
 * whatever came from the computer meanwhile shows that it is there.
 */
export async function checkComputer(machine: MachineConnectionTarget): Promise<void> {
  const askedAt = Date.now();
  const answer = await Promise.race([
    sessionChatRpc(machine, 'listHeldSessionChatSends', {}, CHECK_TIMEOUT_MS),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), CHECK_TIMEOUT_MS + 500)),
  ]);
  const answered =
    (answer !== null && answer.error?.code !== 'unreachable') || linkProgressAt(machine.id) > askedAt;
  checks.set(machine.id, answered ? { silent: false, answeredAtMs: Date.now() } : { silent: true });
  for (const listener of [...checkListeners]) listener();
}

/**
 * This computer is there: its connection was just made, or checked and kept after a change of network. A message in an
 * open chat that waits for its next try goes at once, under its same id (gx-chat-core `session/computer.rs`, `is_there`),
 * also when the list never noticed that the computer was gone. Call it once the connection can carry requests again.
 *
 * Not for a connection that was only checked because a request over it failed, and kept (`repair` in machine-link.ts):
 * with the computer there and its Ghostex away, the waiting message would cause its own next try each time.
 */
export function computerAnswers(machineId: string): void {
  checks.set(machineId, { silent: false, answeredAtMs: Date.now() });
  for (const listener of [...checkListeners]) listener();
  for (const listener of [...answerListeners]) listener(machineId);
}

const answerListeners = new Set<(machineId: string) => void>();

/** Calls `listener` at every {@link computerAnswers}. */
export function onComputerAnswers(listener: (machineId: string) => void): () => void {
  answerListeners.add(listener);
  return () => answerListeners.delete(listener);
}

/** The phone's computer whose gxserver holds this chat's messages, once one was found. */
const holders = new Map<string, string>();

/**
 * Sends one of the three held-message calls to a computer of the phone's that has been connected
 * to the chat's offline computer: the one that took the last hold, else the first that says it
 * knows it.
 */
export async function heldSendRpc(
  chatMachineId: string,
  chatKey: string,
  method: string,
  fields: Record<string, unknown>,
): Promise<RpcAnswer> {
  const endpoint = `/api/${method}`;
  const serverId = typeof fields.serverId === 'string' ? fields.serverId : '';
  if (method === 'holdSessionChatSend') giveUpSend(chatMachineId, fields);
  const reachable = reachableBeside(chatMachineId);
  const known = holders.get(chatKey);
  let holder = reachable.find((machine) => machine.id === known);
  if (holder === undefined && known !== undefined && method !== 'holdSessionChatSend') {
    // The computer that took a message is away for the moment: what it holds is unknown then, not nothing, and no
    // other computer can say. One the user removed or switched off here is not waited for.
    const machine = useMachinesStore.getState().machines.find((candidate) => candidate.id === known);
    if (machine !== undefined && machine.disabled !== true) {
      return { error: { code: 'unreachable', message: `${machine.name} can’t be reached.`, endpoint } };
    }
    holders.delete(chatKey);
  }
  // Right after the app opened, the one that holds messages may not be connected yet.
  let unsure = stillConnecting(chatMachineId);
  if (holder === undefined && serverId.length > 0) {
    for (const machine of reachable) {
      const asked = await sessionChatRpc(machine, 'listHeldSessionChatSends', { serverId }, CHECK_TIMEOUT_MS * 2);
      unsure ||= asked.error?.code === 'unreachable';
      const result = asked.error === null ? (asked.result as { knowsComputer?: unknown } | null) : null;
      if (result?.knowsComputer === true) {
        holder = machine;
        holders.set(chatKey, machine.id);
        break;
      }
    }
  }
  if (holder === undefined) {
    // Nothing holds anything for this chat: an empty list, and a hold that is refused.
    if (method === 'listHeldSessionChatSends') {
      return unsure
        ? { error: { code: 'unreachable', message: 'not every computer has answered yet.', endpoint } }
        : { result: { sends: [] }, error: null };
    }
    return {
      error: {
        code: 'noHoldComputer',
        message: 'none of your other computers is connected to it, so it can’t wait for it.',
        endpoint,
      },
    };
  }
  return sessionChatRpc(holder, method, fields);
}
