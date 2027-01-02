/** Something let go comes to rest with its animation, and at once while the system asks for less motion. */
import { AccessibilityInfo } from 'react-native';

import { subscribeReduceMotion } from './reduceMotion';
import { settle } from './useSettle';

declare const test: (name: string, body: () => void | Promise<void>) => void;
declare const expect: (value: unknown) => { toEqual(expected: unknown): void };

/** What `settle` did, in order, with the setting on or off. */
async function settled(lessMotion: boolean): Promise<string[]> {
  const info = AccessibilityInfo as { isReduceMotionEnabled: () => Promise<boolean> };
  const before = info.isReduceMotionEnabled;
  info.isReduceMotionEnabled = async () => lessMotion;
  const stop = subscribeReduceMotion(() => undefined);
  await Promise.resolve();
  await Promise.resolve();
  const did: string[] = [];
  settle(
    { setValue: (to) => void did.push(`at ${to}`) },
    7,
    () => ({
      start: (then) => {
        did.push('moves');
        then?.({ finished: true });
      },
    }),
    () => void did.push('then'),
  );
  stop();
  info.isReduceMotionEnabled = before;
  return did;
}

test('a card let go moves to its place', async () => {
  expect(await settled(false)).toEqual(['moves', 'then']);
});

test('with less motion it is there at once, and what comes next still happens', async () => {
  expect(await settled(true)).toEqual(['at 7', 'then']);
  // Leaves the setting off for the other tests.
  expect(await settled(false)).toEqual(['moves', 'then']);
});
