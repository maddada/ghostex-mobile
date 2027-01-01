import { nextPhase, queuePanelHeight, type QueuePanelEvent, type QueuePanelPhase } from './queuePanelPhase';

// `bun test` provides this; the app’s types don’t know it.
const { describe, expect, test } = require('bun:test');

const after = (...events: QueuePanelEvent[]): QueuePanelPhase => events.reduce(nextPhase, 'closed');
const tap = (typed: boolean): QueuePanelEvent => ({ type: 'toggle', typed });

describe('the queue in the keyboard’s place', () => {
  test('a tap opens it and another folds it; the keyboard comes back only if it was up', () => {
    expect(after(tap(true))).toBe('open');
    expect(after(tap(true), tap(true))).toBe('leaving');
    expect(after(tap(true), tap(true), { type: 'keyboard' })).toBe('closed');
    expect(after(tap(false), tap(false))).toBe('closed');
  });
  test('typing folds it, and the room stays until the keyboard is there', () => {
    expect(after(tap(false), { type: 'focused' })).toBe('leaving');
    expect(after(tap(false), { type: 'focused' }, { type: 'keyboard' })).toBe('closed');
    expect(after({ type: 'focused' })).toBe('closed');
  });
  test('a tap while the keyboard is on its way opens it again', () => {
    expect(after(tap(true), tap(true), tap(true))).toBe('open');
  });
  test('it is as tall as the keyboard, and never more than half of the chat', () => {
    expect(queuePanelHeight(336, 914, 914)).toBe(336);
    expect(queuePanelHeight(undefined, 900, 900)).toBe(342);
    expect(queuePanelHeight(260, 411, 411)).toBe(206);
    // In a pane.
    expect(queuePanelHeight(336, 914, 400)).toBe(200);
  });
});
