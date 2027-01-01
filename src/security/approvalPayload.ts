/**
 * GitHub #495: an approval request as gxserver sends it, and the exact bytes this phone's
 * approver key signs to approve it. Mirrors `approval_signing_payload` in the Ghostex repo's
 * packages/gx-protocol/src/approval.rs; the test pins the same example as the Rust test
 * `signing_payload_is_line_based_and_stable`, so the two can't drift apart.
 */

/**
 * A phone asking to change the owner's mesh: only a computer answers it, so this phone's Approvals page and cards
 * leave it out (CDXC:RemotePairing 2026-12-25 DECISION in meshRequests.ts).
 */
export const MESH_CHANGE = 'meshChange';

/** A step Autopilot held (server/src/autopilot/held.rs in the main repo): no live card, it stands in the Inbox. */
export const AUTOPILOT_HELD_STEP = 'autopilotHeldStep';

export type ApprovalRequester = {
  kind: string;
  label: string;
  projectId?: string;
  sessionId?: string;
  deviceId?: string;
};

export type ApprovalRequest = {
  id: string;
  action: string;
  target?: string;
  /** One line written by the computer, never by the asking agent. */
  summary: string;
  detail?: string;
  /** The PIN's first four characters, for older apps; not part of the signed payload. `shownPin` reads it. */
  pin?: string;
  /** The whole PIN, when the device that asks shows six characters. */
  fullPin?: string;
  paramsDigest: string;
  nonce: string;
  requestedBy: ApprovalRequester;
  /** The other chats that wait for the same answer (not part of the signed payload). */
  alsoAskedBy?: ApprovalRequester[];
  createdAtMs: number;
  expiresAtMs: number;
  status: 'pending' | 'approved' | 'denied' | 'expired' | 'consumed' | string;
  decidedAtMs?: number;
  decidedBy?: string;
  /** Other ways to say yes, beside plain Approve (not part of the signed payload). */
  choices?: { id: string; label: string }[];
  /** What Approve reads as where there are others. */
  approveLabel?: string;
  /** A step Autopilot held, in plain words, with its exact command (not part of the signed payload). */
  step?: { question: string; targets?: string[]; why?: string; note?: string; command?: string };
};

/** The PIN its card shows, as the device that asks shows it. */
export function shownPin(request: ApprovalRequest): string | undefined {
  const pin = request.fullPin ?? request.pin;
  return typeof pin === 'string' ? pin.trim().toUpperCase() : undefined;
}

/** Everyone who waits for its answer, as in "Checkout tests, Photo import". */
export function askerNames(request: ApprovalRequest): string {
  return [request.requestedBy, ...(request.alsoAskedBy ?? [])].map((asker) => asker.label || asker.kind).join(', ');
}

export const APPROVAL_SIGNING_DOMAIN = 'ghostex-approval-v1';

/** Agent requests to install Executor or switch the hub to Local Executor (packages/gx-protocol/src/approval.rs). */
export const INSTALL_EXECUTOR = 'installExecutor';
export const USE_LOCAL_EXECUTOR = 'useLocalExecutor';
export const EXECUTOR_INSTALL_SIGNING_DOMAIN = 'ghostex-executor-install-v1';
export const EXECUTOR_LOCAL_SIGNING_DOMAIN = 'ghostex-executor-local-v1';

export function isExecutorSetup(action: string): boolean {
  return action === INSTALL_EXECUTOR || action === USE_LOCAL_EXECUTOR;
}

/**
 * One field per line, `\n` line ends, no trailing newline; a field with a line break (or an
 * empty required one) is refused, so no field can forge another line.
 */
export function approvalSigningPayload(serverId: string, request: ApprovalRequest): string {
  const fields: Array<[string, string, boolean]> = [
    ['serverId', serverId, true],
    ['id', request.id, true],
    ['nonce', request.nonce, true],
    ['action', request.action, true],
    ['target', request.target ?? '', false],
    ['paramsDigest', request.paramsDigest, true],
    ['expiresAtMs', String(request.expiresAtMs), true],
  ];
  const lines = [APPROVAL_SIGNING_DOMAIN];
  for (const [name, value, required] of fields) {
    if (/[\r\n]/.test(value) || (required && value.length === 0)) {
      throw new Error(`Approval field ${name} is empty or contains a line break.`);
    }
    lines.push(value);
  }
  lines.push('approve');
  return lines.join('\n');
}

/**
 * Exact bytes signed for `installExecutor` or `useLocalExecutor`, matching `executor_setup_payload` in
 * `packages/gx-protocol/src/approval.rs` (CDXC:Connectors 2026-12-13 DECISION).
 */
export function executorSetupPayload(serverId: string, request: ApprovalRequest): string {
  if (!isExecutorSetup(request.action) || request.target !== serverId) {
    throw new Error('Executor approval target does not match this computer.');
  }
  if (!Number.isSafeInteger(request.expiresAtMs) || request.expiresAtMs < 0) {
    throw new Error('Executor approval expiry is invalid.');
  }
  const domain =
    request.action === INSTALL_EXECUTOR ? EXECUTOR_INSTALL_SIGNING_DOMAIN : EXECUTOR_LOCAL_SIGNING_DOMAIN;
  const summary = request.summary;
  const detail = request.detail ?? '';
  if (summary.length === 0 || /[\r\n]/.test(summary) || detail.length === 0 || /[\r\n]/.test(detail)) {
    throw new Error('Executor approval card text is missing or contains a line break.');
  }
  return `${domain}\n${approvalSigningPayload(serverId, request)}\n${summary}\n${detail}`;
}

/** Presences accepted by gxserver for Executor setup (`ApproverPresence` minus `none`/`Other`). */
export const EXECUTOR_APPROVER_PRESENCES: ReadonlySet<string> = new Set([
  'touchId',
  'macPassword',
  'windowsHello',
  'windowsPassword',
  'polkit',
  'faceId',
  'biometric',
  'devicePin',
]);

/** Whether `live` carries the exact request and card text the user reviewed on screen. */
export function sameExecutorRequest(shown: ApprovalRequest, live: ApprovalRequest): boolean {
  return (
    shown.id === live.id &&
    shown.action === live.action &&
    shown.target === live.target &&
    shown.nonce === live.nonce &&
    shown.paramsDigest === live.paramsDigest &&
    shown.expiresAtMs === live.expiresAtMs &&
    shown.summary === live.summary &&
    (shown.detail ?? '') === (live.detail ?? '')
  );
}

/**
 * Checks that `serverId` matches any previously pinned/known serverId for `machineId` and does not
 * belong to another saved computer (matching desktop's `check_server_id` in `owner_security/mod.rs`).
 */
export function checkExecutorServerPin(
  machineId: string,
  serverId: string,
  pinned: Readonly<Record<string, string>>,
  known: Readonly<Record<string, string | null | undefined>>,
): string | null {
  if (serverId.length === 0) return 'The computer did not say which Ghostex it is.';
  const expected = pinned[machineId] ?? known[machineId] ?? null;
  if (expected !== null && expected.length > 0 && expected !== serverId) {
    return 'This computer reported a different server ID than expected. Reconnect and check the computer before approving.';
  }
  for (const [otherId, otherServer] of Object.entries(pinned)) {
    if (otherId !== machineId && otherServer === serverId) {
      return 'Another saved computer already uses this server ID. Check which computer you are approving.';
    }
  }
  for (const [otherId, otherServer] of Object.entries(known)) {
    if (otherId !== machineId && otherServer === serverId) {
      return 'Another saved computer already uses this server ID. Check which computer you are approving.';
    }
  }
  return null;
}

/**
 * Turns a pre-#3038 computer's legacy `"The phone can't approve it yet."` refusal into clear
 * next-step guidance (e.g. a mesh-paired phone on a 14.3.0 computer without `approver_key_id`
 * backfill). Any other server message passes through unchanged.
 */
export function executorApprovalErrorMessage(message: string): string {
  if (message.includes("The phone can't approve it yet")) {
    return 'Update Ghostex on this computer to approve Executor changes from your phone. You can still approve on an owner computer.';
  }
  return message;
}
