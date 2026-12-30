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
  const state = { on: true, removalFails: false, doubleShown: false };
  const send = async (_: string, params: PushTokenParams) => {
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
        return 'refused' as const;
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
    pairingKey: async () => 'a2V5',
    hasPairingKey: async (id: string) => id !== 'hidden',
    forgetPairingKey: async () => undefined,
    machines: () => [
      { id: 'kept', label: 'Studio', hidden: false },
      state.doubleShown
        ? { id: 'hidden', label: 'Studio', hidden: false, deviceId: 'pairing-1' }
        : { id: 'hidden', label: 'Studio', hidden: true, deviceId: 'pairing-1', doubleOf: 'kept' },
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
  return { registration: new PushTokenRegistration(deps), held, accepted, sent, state };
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

test('an entry that is shown again registers for itself', async () => {
  const { registration, sent, state } = phone();
  state.doubleShown = true;
  await registration.sync();
  expect(sent).toEqual(['register kept', 'register hidden']);
});
