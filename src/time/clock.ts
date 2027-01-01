/**
 * The one place that writes a time of day a person reads: "1:30 PM" or "13:30", as Settings › General › Time format
 * says, in the app's language. It reads the synced value itself, so a time drawn anywhere needs nothing passed in; a
 * screen that shows one calls `useHour24()` as well, so it redraws at once when the setting changes.
 *
 * CDXC:TimeFormat 2026-12-31 DECISION:
 * User: "in settings general add ability to set PM vs 24h time and if we pick pm (default) then please everywhere set it to show pm not 24h". So the phone's own 12 or 24-hour switch decides nothing any more, for new and existing users alike; dates still follow the phone's region. The time is built from hours and minutes rather than by `toLocaleTimeString`, whose spaces and AM/PM differ between iPhone and Android. `clockGuard.test.ts` refuses a clock time written anywhere else; ISO times, logs, file names and what a computer is sent keep their own form.
 * SEE-ALSO: packages/i18n/src/clock.rs (the computer's), packages/gx-chat-core/src/state/context.rs (`ClockFormat`, the chat's times).
 */

import { currentLanguage } from '../i18n';
import { useSyncedEntriesStore, type SyncedEntriesState } from '../settingsSync/syncedEntries';

export type TimeFormat = '12h' | '24h';

/** The synced key of the setting; settingsSync/timeFormat.ts writes it. */
export const TIME_FORMAT_SYNC_KEY = 'always/setting/timeFormat';

/** Anything but "24h", also a missing value, is the default. */
const picks24 = (state: SyncedEntriesState): boolean => state.values[TIME_FORMAT_SYNC_KEY] === '24h';

/** Whether times are written as "13:30". */
export function hour24(): boolean {
  return picks24(useSyncedEntriesStore.getState());
}

/** `hour24()` for a component: it draws again when the setting changes here or on a computer. */
export function useHour24(): boolean {
  return useSyncedEntriesStore(picks24);
}

/** How a language writes AM and PM, by the names the chat core knows them under. */
export type Meridiem = 'amPm' | 'spanish' | 'chinese' | 'japanese' | 'turkish';

/** What stands before and after a morning's and an afternoon's time, spaces included. */
const AROUND: Readonly<Record<Meridiem, readonly [am: readonly [string, string], pm: readonly [string, string]]>> = {
  amPm: [
    ['', ' AM'],
    ['', ' PM'],
  ],
  spanish: [
    ['', ' a. m.'],
    ['', ' p. m.'],
  ],
  chinese: [
    ['上午', ''],
    ['下午', ''],
  ],
  japanese: [
    ['午前', ''],
    ['午後', ''],
  ],
  turkish: [
    ['ÖÖ ', ''],
    ['ÖS ', ''],
  ],
};

/** The app language's way of writing AM and PM. */
export function meridiem(): Meridiem {
  switch (currentLanguage()) {
    case 'es':
      return 'spanish';
    case 'zh-CN':
      return 'chinese';
    case 'ja':
      return 'japanese';
    case 'tr':
      return 'turkish';
    default:
      return 'amPm';
  }
}

const pad2 = (value: number): string => String(value).padStart(2, '0');

/** The hour with whatever follows it (":30"), and AM or PM on the side the language wants it. */
function around(hour: number, rest: string): string {
  if (hour24()) return `${pad2(hour)}${rest}`;
  const [before, after] = AROUND[meridiem()][hour >= 12 ? 1 : 0];
  return `${before}${hour % 12 === 0 ? 12 : hour % 12}${rest}${after}`;
}

/** A time of day from its numbers: "1:30 PM", or "1:30:05 PM" with a second. */
export function clockOf(hour: number, minute: number, second?: number): string {
  return around(hour, `:${pad2(minute)}${second === undefined ? '' : `:${pad2(second)}`}`);
}

/** An hour alone, for the time wheel: "1 PM" or "13". */
export function hourOf(hour: number): string {
  return around(hour, '');
}

/** The time of `date` in the phone's time zone. */
export function clockTime(date: Date, { seconds = false }: { seconds?: boolean } = {}): string {
  return clockOf(date.getHours(), date.getMinutes(), seconds ? date.getSeconds() : undefined);
}

/** "24 Dec, 1:30 PM": `day` as the caller writes its date, then the time of `date`. */
export function dayAndClock(day: string, date: Date): string {
  return `${day}, ${clockTime(date)}`;
}

/** "24 Dec, 1:30 PM" or "Dec 24, 1:30 PM", the day as the phone's region writes it. */
export function shortDayAndClock(date: Date): string {
  return dayAndClock(date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }), date);
}

/** "Tue, Dec 8, 9:00 PM" in the phone's time zone, or '' when `at` is no time. */
export function weekdayAndClock(at: string): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  return dayAndClock(date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }), date);
}

/** Lower case without spaces and without the dots of "p. m."; the dot in "1.30" is a colon. */
function squeezed(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/gu, '')
    .replace(/(\d)\.(?=\d)/gu, '$1:')
    .replace(/\./gu, '')
    .replace(/：/gu, ':');
}

/** Every way of writing AM (false) and PM (true), the longest first, so "pm" is not read as "p" with an "m" left. */
const MERIDIEM_WORDS: readonly (readonly [word: string, afternoon: boolean])[] = [
  ['a', false] as const,
  ['p', true] as const,
  ...Object.values(AROUND).flatMap(([am, pm]) => [
    ...am.map((word) => [squeezed(word), false] as const),
    ...pm.map((word) => [squeezed(word), true] as const),
  ]),
]
  .filter(([word]) => word.length > 0)
  .sort(([a], [b]) => b.length - a.length);

/**
 * A typed or sent time of day, whichever way Settings writes it: "13:30", "1:30 PM", "1:30pm", "1pm", "1.30 p. m.",
 * "下午1:30". Null for anything else, and for an hour alone ("9" could be either).
 */
export function parseClock(text: string): { hour: number; minute: number } | null {
  const all = squeezed(text);
  const found = MERIDIEM_WORDS.find(([word]) => all.startsWith(word) || all.endsWith(word));
  const digits =
    found === undefined
      ? all
      : all.endsWith(found[0])
        ? all.slice(0, -found[0].length)
        : all.slice(found[0].length);
  const match = /^(\d{1,2})(?::(\d{2}))?$/u.exec(digits);
  if (match === null || (found === undefined && match[2] === undefined)) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  if (minute > 59 || hour > 23) return null;
  if (found === undefined) return { hour, minute };
  const afternoon = found[1];
  // "13:30 PM" says the same thing twice; "13:30 AM" and "0:30 PM" are nothing.
  if (hour > 12) return afternoon ? { hour, minute } : null;
  if (hour === 0) return null;
  return { hour: (hour % 12) + (afternoon ? 12 : 0), minute };
}

/** A "09:00" as computers send and save it, as the setting writes it; anything else stays as it came. */
export function sentClock(time: string): string {
  const parsed = parseClock(time);
  return parsed === null ? time : clockOf(parsed.hour, parsed.minute);
}
