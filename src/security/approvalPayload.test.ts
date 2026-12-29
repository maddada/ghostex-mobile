/**
 * Run with `bun test src/security/approvalPayload.test.ts`: pins the exact signing payload bytes
 * against `packages/gx-protocol/src/approval.rs` (`executor_setup_payload_is_line_based_and_stable`),
 * so phone TypeScript and gxserver Rust can never drift apart.
 */

import {
  approvalSigningPayload,
  checkExecutorServerPin,
  EXECUTOR_APPROVER_PRESENCES,
  executorApprovalErrorMessage,
  executorSetupPayload,
  INSTALL_EXECUTOR,
  isExecutorSetup,
  sameExecutorRequest,
  USE_LOCAL_EXECUTOR,
  type ApprovalRequest,
} from './approvalPayload';

type Matchers = {
  toBe(expected: unknown): void;
  toThrow(expected?: string | RegExp): void;
};
declare const describe: (name: string, body: () => void) => void;
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => Matchers;

const installRequest: ApprovalRequest = {
  id: 'apr_exec_install_1',
  action: INSTALL_EXECUTOR,
  target: 'S42',
  summary: 'Install Executor on Workbox (S42)?',
  detail: 'Run https://executor.sh/docs/install.sh once as your user for all workspaces. Choose Local or hosted separately.',
  paramsDigest: '0123456789abcdef',
  nonce: 'nonce-abc',
  requestedBy: { kind: 'session', label: 'Agent chat', projectId: 'P1', sessionId: 'G1' },
  createdAtMs: 1_700_000_000_000,
  expiresAtMs: 1_700_000_600_000,
  status: 'pending',
};

const localRequest: ApprovalRequest = {
  ...installRequest,
  id: 'apr_exec_local_1',
  action: USE_LOCAL_EXECUTOR,
  summary: 'Use local Executor on Workbox (S42)?',
  detail: 'All workspaces will use local apps at 127.0.0.1:4312. Startup may download dependencies. Keep hosted sign-in and tool rules.',
};

describe('executorSetupPayload', () => {
  test('matches the pinned Rust vector for installExecutor', () => {
    expect(isExecutorSetup(INSTALL_EXECUTOR)).toBe(true);
    expect(executorSetupPayload('S42', installRequest)).toBe(
      [
        'ghostex-executor-install-v1',
        'ghostex-approval-v1',
        'S42',
        'apr_exec_install_1',
        'nonce-abc',
        'installExecutor',
        'S42',
        '0123456789abcdef',
        '1700000600000',
        'approve',
        'Install Executor on Workbox (S42)?',
        'Run https://executor.sh/docs/install.sh once as your user for all workspaces. Choose Local or hosted separately.',
      ].join('\n'),
    );
  });

  test('matches the pinned Rust vector for useLocalExecutor', () => {
    expect(isExecutorSetup(USE_LOCAL_EXECUTOR)).toBe(true);
    expect(executorSetupPayload('S42', localRequest)).toBe(
      [
        'ghostex-executor-local-v1',
        'ghostex-approval-v1',
        'S42',
        'apr_exec_local_1',
        'nonce-abc',
        'useLocalExecutor',
        'S42',
        '0123456789abcdef',
        '1700000600000',
        'approve',
        'Use local Executor on Workbox (S42)?',
        'All workspaces will use local apps at 127.0.0.1:4312. Startup may download dependencies. Keep hosted sign-in and tool rules.',
      ].join('\n'),
    );
  });

  test('refuses non-executor actions, wrong target, missing or multi-line card text, and invalid expiry', () => {
    expect(isExecutorSetup('pairingApproveDevice')).toBe(false);
    expect(() => executorSetupPayload('S42', { ...installRequest, action: 'pairingApproveDevice' })).toThrow();
    expect(() => executorSetupPayload('S99', installRequest)).toThrow();
    expect(() => executorSetupPayload('S42', { ...installRequest, target: undefined })).toThrow();
    expect(() => executorSetupPayload('S42', { ...installRequest, summary: '' })).toThrow();
    expect(() => executorSetupPayload('S42', { ...installRequest, summary: 'line1\nline2' })).toThrow();
    expect(() => executorSetupPayload('S42', { ...installRequest, detail: '' })).toThrow();
    expect(() => executorSetupPayload('S42', { ...installRequest, detail: undefined })).toThrow();
    expect(() => executorSetupPayload('S42', { ...installRequest, detail: 'a\rb' })).toThrow();
    expect(() => executorSetupPayload('S42', { ...installRequest, expiresAtMs: Number.NaN })).toThrow();
    expect(() => executorSetupPayload('S42', { ...installRequest, expiresAtMs: -1 })).toThrow();
  });

  test('standard approvalSigningPayload stays unchanged', () => {
    expect(approvalSigningPayload('S42', installRequest)).toBe(
      [
        'ghostex-approval-v1',
        'S42',
        'apr_exec_install_1',
        'nonce-abc',
        'installExecutor',
        'S42',
        '0123456789abcdef',
        '1700000600000',
        'approve',
      ].join('\n'),
    );
  });
});

describe('sameExecutorRequest', () => {
  test('matches identical requests and rejects any changed signed field', () => {
    expect(sameExecutorRequest(installRequest, { ...installRequest })).toBe(true);
    expect(sameExecutorRequest(installRequest, { ...installRequest, id: 'other' })).toBe(false);
    expect(sameExecutorRequest(installRequest, { ...installRequest, action: USE_LOCAL_EXECUTOR })).toBe(false);
    expect(sameExecutorRequest(installRequest, { ...installRequest, target: 'S99' })).toBe(false);
    expect(sameExecutorRequest(installRequest, { ...installRequest, nonce: 'other' })).toBe(false);
    expect(sameExecutorRequest(installRequest, { ...installRequest, paramsDigest: 'other' })).toBe(false);
    expect(sameExecutorRequest(installRequest, { ...installRequest, expiresAtMs: 1 })).toBe(false);
    expect(sameExecutorRequest(installRequest, { ...installRequest, summary: 'Other?' })).toBe(false);
    expect(sameExecutorRequest(installRequest, { ...installRequest, detail: 'Other.' })).toBe(false);
  });
});

describe('checkExecutorServerPin and presence allowlist', () => {
  test('accepts first-time or matching pin, refuses mismatched or cross-machine serverId', () => {
    expect(checkExecutorServerPin('m1', 'S42', {}, {})).toBe(null);
    expect(checkExecutorServerPin('m1', 'S42', { m1: 'S42' }, {})).toBe(null);
    expect(checkExecutorServerPin('m1', 'S42', {}, { m1: 'S42' })).toBe(null);
    expect(checkExecutorServerPin('m1', 'S99', { m1: 'S42' }, {})).toBe(
      'This computer reported a different server ID than expected. Reconnect and check the computer before approving.',
    );
    expect(checkExecutorServerPin('m1', 'S99', {}, { m1: 'S42' })).toBe(
      'This computer reported a different server ID than expected. Reconnect and check the computer before approving.',
    );
    expect(checkExecutorServerPin('m1', 'S42', { m2: 'S42' }, {})).toBe(
      'Another saved computer already uses this server ID. Check which computer you are approving.',
    );
    expect(checkExecutorServerPin('m1', 'S42', {}, { m2: 'S42' })).toBe(
      'Another saved computer already uses this server ID. Check which computer you are approving.',
    );
    expect(checkExecutorServerPin('m1', '', {}, {})).toBe('The computer did not say which Ghostex it is.');
  });

  test('rejects none and unknown presences, accepts real device-lock presences', () => {
    expect(EXECUTOR_APPROVER_PRESENCES.has('biometric')).toBe(true);
    expect(EXECUTOR_APPROVER_PRESENCES.has('faceId')).toBe(true);
    expect(EXECUTOR_APPROVER_PRESENCES.has('devicePin')).toBe(true);
    expect(EXECUTOR_APPROVER_PRESENCES.has('none')).toBe(false);
    expect(EXECUTOR_APPROVER_PRESENCES.has('noPrompt')).toBe(false);
    expect(EXECUTOR_APPROVER_PRESENCES.has('other')).toBe(false);
  });

  test('rewrites pre-#3038 legacy refusal into clear guidance and preserves other messages', () => {
    expect(
      executorApprovalErrorMessage(
        "Approve this Executor change in an updated Ghostex app on an owner computer, with your device lock. The phone can't approve it yet.",
      ),
    ).toBe(
      'Update Ghostex on this computer to approve Executor changes from your phone. You can still approve on an owner computer.',
    );
    expect(executorApprovalErrorMessage('This request expired.')).toBe('This request expired.');
  });
});
