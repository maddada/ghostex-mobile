import { noteAge, shortAge } from './questionAge';

// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types).
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void };

const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;

test("a row's time is short whatever chat core the app has", () => {
  const at = (hours: number) => NOW - hours * HOUR;
  expect(noteAge({ at: at(30), age: '30h' }, NOW)).toBe('1d');
  expect(noteAge({ at: at(63 * 24), age: '63d' }, NOW)).toBe('9w');
  expect(noteAge({ at: at(400 * 24), age: '400d' }, NOW)).toBe('1y');
  expect(noteAge({ at: at(5), age: '2 times', count: '2 times' }, NOW)).toBe('5h');
  expect(noteAge({ at: at(5), sent: '2:10 PM' }, NOW)).toBe('5h');
  expect(noteAge({ at: at(63 * 24), age: '', sent: '10/27' }, NOW)).toBe('9w');
  // As the 14.3.0 core sends a suggestion that came up once.
  expect(noteAge({ at: at(5), age: '12:53 AM', sent: '12:53 AM', count: '' }, NOW)).toBe('5h');
  expect(noteAge({ at: at(5), age: 'back in 24h', sent: '12:53 AM', count: '' }, NOW)).toBe('back in 24h');
  expect(noteAge(null, NOW)).toBe('');
});

test('only a long time is shortened: a snoozed row still says when it is back', () => {
  expect(noteAge({ at: NOW - 5 * HOUR, age: 'back in 30h' }, NOW)).toBe('back in 30h');
  for (const kept of ['now', '45m', '23h', '6d', '7w', '', 'back in 3d']) expect(shortAge(kept)).toBe(kept);
  expect(['24h', '47h', '7d', '364d', '365d'].map(shortAge).join()).toBe('1d,1d,1w,52w,1y');
});
