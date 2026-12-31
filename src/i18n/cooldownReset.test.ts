import german from './locales/de.json';
import { stringKey } from './stringId';

declare const require: (name: string) => any;
const { afterAll, beforeAll, describe, expect, mock, test } = require('bun:test');

const words: Record<string, string> = german;
mock.module('./languageFile', () => ({
  readLanguageFile: () => Object.fromEntries(Object.entries(words).map(([english, own]) => [stringKey(english), own])),
  clearLanguageFileStatus: () => undefined,
  ensureLanguageFile: async () => null,
}));

const { setLanguage } = await import('./index');
const { cooldownReset } = await import('./cooldownReset');

const NOW = Date.parse('2027-03-01T12:00:00Z');
const inMinutes = (minutes: number): string | null => cooldownReset(new Date(NOW + minutes * 60_000).toISOString(), NOW);

describe('when a cooling account works again', () => {
  afterAll(() => setLanguage('en'));

  test('in English', () => {
    setLanguage('en');
    expect(inMinutes(5)).toBe('resets in 5m');
    expect(inMinutes(134)).toBe('resets in 2h 14m');
    expect(inMinutes(3 * 24 * 60)).toMatch(/^resets Thu \d/u);
    expect(inMinutes(-1)).toBe('ready soon');
    expect(cooldownReset('', NOW)).toBeNull();
  });

  describe('in German', () => {
    beforeAll(() => setLanguage('de'));

    test('the time stands where the sentence wants it', () => {
      const minutes = words['{count}m']!.replace('{count}', '5');
      expect(inMinutes(5)).toBe(words['resets in {time}']!.replace('{time}', minutes));
    });

    test('the day is a German one', () => {
      expect(inMinutes(3 * 24 * 60)).toContain('Do');
    });
  });
});
