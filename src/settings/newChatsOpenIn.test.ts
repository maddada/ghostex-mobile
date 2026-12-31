import { alwaysUseView, newChatsView, readNewChatsOpenIn, savedNewChatsView } from './newChatsOpenIn';

declare const require: (name: string) => any;
const { describe, expect, test } = require('bun:test');

describe('New chats open in', () => {
  test('is saved as the computer saves it, and an older yes or no still reads', () => {
    expect((['summary', 'normal', 'detailed'] as const).map(savedNewChatsView)).toEqual(['summary', false, true]);
    expect([true, false, 'summary', 'nonsense', undefined].map((value) => newChatsView(readNewChatsOpenIn(value, false)))).toEqual([
      'detailed',
      'normal',
      'summary',
      'normal',
      'normal',
    ]);
  });

  test('Always use this view goes on for the chat view and back to Normal', () => {
    expect(alwaysUseView('summary', false)).toEqual({ on: false, opensIn: 'summary' });
    expect(alwaysUseView('summary', 'summary')).toEqual({ on: true, opensIn: 'normal' });
    expect(alwaysUseView('detailed', 'summary')).toEqual({ on: false, opensIn: 'detailed' });
    expect(alwaysUseView('normal', true)).toEqual({ on: false, opensIn: 'normal' });
    expect(alwaysUseView('normal', false)).toBeNull();
  });
});
