/** Run with `bun test src/components/common/lastingSheets.test.ts`. GitHub #3694: a sheet stays until it has closed. */

type Matchers = { toBe(expected: unknown): void; toEqual(expected: unknown): void };
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => Matchers;
declare const jest: { useFakeTimers(): void; useRealTimers(): void; advanceTimersByTime(ms: number): void };

import { OUTLIVES_MS, SheetKeeper } from './lastingSheets';

const shown = (keeper: SheetKeeper<{ visible: boolean; title: string }>) =>
  keeper.read().map(({ key, props }) => `${key} ${props.title} ${props.visible ? 'open' : 'closing'}`);

test('a sheet whose owner goes while it is open closes, and is drawn until it has', () => {
  jest.useFakeTimers();
  const keeper = new SheetKeeper<{ visible: boolean; title: string }>();
  keeper.give('a', { visible: true, title: 'Snooze' });
  keeper.ownerLeft('a');
  expect(shown(keeper)).toEqual(['a Snooze closing']);
  jest.advanceTimersByTime(OUTLIVES_MS - 1);
  expect(shown(keeper)).toEqual(['a Snooze closing']);
  jest.advanceTimersByTime(1);
  expect(shown(keeper)).toEqual([]);
  jest.useRealTimers();
});

test('the sheet of the next card opens beside one that still closes, and stays', () => {
  jest.useFakeTimers();
  const keeper = new SheetKeeper<{ visible: boolean; title: string }>();
  keeper.give('a', { visible: true, title: 'Snooze' });
  keeper.give('a', { visible: false, title: 'Snooze' });
  keeper.ownerLeft('a');
  keeper.give('b', { visible: true, title: 'Snooze' });
  expect(shown(keeper)).toEqual(['a Snooze closing', 'b Snooze open']);
  jest.advanceTimersByTime(OUTLIVES_MS);
  expect(shown(keeper)).toEqual(['b Snooze open']);
  jest.useRealTimers();
});

test('a sheet that was never open is not drawn, and its owner goes without a trace', () => {
  const keeper = new SheetKeeper<{ visible: boolean; title: string }>();
  let told = 0;
  keeper.subscribe(() => (told += 1));
  keeper.give('a', { visible: false, title: 'Snooze' });
  keeper.ownerLeft('a');
  expect(shown(keeper)).toEqual([]);
  expect(told).toBe(0);
});
