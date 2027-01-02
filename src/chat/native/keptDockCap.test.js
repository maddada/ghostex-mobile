import { describe, expect, test } from 'bun:test';

import { dockCapOf } from './chatColumn';

describe('the cap of the Inbox while a chat opens', () => {
  const kept = new Map([
    ['800', 300],
    ['800 a', 340],
  ]);
  test('is the one this chat rested at', () => {
    expect(dockCapOf(253, false, 800, 'a', kept)).toBe(340);
  });
  test('is the last chat’s in such a window for a chat that was not open before', () => {
    expect(dockCapOf(253, false, 800, 'b', kept)).toBe(300);
  });
  test('is its own in a window no chat was open in, and there is none before the first measure', () => {
    expect(dockCapOf(253, false, 360, 'a', kept)).toBe(253);
    expect(dockCapOf(undefined, false, 360, 'a', kept)).toBe(undefined);
  });
  test('is its own once it rests', () => {
    expect(dockCapOf(253, true, 800, 'a', kept)).toBe(253);
  });
});
