import type { LanguageCode } from '../i18n';

declare const require: (name: string) => any;
const { afterEach, describe, expect, mock, test } = require('bun:test');

mock.module('../i18n/languageFile', () => ({
  readLanguageFile: () => null,
  clearLanguageFileStatus: () => undefined,
  ensureLanguageFile: async () => null,
}));

const { LANGUAGES, setLanguage } = await import('../i18n');
const { useSyncedEntriesStore } = await import('../settingsSync/syncedEntries');
const { clockOf, clockTime, dayAndClock, hour24, hourOf, meridiem, parseClock, sentClock, TIME_FORMAT_SYNC_KEY } =
  await import('./clock');
const { chatClockFormat } = await import('../chat/rust/clockFormat');

const setFormat = (value: unknown): void => useSyncedEntriesStore.setState({ values: { [TIME_FORMAT_SYNC_KEY]: value } });

afterEach(() => {
  useSyncedEntriesStore.setState({ values: {} });
  setLanguage('en');
});

describe('with AM and PM, the default', () => {
  test('a missing or unknown value is 12 hours', () => {
    expect(hour24()).toBe(false);
    for (const value of ['12h', '24', true, null]) {
      setFormat(value);
      expect(hour24()).toBe(false);
    }
  });

  test('midnight, noon and the hours around them', () => {
    expect(clockOf(0, 0)).toBe('12:00 AM');
    expect(clockOf(0, 30)).toBe('12:30 AM');
    expect(clockOf(9, 5)).toBe('9:05 AM');
    expect(clockOf(11, 59)).toBe('11:59 AM');
    expect(clockOf(12, 0)).toBe('12:00 PM');
    expect(clockOf(13, 30)).toBe('1:30 PM');
    expect(clockOf(23, 59)).toBe('11:59 PM');
    expect(clockOf(13, 30, 5)).toBe('1:30:05 PM');
    expect(hourOf(0)).toBe('12 AM');
    expect(hourOf(13)).toBe('1 PM');
  });

  const WRITTEN: Record<LanguageCode, [morning: string, afternoon: string, midnight: string, noon: string]> = {
    en: ['1:30 AM', '1:30 PM', '12:00 AM', '12:00 PM'],
    id: ['1:30 AM', '1:30 PM', '12:00 AM', '12:00 PM'],
    ru: ['1:30 AM', '1:30 PM', '12:00 AM', '12:00 PM'],
    fr: ['1:30 AM', '1:30 PM', '12:00 AM', '12:00 PM'],
    de: ['1:30 AM', '1:30 PM', '12:00 AM', '12:00 PM'],
    'pt-BR': ['1:30 AM', '1:30 PM', '12:00 AM', '12:00 PM'],
    pl: ['1:30 AM', '1:30 PM', '12:00 AM', '12:00 PM'],
    es: ['1:30 a. m.', '1:30 p. m.', '12:00 a. m.', '12:00 p. m.'],
    'zh-CN': ['上午1:30', '下午1:30', '上午12:00', '下午12:00'],
    ja: ['午前1:30', '午後1:30', '午前12:00', '午後12:00'],
    tr: ['ÖÖ 1:30', 'ÖS 1:30', 'ÖÖ 12:00', 'ÖS 12:00'],
  };
  for (const { code } of LANGUAGES) {
    test(`in ${code}`, () => {
      setLanguage(code);
      expect([clockOf(1, 30), clockOf(13, 30), clockOf(0, 0), clockOf(12, 0)]).toEqual(WRITTEN[code]);
    });
  }
});

test('24 hours is two digits in every language', () => {
  setFormat('24h');
  for (const { code } of LANGUAGES) {
    setLanguage(code);
    expect([clockOf(0, 0), clockOf(9, 5), clockOf(13, 30), clockOf(13, 30, 5), hourOf(9)]).toEqual([
      '00:00',
      '09:05',
      '13:30',
      '13:30:05',
      '09',
    ]);
  }
});

test('a date gives its own time, after the day', () => {
  const date = new Date(2026, 11, 24, 14, 46, 9);
  expect(clockTime(date)).toBe('2:46 PM');
  expect(clockTime(date, { seconds: true })).toBe('2:46:09 PM');
  expect(dayAndClock('Dec 24', date)).toBe('Dec 24, 2:46 PM');
  setFormat('24h');
  expect(dayAndClock('Dec 24', date)).toBe('Dec 24, 14:46');
});

describe('a typed time', () => {
  const read = (text: string): string | null => {
    const time = parseClock(text);
    return time === null ? null : `${time.hour}:${time.minute}`;
  };

  test('reads both ways whatever is set', () => {
    for (const format of ['12h', '24h']) {
      setFormat(format);
      for (const text of [
        '13:30',
        '1:30 PM',
        '1:30pm',
        '1.30 p.m.',
        '1:30 p. m.',
        '1:30p',
        '下午1:30',
        '午後1:30',
        'ÖS 1:30',
      ]) {
        expect([text, read(text)]).toEqual([text, '13:30']);
      }
      expect(read('1pm')).toBe('13:0');
      expect(read('12 am')).toBe('0:0');
      expect(read('12:15 PM')).toBe('12:15');
      expect(read('09:05')).toBe('9:5');
    }
  });

  test('refuses what is no time', () => {
    for (const text of ['', '9', '25:00', '9:5', '9:60', '0:30 PM', '13:30 AM', 'soon', 'pm']) {
      expect([text, read(text)]).toEqual([text, null]);
    }
  });

  test('reads what every language writes', () => {
    for (const { code } of LANGUAGES) {
      setLanguage(code);
      for (let hour = 0; hour < 24; hour += 1) expect(read(clockOf(hour, 7))).toBe(`${hour}:7`);
    }
  });

  test('a sent time is written as set, and anything else stays', () => {
    expect(sentClock('09:00')).toBe('9:00 AM');
    expect(sentClock('noon')).toBe('noon');
    setFormat('24h');
    expect(sentClock('09:00')).toBe('09:00');
  });
});

test('the chat core gets a changed setting at once, within the minute its dates are kept', () => {
  const before = chatClockFormat(1_000);
  expect([before.hour24, before.meridiem]).toEqual([false, 'amPm']);
  setFormat('24h');
  setLanguage('ja');
  expect(meridiem()).toBe('japanese');
  expect(chatClockFormat(2_000)).toEqual({ ...before, hour24: true, meridiem: 'japanese' });
});
