/** Run with `bun test src/notifications/pushToken.test.ts`: a computer saved twice keeps one push registration. */

import type { PushAddress, PushTokenDeps, PushTokenParams } from './pushToken';

declare const require: (name: string) => any;
const { expect, test } = require('bun:test');

const { PushTokenRegistration } = await import('./pushToken');

const APPLE = 'ab'.repeat(32);
const EXPO = 'ExponentPushToken[made-up-token-1]';

/** A phone that saved one computer twice; `held` is what that computer holds, by the phone's id for it. */
function phone() {
  const held = new Map<string, { token: string; deviceId?: string }>([
    ['hidden', { token: EXPO, deviceId: 'pairing-1' }],
  ]);
  const accepted = new Map<string, boolean>([['hidden', true]]);
  const sent: string[] = [];
  const keys = new Set<string>();
  const unreachable = new Set<string>();
  const state = { on: true, removalFails: false, double: 'hidden' as 'hidden' | 'shown' | 'hiddenByHand' };
  const send = async (_: string, params: PushTokenParams) => {
    if (unreachable.has(params.machineId)) return 'unreachable' as const;
    if (params.machineId === 'other') return 'done' as const;
    sent.push(`${params.action} ${params.machineId}`);
    if (params.action === 'unregister') {
      held.delete(params.machineId);
      return 'done' as const;
    }
    const token = params.apnsToken ?? params.token!;
    // As gxserver: refused only when another id holds the same token or the same pairing.
    for (const [id, other] of held) {
      if (id === params.machineId) continue;
      if (other.token === token || (params.deviceId !== undefined && other.deviceId === params.deviceId)) {
        return other.token === token ? ('tokenHeld' as const) : ('refused' as const);
      }
    }
    held.set(params.machineId, { token, deviceId: params.deviceId });
    return 'done' as const;
  };
  const deps = {
    service: 'apple',
    permission: async () => 'granted',
    settings: () => ({
      enabled: state.on,
      finished: true,
      waiting: true,
      error: true,
      workerQuestions: false,
      askedAt: '2026-12-01T00:00:00Z',
      choices: {
        approvals: 'sound',
        questions: 'sound',
        waiting: 'sound',
        finished: 'sound',
        errors: 'sound',
        threadReports: 'off',
      },
    }),
    obtainToken: async () => ({ token: APPLE, environment: 'production' }) as PushAddress,
    pairingKey: async (id: string) => {
      keys.add(id);
      return 'a2V5';
    },
    hasPairingKey: async (id: string) => keys.has(id),
    forgetPairingKey: async (id: string) => void keys.delete(id),
    machines: () => [
      { id: 'other', label: 'Laptop', hidden: false },
      { id: 'kept', label: 'Studio', hidden: false },
      {
        id: 'hidden',
        label: 'Studio',
        hidden: state.double !== 'shown',
        deviceId: 'pairing-1',
        ...(state.double === 'hidden' ? { doubleOf: 'kept' } : {}),
      },
    ],
    removeDouble: async (_: string, id: string) =>
      !state.removalFails && (await send('kept', { action: 'unregister', machineId: id })) === 'done',
    offersPush: () => true,
    offersRelay: () => true,
    offersSessionNames: () => false,
    sessionNames: () => false,
    offersAlertChoices: () => false,
    offersSeparateNeedsYou: () => false,
    send,
    lookUp: () => undefined,
    accepted: (id: string, holds: boolean) => void accepted.set(id, holds),
    splitSupported: () => undefined,
    acceptedBefore: (id: string) => accepted.get(id) ?? false,
    log: () => undefined,
    startTimer: () => ({ expired: new Promise<void>(() => undefined), cancel: () => undefined }),
    inFront: () => true,
  } as unknown as PushTokenDeps;
  return { registration: new PushTokenRegistration(deps), held, accepted, sent, state, unreachable };
}

test('the hidden double of an earlier app version goes once the kept entry is registered', async () => {
  const { registration, held, accepted, sent } = phone();
  await registration.sync();
  expect([...held.keys()]).toEqual(['kept']);
  expect(accepted.get('hidden')).toBe(false);
  await registration.sync();
  expect(sent).toEqual(['register kept', 'unregister hidden']);
});

test('a removal that did not arrive is tried again at the next occasion', async () => {
  const { registration, held, accepted, state } = phone();
  state.removalFails = true;
  await registration.sync();
  expect([...held.keys()].sort()).toEqual(['hidden', 'kept']);
  expect(accepted.get('hidden')).toBe(true);
  state.removalFails = false;
  await registration.sync();
  expect([...held.keys()]).toEqual(['kept']);
});

test('turning notifications off still reaches the hidden double', async () => {
  const { registration, held, state } = phone();
  state.on = false;
  await registration.sync();
  expect(held.size).toBe(0);
});

test('with both entries shown, the refused one gives up its registration of an earlier app version', async () => {
  const { registration, held, accepted, sent, state } = phone();
  state.double = 'shown';
  await registration.sync();
  expect([...held.keys()]).toEqual(['kept']);
  expect(accepted.get('hidden')).toBe(false);
  await registration.sync();
  expect(sent.filter((request) => request === 'unregister hidden')).toHaveLength(1);
});

test('a hidden double shown again before its old registration was removed gives it up', async () => {
  const { registration, held, state } = phone();
  state.removalFails = true;
  await registration.sync();
  expect([...held.keys()].sort()).toEqual(['hidden', 'kept']);
  state.double = 'shown';
  await registration.sync();
  expect([...held.keys()]).toEqual(['kept']);
});

test('an entry the person hid gives up its registration of an earlier app version', async () => {
  const { registration, held, accepted, state } = phone();
  state.double = 'hiddenByHand';
  await registration.sync();
  expect([...held.keys()]).toEqual(['kept']);
  expect(accepted.get('hidden')).toBe(false);
});

test('a shown entry takes over from a hidden one that registered first', async () => {
  const { registration, held, state, unreachable } = phone();
  state.double = 'hiddenByHand';
  unreachable.add('kept');
  await registration.sync();
  expect(held.get('hidden')?.token).toBe(APPLE);
  unreachable.clear();
  await registration.sync();
  await registration.sync();
  expect([...held.keys()]).toEqual(['kept']);
});

test('a shown entry registers again once the other one is gone', async () => {
  const { registration, held, state } = phone();
  state.double = 'shown';
  await registration.sync();
  await registration.removing({ id: 'kept', label: 'Studio' });
  await registration.sync();
  expect(held.get('hidden')?.token).toBe(APPLE);
});
