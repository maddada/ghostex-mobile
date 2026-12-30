import { describe, expect, test } from 'bun:test';
import { mergeAccountReadings } from './useAccountReadings';
import type { LimitsAccount } from './usageMeters';

function makeAccount(overrides: Partial<LimitsAccount>): LimitsAccount {
  return {
    id: 'claude-aaa',
    provider: 'claude',
    name: 'Account 1',
    email: 'a@example.com',
    usageError: '',
    readAt: 1_000,
    stale: false,
    meters: [],
    unavailable: false,
    hub: '',
    signedOut: false,
    signInIgnored: false,
    resets: null,
    usageOnly: false,
    status: 'ready',
    plan: '',
    details: [],
    limits: [
      {
        name: 'Week',
        used: 20,
        value: '20%',
        usedUp: false,
        nearlyUsedUp: false,
        resetIn: '3d 2h',
      },
    ],
    limitResets: [],
    tryAgain: false,
    limitsKey: 'claude:claude-aaa',
    ...overrides,
  };
}

describe('mergeAccountReadings', () => {
  test('picks newer peer reading and preserves its usageError and stale mark', () => {
    const local = [
      makeAccount({
        readAt: 1_000,
        stale: true,
        usageError: 'Old local reading',
        limits: [{ name: 'Week', used: 99, value: '99%', usedUp: false, nearlyUsedUp: true, resetIn: '4d' }],
      }),
    ];
    const peerRow = makeAccount({
      readAt: 2_000,
      stale: true,
      usageError: 'Usage is from 20m ago, read on Mac.',
      limits: [{ name: 'Week', used: 100, value: 'Used up', usedUp: true, nearlyUsedUp: true, resetIn: '4d' }],
    });
    const { accounts } = mergeAccountReadings(
      local,
      [{ id: 'mac', label: 'Mac' }],
      { mac: { rows: [peerRow], offline: false } },
    );
    expect(accounts).not.toBeNull();
    expect(accounts![0]!.readAt).toBe(2_000);
    expect(accounts![0]!.readingFrom).toBe('Mac');
    expect(accounts![0]!.stale).toBe(true);
    expect(accounts![0]!.usageError).toBe('Usage is from 20m ago, read on Mac.');
    expect(accounts![0]!.limits[0]!.used).toBe(100);
  });

  test('ignores identityChanged and disabled copies even when they carry a newer timestamp', () => {
    const local = [
      makeAccount({
        readAt: 1_000,
        limits: [{ name: 'Week', used: 98, value: '98%', usedUp: false, nearlyUsedUp: true, resetIn: '4d' }],
      }),
    ];
    const mismatched = makeAccount({
      readAt: 9_000,
      status: 'identityChanged',
      limits: [{ name: 'Week', used: 5, value: '5%', usedUp: false, nearlyUsedUp: false, resetIn: '5d' }],
    });
    const disabled = makeAccount({
      readAt: 9_500,
      status: 'disabled',
      limits: [{ name: 'Week', used: 2, value: '2%', usedUp: false, nearlyUsedUp: false, resetIn: '5d' }],
    });
    const { accounts } = mergeAccountReadings(
      local,
      [
        { id: 'peer1', label: 'Peer 1' },
        { id: 'peer2', label: 'Peer 2' },
      ],
      {
        peer1: { rows: [mismatched], offline: false },
        peer2: { rows: [disabled], offline: false },
      },
    );
    expect(accounts![0]!.readAt).toBe(1_000);
    expect(accounts![0]!.limits[0]!.used).toBe(98);
    expect(accounts![0]!.readingFrom).toBeUndefined();
  });

  test('breaks equal timestamp ties toward a fresh online reading', () => {
    const local = [
      makeAccount({
        readAt: 5_000,
        stale: true,
        usageError: 'Stale local',
      }),
    ];
    const peerFresh = makeAccount({
      readAt: 5_000,
      stale: false,
      usageError: '',
      limits: [{ name: 'Week', used: 42, value: '42%', usedUp: false, nearlyUsedUp: false, resetIn: '3d' }],
    });
    const { accounts } = mergeAccountReadings(
      local,
      [{ id: 'mac', label: 'Mac' }],
      { mac: { rows: [peerFresh], offline: false } },
    );
    expect(accounts![0]!.readingFrom).toBe('Mac');
    expect(accounts![0]!.stale).toBe(false);
    expect(accounts![0]!.limits[0]!.used).toBe(42);
  });
});
