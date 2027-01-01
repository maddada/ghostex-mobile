import { PushTokenRegistration, type PushTokenParams, type PushTokenSendOutcome } from './pushToken';

// The repo has no types for `bun:test`.
declare const require: (name: string) => any;
const { expect, test } = require('bun:test');

type Deps = ConstructorParameters<typeof PushTokenRegistration>[0];
type Sent = { machineId: string; params: PushTokenParams; current: () => boolean; answer: (outcome: PushTokenSendOutcome) => void };

function phone() {
  const sent: Sent[] = [];
  const timers: { ms: number; expire: () => void }[] = [];
  const settings = {
    enabled: true,
    askedAt: 1,
    finished: true,
    waiting: true,
    error: true,
    workerQuestions: false,
    choices: {},
  } as unknown as ReturnType<Deps['settings']>;
  const deps = {
    permission: async () => 'granted',
    settings: () => settings,
    projectId: () => 'project',
    obtainToken: async () => 'ExponentPushToken[made-up-token]',
    machines: () => [
      { id: 'asleep', label: 'Asleep' },
      { id: 'awake', label: 'Awake' },
    ],
    offersPush: () => true,
    offersSessionNames: () => false,
    offersAlertChoices: () => false,
    offersSeparateNeedsYou: () => false,
    sessionNames: () => false,
    send: (machineId: string, params: PushTokenParams, current: () => boolean) =>
      new Promise<PushTokenSendOutcome>((answer) => sent.push({ machineId, params, current, answer })),
    accepted: () => undefined,
    splitSupported: () => undefined,
    log: () => undefined,
    startTimer: (ms: number) => {
      const timer = Promise.withResolvers<void>();
      timers.push({ ms, expire: timer.resolve });
      return { expired: timer.promise, cancel: () => undefined };
    },
    inFront: () => true,
  } as unknown as Deps;
  const registration = new PushTokenRegistration(deps);
  const asked = (machineId: string) => sent.filter((entry) => entry.machineId === machineId);
  return { registration, settings, asked, timers };
}

const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test('a switch reaches the other computers while one sleeps, and that one when it answers', async () => {
  const { registration, settings, asked } = phone();
  await registration.sync();
  expect(asked('asleep')).toHaveLength(1);
  asked('awake')[0].answer('done');
  await settled();

  settings.enabled = false;
  await registration.sync();
  await settled();
  expect(asked('awake').map(({ params }) => params.action)).toEqual(['register', 'unregister']);
  expect(asked('asleep')).toHaveLength(1);
  expect(asked('asleep')[0].current()).toBe(false);

  asked('asleep')[0].answer('superseded');
  await settled();
  expect(asked('asleep').map(({ params }) => params.action)).toEqual(['register', 'unregister']);
});

test('a registration that arrives after it was turned off is taken back', async () => {
  const { registration, settings, asked } = phone();
  await registration.sync();
  settings.enabled = false;
  await registration.sync();
  asked('asleep')[0].answer('done');
  await settled();
  expect(asked('asleep').map(({ params }) => params.action)).toEqual(['register', 'unregister']);
});

test('the same question is not asked twice, and the tries of a computer that does not take it end', async () => {
  const { registration, asked, timers } = phone();
  await registration.sync();
  await registration.sync();
  expect(asked('asleep')).toHaveLength(1);
  for (let turn = 0; turn < 10; turn += 1) {
    asked('awake').at(-1)!.answer('unreachable');
    await settled();
    timers.at(-1)!.expire();
    await settled();
  }
  expect(timers.map(({ ms }) => ms)).toEqual([5_000, 15_000, 45_000]);
  expect(asked('awake')).toHaveLength(4);
  asked('asleep')[0].answer('done');
  await settled();
  await registration.sync();
  await settled();
  expect(asked('asleep')).toHaveLength(1);
});
