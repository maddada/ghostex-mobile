/** Run with `bun test src/chat/native/coordinatorDrafts.test.ts`: a chat opened with Coordinator stays one until its first message. */

import {
  FIRST_LINE,
  coordinatorFirstMessage,
  isCoordinatorDraft,
  openedAsCoordinator,
  setCoordinatorDraft,
  takeCoordinatorHint,
} from './coordinatorDrafts';
import { useStartingChats } from './startingChats';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(value: unknown): void; toEqual(value: unknown): void };

test('only the chat opened with Coordinator has it on, also after it was left', () => {
  openedAsCoordinator('pc:G1');
  expect(isCoordinatorDraft('pc:G1')).toBe(true);
  expect(isCoordinatorDraft('pc:G2')).toBe(false);
  setCoordinatorDraft('pc:G1', false);
  expect(isCoordinatorDraft('pc:G1')).toBe(false);
});

test('the hint about the next step comes once, and not after Coordinator was turned off', () => {
  openedAsCoordinator('pc:G3');
  expect(takeCoordinatorHint('pc:G3')).toBe(true);
  expect(takeCoordinatorHint('pc:G3')).toBe(false);
  openedAsCoordinator('pc:G4');
  setCoordinatorDraft('pc:G4', false);
  expect(takeCoordinatorHint('pc:G4')).toBe(false);
});

test('the first message is the guide line, then what was typed', () => {
  expect(coordinatorFirstMessage('')).toBe(FIRST_LINE);
  expect(coordinatorFirstMessage('Setup', ' Ship the menu ')).toBe(`${FIRST_LINE}\n\nSetup\n\nShip the menu`);
});

test('a coordinator can be sent with nothing typed, another chat can not', () => {
  const store = useStartingChats.getState;
  const id = store().begin('pc:P9', 'Claude', true);
  store().send(id);
  expect(store().settle(id)).toEqual({ text: '', send: true });
  const unsent = store().begin('pc:P9', 'Claude', true);
  expect(store().settle(unsent)).toBe(null);
});
