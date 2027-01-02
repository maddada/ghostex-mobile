import { afterEach, expect, jest, test } from 'bun:test';
import { notePersonActive, personQuietIn, personStartsWaiting } from './personWaits';

afterEach(() => jest.useRealTimers());

test('the person is quiet some time after the last touch, and once what they look at is open', () => {
  jest.useFakeTimers();
  expect(personQuietIn(2_500)).toBe(0);
  notePersonActive();
  jest.advanceTimersByTime(1_000);
  expect(personQuietIn(2_500)).toBe(1_500);
  jest.advanceTimersByTime(1_500);
  expect(personQuietIn(2_500)).toBe(0);
  const first = personStartsWaiting();
  const second = personStartsWaiting();
  jest.advanceTimersByTime(5_000);
  first();
  first();
  expect(personQuietIn(2_500)).toBe(2_500);
  second();
  expect(personQuietIn(2_500)).toBe(0);
  // One that never opens doesn't hold for good.
  const never = personStartsWaiting();
  jest.advanceTimersByTime(15_000);
  expect(personQuietIn(2_500)).toBe(0);
  // The phone's clock is set back.
  notePersonActive();
  expect(personQuietIn(2_500, Date.now() - 20_000)).toBe(0);
  never();
});
