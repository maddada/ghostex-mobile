/** Run with `bun test src/chat/native/composer/effortSteps.test.ts`. */

import { nearestStop, stepsOf, swipeAxis } from './effortSteps';

declare const describe: (name: string, body: () => void) => void;
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(value: unknown): void };

const steps = stepsOf([
  { value: 'low', label: 'Low' },
  { value: 'high', label: 'High' },
  { value: 'max', label: 'Max', unavailable: "Can't be used in a coordinator." },
]);

describe('the effort slider', () => {
  test('a swipe up or down that began on it sets nothing', () => {
    expect(swipeAxis(3, 4)).toBe(null);
    expect(swipeAxis(5, -40)).toBe('across');
    expect(swipeAxis(9, 30)).toBe('across');
    expect(swipeAxis(-24, 11)).toBe('along');
  });

  test('a touch past a blocked level means the last usable one', () => {
    expect(nearestStop(steps, 1)).toBe(1);
    expect(nearestStop(steps, 1, true)).toBe(2);
  });
});
