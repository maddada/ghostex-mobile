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
const { sentText } = await import('./sentText');

describe('a sentence the computer finished in English, in the picked language', () => {
  beforeAll(() => setLanguage('de'));
  afterAll(() => setLanguage('en'));

  test('a sentence inside another is translated too', () => {
    expect(sentText('Work items turned off')).toBe(
      words['{sentence} turned off']!.replace('{sentence}', words['Work items']!),
    );
    expect(sentText('Playbook: Starting threads changed')).toBe(
      words['Playbook: {sentence} changed']!.replace('{sentence}', words['Starting threads']!),
    );
  });

  test("what a person wrote stays as it is, also when it looks like the computer's own words", () => {
    expect(sentText('Rule added: Work items turned off')).toBe(
      words['Rule added: {text}']!.replace('{text}', 'Work items turned off'),
    );
    expect(sentText('Kind of work added: $& {name}')).toBe(
      words['Kind of work added: {name}']!.replace('{name}', () => '$& {name}'),
    );
  });

  test('one it does not know stays in English', () => {
    expect(sentText('Something new happened')).toBe('Something new happened');
  });
});
