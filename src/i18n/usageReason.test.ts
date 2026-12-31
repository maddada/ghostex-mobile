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
const { usageReason } = await import('./usageReason');

describe('why usage is old or missing, in the picked language', () => {
  beforeAll(() => setLanguage('de'));
  afterAll(() => setLanguage('en'));

  test('a sentence with nothing filled in', () => {
    const sentence = 'Usage could not be read yet. Ghostex keeps trying.';
    expect(usageReason(sentence)).toBe(words[sentence]!);
  });

  test('an age is said in the language too', () => {
    const own = words['Usage is from {age} ago. It updates when a chat uses this account.']!;
    const hours = words['{count}h']!.replace('{count}', '3');
    expect(usageReason('Usage is from 3 hours ago. It updates when a chat uses this account.')).toBe(own.replace('{age}', hours));
  });

  test('a computer named twice, and a name that looks like a pattern', () => {
    const said = usageReason("Usage is from 1 day ago, read on Studio (2). It updates when a chat uses this account or Studio (2) is on.");
    expect(said.split('Studio (2)').length).toBe(3);
    expect(said).not.toContain('Usage');
  });

  test('a login that ended, and a sentence that starts with a name', () => {
    const ended = 'This account needs to sign in again. Reconnect it.';
    expect(usageReason(ended)).toBe(words[ended]!);
    const own = words['{tool} did not finish reading your accounts. Try refreshing.']!;
    expect(usageReason('Claude Swap did not finish reading your accounts. Try refreshing.')).toBe(own.replace('{tool}', 'Claude Swap'));
  });

  test('a second sentence behind the first is said too', () => {
    const first = 'A session on this account reported that its one-year sign-in no longer works. Approve it again on {computer}.';
    const second = 'Ghostex found no copy of this login on this computer to restore.';
    expect(usageReason(`${first.replace('{computer}', 'Studio')} ${second}`)).toBe(
      `${words[first]!.replace('{computer}', 'Studio')} ${words[second]!}`,
    );
  });

  test('a sentence that is not listed stays as it came', () => {
    expect(usageReason('something else happened')).toBe('something else happened');
    expect(usageReason('')).toBe('');
  });
});
