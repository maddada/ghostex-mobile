import { callLabel, durationLabel, runningTime } from './callTime';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void };

test("a call's time reads as on the computer (gx-chat-core tool_time_label, tool_duration_label)", () => {
  expect([0, 30, 1200, 9999, 41_000, 64_000, 3_840_000].map(callLabel).join(' | ')).toBe(
    '1ms | 30ms | 1.2s | 10.0s | 41s | 1m 4s | 1h 4m',
  );
  expect([100, 14_300, 60_000, 125_000, 3_600_000].map(durationLabel).join(' | ')).toBe(
    '0.1s | 14.3s | 1m | 2m 5s | 1h',
  );
});

test('a running call counts whole seconds and says nothing in the first one', () => {
  expect(runningTime(1000, 1999, durationLabel)).toBe('');
  expect(runningTime(1000, 9400, durationLabel)).toBe('8.0s');
  expect(runningTime(1000, 13_900, callLabel)).toBe('12s');
  // The phone's clock may be behind the computer's.
  expect(runningTime(5000, 1000, callLabel)).toBe('');
});
