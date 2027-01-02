/** Run with `bun test src/components/sessions/unseenNews.test.ts`: what a coordinator's news shows in the list and the chat. */

import { tailAt } from '../../chat/native/transcript/quietLines';
import type { QuietStretch } from '../../chat/rust/document';
import { sessionRowIndicator } from './sessionStatus';

declare const require: (name: string) => any;
const { describe, expect, test } = require('bun:test');

const row = (fields: object) =>
  sessionRowIndicator({ activity: 'idle', backgroundWorkDetectedAt: '', ...fields } as never);

describe('a coordinator with updates', () => {
  const unseenNewsAt = '2027-01-01T10:00:00.000Z';

  test('has the blue dot, which every other dot covers', () => {
    expect(row({ unseenNewsAt })).toBe('attention');
    expect(row({})).toBe(null);
    expect(row({ unseenNewsAt, activity: 'working' })).toBe('working');
    expect(row({ unseenNewsAt, sendFailed: true })).toBe('failed');
    expect(row({ unseenNewsAt, muted: true })).toBe(null);
  });
});

test('a bubble stays in view while the line goes on past it', () => {
  const line = { key: 'quiet:a', start: 0, end: 4, text: '', kept: [{ row: 2, turns: [] }], tail: { row: 3, turns: [] } };
  const at = (index: number) => tailAt(line as QuietStretch, index)?.row ?? null;
  expect([0, 1, 2, 3].map(at)).toEqual([null, null, 2, 3]);
});
