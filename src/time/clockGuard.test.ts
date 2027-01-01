/** Keeps every clock time a person reads in clock.ts (CDXC:TimeFormat 2026-12-31): a new one elsewhere fails here. */
declare const require: (name: string) => any;
const { expect, test } = require('bun:test');
const { readdirSync, readFileSync } = require('node:fs') as {
  readdirSync(path: string, options: { recursive: true }): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { fileURLToPath } = require('node:url') as { fileURLToPath(url: URL): string };

/** What writes a time of day, or takes one apart to write it by hand. */
const CLOCKS: readonly RegExp[] = [
  /\.toLocaleTimeString\(/gu,
  /\.toTimeString\(/gu,
  /\btimeStyle\b/gu,
  // A date's `toLocaleString` with an hour in its options, or with none, which prints the time as well.
  /\.toLocale(?:Date)?String\([^;]{0,240}?\bhour(?:12|Cycle)?:/gu,
  /\.DateTimeFormat\([^;]{0,240}?\bhour(?:12|Cycle)?:/gu,
  /new Date\([^;()]*\)\.toLocaleString\(\)/gu,
  /\.get(?:UTC)?Hours\(\)/gu,
  // The "HH:MM" of an ISO time.
  /\.(?:slice|substring)\(11, ?1[69]\)/gu,
];

/** Machine output, and hours handed to clock.ts: how many each file may have, and why. */
const ALLOWED: Readonly<Record<string, readonly [count: number, why: string]>> = {
  'app/appLog.ts': [1, 'log lines'],
  'components/common/dialog/DateTimeWheelSheet.tsx': [1, "the hour wheel's row"],
  'feedback/crashReports.ts': [1, "a shared file's name"],
  'feedback/feedbackImages.ts': [1, "a picture's first bytes, no time"],
  'find/findFormat.ts': [1, 'the UTC hour, written by clockOf'],
  'screens/AutomationEditorScreen.tsx': [1, 'the "09:00" sent to the computer'],
  'screens/settings/DeviceChecks.tsx': [1, 'the UTC time, written by sentClock'],
};

const withoutComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/(^|\s)\/\/.*$/gmu, '$1');

const clocksIn = (source: string): number =>
  CLOCKS.reduce((count, pattern) => count + (withoutComments(source).match(pattern)?.length ?? 0), 0);

test('no clock time is written outside src/time/clock.ts', () => {
  const src = fileURLToPath(new URL('..', import.meta.url));
  const found: Record<string, number> = {};
  for (const file of readdirSync(src, { recursive: true })) {
    if (!/\.tsx?$/u.test(file) || /\.(?:test|generated)\.tsx?$/u.test(file) || file === 'time/clock.ts') continue;
    const count = clocksIn(readFileSync(`${src}/${file}`, 'utf8'));
    if (count > 0) found[file] = count;
  }
  // A new entry here means: write that time with clockTime() or clockOf() of src/time/clock.ts, and call useHour24()
  // in the component that shows it. Only machine output belongs in ALLOWED.
  expect(found).toEqual(Object.fromEntries(Object.entries(ALLOWED).map(([file, [count]]) => [file, count])));
});

test('the guard sees each way of writing one', () => {
  for (const line of [
    "at.toLocaleTimeString([], { hour: 'numeric' })",
    "at.toLocaleString(undefined, {\n  day: 'numeric',\n  hour: '2-digit',\n})",
    "new Intl.DateTimeFormat('en', { timeStyle: 'short' })",
    'new Date(at).toLocaleString()',
    "`${pad2(at.getHours())}:${pad2(at.getMinutes())}`",
    'iso.slice(11, 16)',
  ]) {
    expect([line, clocksIn(line)]).toEqual([line, 1]);
  }
  for (const line of ["at.toLocaleDateString(undefined, { day: 'numeric' })", 'count.toLocaleString()', '// at.getHours()']) {
    expect([line, clocksIn(line)]).toEqual([line, 0]);
  }
});
