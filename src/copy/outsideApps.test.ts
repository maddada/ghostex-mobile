/** Run with `bun test src/copy/outsideApps.test.ts`: the computer's sentences keep what is filled in. */

import { fromComputer, usedAgo } from './outsideApps';

type Matchers = { toBe(expected: unknown): void };
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => Matchers;

test("a computer's sentence comes back whole, with its numbers and reasons", () => {
  for (const sentence of [
    "That code isn't right. 3 tries left.",
    "It is closed now, but that couldn't be saved (No space left (28)). It would open again when Ghostex restarts. Free some space, then do it again.",
    'Something nobody listed. {left}',
  ]) {
    expect(fromComputer(sentence)).toBe(sentence);
  }
});

test('when an app was last used', () => {
  expect(usedAgo(10_000, 9_000)).toBe('Used just now');
  expect(usedAgo(3_600_000 * 5, 0)).toBe('Used 5 h ago');
});
