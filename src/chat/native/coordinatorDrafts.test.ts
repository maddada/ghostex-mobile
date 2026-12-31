/** Run with `bun test src/chat/native/coordinatorDrafts.test.ts`: a chat opened with Coordinator stays one until its first message. */

import {
  FIRST_LINE,
  coordinatorFirstMessage,
  isCoordinatorDraft,
  openedAsCoordinator,
  promotionRefusal,
  sendAsCoordinator,
  setCoordinatorDraft,
  takeCoordinatorHint,
} from './coordinatorDrafts';
import { ComposerModel } from '../rust/composer';
import { useStartingChats } from './startingChats';

declare const test: (name: string, body: () => void | Promise<void>) => void;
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

/** A chat box with `text` typed, holding a message as `RustChatHost.composerInput` does, and what left it. */
function chatBox(text: string) {
  const model = new ComposerModel({
    onChange() {},
    dispatch() {},
    document: () => null,
    onFocusRequested() {},
    onSendBlocked() {},
  } as unknown as ConstructorParameters<typeof ComposerModel>[0]);
  const type = (next: string): void => model.edited(next, { start: next.length, end: next.length });
  type(text);
  const sent: string[] = [];
  let waits = false;
  const input = {
    holdText: () => {
      if (waits) return false;
      waits = true;
      model.holdText();
      return true;
    },
    letGo: () => {
      waits = false;
    },
    submitHeld: async (build: (held: string) => string) => {
      const held = model.heldText() ?? '';
      sent.push(build(held));
      model.replace(model.typedSince(held), null, false);
      waits = false;
    },
  };
  return { input, sent, type, text: () => model.state.text };
}

/** Send again while the computer made the chat a coordinator sent the words twice, and what was typed was lost. */
test('Send twice sends once, and what is typed meanwhile stays', async () => {
  openedAsCoordinator('pc:G5');
  const box = chatBox('Ship the menu');
  let answer: (refused: string | null) => void = () => undefined;
  let asked = 0;
  const promote = () => {
    asked += 1;
    return new Promise<string | null>((resolve) => {
      answer = resolve;
    });
  };
  const send = () => sendAsCoordinator(box.input, 'pc:G5', promote, () => undefined);
  expect(send()).toBe(true);
  expect(send()).toBe(false);
  box.type('Ship the menu and then the prices');
  answer(null);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(asked).toBe(1);
  expect(box.sent).toEqual([coordinatorFirstMessage('Ship the menu')]);
  expect(box.text()).toBe('and then the prices');
  expect(isCoordinatorDraft('pc:G5')).toBe(false);
});

test('a refused coordinator keeps its text, with Coordinator on, and can be sent again', async () => {
  openedAsCoordinator('pc:G6');
  const box = chatBox('Ship the menu');
  const problems: string[] = [];
  const send = (refused: string | null) =>
    sendAsCoordinator(box.input, 'pc:G6', async () => refused, (problem) => problems.push(problem));
  expect(send('No such project.')).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(problems).toEqual(['No such project.']);
  expect(box.sent).toEqual([]);
  expect(box.text()).toBe('Ship the menu');
  expect(isCoordinatorDraft('pc:G6')).toBe(true);
  expect(send(null)).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(box.sent).toEqual([coordinatorFirstMessage('Ship the menu')]);
});

/** The computer's answer got lost, and every later Send was refused: the message could never go. */
test('a chat that is a coordinator already counts as made one', () => {
  expect(promotionRefusal(undefined)).toBe(null);
  expect(promotionRefusal('That session is already a coordinator.')).toBe(null);
  expect(promotionRefusal('That session does not exist.')).toBe('That session does not exist.');
});
