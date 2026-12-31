/** Run with `bun test test/appPromise.test.ts`: the tests have the app's Promise and async functions, not bun's own. */

import { readRemoteFiles } from '../src/docs/remoteFiles';
import { startRace } from '../src/remote/dialRace';
import { BuiltInPromise, HERMES_VERSION, HermesPromise } from './appPromise';

declare const require: (name: string) => any;
const { expect, test } = require('bun:test');

const outcome = (work: Promise<unknown>) =>
  work.then(
    (value) => ({ value }),
    (error: Error) => ({ error: error.name }),
  );
const missing = undefined as unknown as () => void;

test("the engine's files in test/hermes are of the version the app is built with", () => {
  expect(require('hermes-compiler/package.json').version).toBe(HERMES_VERSION);
});

test('a promise is the one of the engine, also from an async function of the app', async () => {
  expect(globalThis.Promise).toBe(HermesPromise);
  expect(HermesPromise).not.toBe(BuiltInPromise);
  const race = startRace([], { graceMs: 0, isFatal: () => false });
  expect(race.outcome).toBeInstanceOf(HermesPromise);
  await outcome(race.outcome);
  const read = readRemoteFiles(undefined as never, undefined as never, 0);
  expect(read).toBeInstanceOf(HermesPromise);
  await outcome(read);
});

test('`finally` without a function fails there, whoever made the promise', async () => {
  expect(await outcome(Promise.resolve('up').finally(missing))).toEqual({ error: 'TypeError' });
  expect(await outcome((async () => 'up')().finally(missing))).toEqual({ error: 'TypeError' });
  expect(await outcome(Promise.resolve('up').finally(() => undefined))).toEqual({ value: 'up' });
});
