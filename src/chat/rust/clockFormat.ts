/**
 * How this phone writes dates and times, for the chat's timestamps (GitHub #1417).
 *
 * The Rust chat core reads no locale, so the host passes this in each turn's context (`ClockFormat` in
 * packages/gx-chat-core/src/state/context.rs). The date order is read from the phone's own rendering of 22 November
 * 2000, so it follows the device region; the clock follows Settings › General › Time format and the app's language
 * (src/time/clock.ts). A core built before a field ignores it, and this phone code sending nothing to an older core
 * keeps the old look.
 */

import { hour24, meridiem, type Meridiem } from '../../time/clock';

type DeviceDates = {
  dateOrder: 'dayMonth' | 'monthDay' | 'yearMonthDay';
  dateSeparator: string;
};

export type ChatCoreClockFormat = DeviceDates & {
  hour24: boolean;
  /** How the app's language writes AM and PM; the core's default is "amPm". */
  meridiem?: Meridiem;
};

/** The core's own default, for a phone that renders nothing usable. */
const DEFAULT_DATES: DeviceDates = { dateOrder: 'dayMonth', dateSeparator: '/' };

let cached: { readAt: number; dates: DeviceDates } | null = null;

/** The device's date order, read at most once a minute, with the clock as it is set now. */
export function chatClockFormat(nowMs: number): ChatCoreClockFormat {
  if (cached === null || nowMs - cached.readAt >= 60_000) {
    cached = { readAt: nowMs, dates: readDeviceDates() ?? DEFAULT_DATES };
  }
  return { hour24: hour24(), meridiem: meridiem(), ...cached.dates };
}

function readDeviceDates(): DeviceDates | undefined {
  try {
    const date = new Date(2000, 10, 22, 13, 0, 0).toLocaleDateString(undefined, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const year = date.indexOf('2000');
    const month = date.indexOf('11');
    const day = date.indexOf('22');
    if (month < 0 || day < 0) return undefined;
    const dateOrder = year >= 0 && year < month && year < day ? 'yearMonthDay' : month < day ? 'monthDay' : 'dayMonth';
    const separator = /[/.-]/.exec(date.replace('2000', ''))?.[0] ?? '/';
    return { dateOrder, dateSeparator: separator };
  } catch {
    return undefined;
  }
}
