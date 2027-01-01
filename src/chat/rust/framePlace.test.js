import { expect, test } from 'bun:test';

import { framePlace } from './host';

const write = (store, durable, value = 'x') => ({ type: 'writeStorage', key: { store, suffix: 's' }, value, durable });
const record = write('unsend', true);
const draft = write('drafts', false, JSON.stringify({ text: '…', submitted: true }));
const typed = write('drafts', false, JSON.stringify({ text: 'the next one', submitted: false }));
const sent = { type: 'hostAction', action: 'draftSubmitted', params: {} };
const call = { type: 'sendRpc', method: 'sendPrompt', params: {} };
const toast = { type: 'toast', text: 'x' };

test('a message sent shows before its record while the stored draft still has the words', () => {
  expect(framePlace([record, draft, sent])).toBe(0);
  expect(framePlace([record, draft, sent, call])).toBe(0);
  expect(framePlace([toast, record, draft, sent])).toBe(1);
  // With undo switched off, the draft's words are only told as sent once the computer answered.
  expect(framePlace([record, draft, call])).toBe(0);
});

test('a core that marks the draft as sent first keeps the record before the frame', () => {
  expect(framePlace([draft, sent, record])).toBe(3);
  expect(framePlace([draft, sent, record, call])).toBe(4);
});

test('a message taken back shows once that is stored', () => {
  expect(framePlace([record, typed])).toBe(1);
  expect(framePlace([write('unsend', true, null), draft, sent])).toBe(3);
});

test('a draft with other words does not stand in for the record', () => {
  expect(framePlace([record, typed, sent])).toBe(3);
  expect(framePlace([record, write('drafts', false, 'not json'), sent])).toBe(3);
  expect(framePlace([record, draft, sent, record, draft, sent])).toBe(6);
});

test('what else must outlast the app, or belongs on screen, still comes first', () => {
  expect(framePlace([record, draft, sent, write('answers', true)])).toBe(4);
  expect(framePlace([record, draft, sent, toast])).toBe(4);
});
