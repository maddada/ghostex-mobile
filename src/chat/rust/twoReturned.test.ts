/** Run with `bun test src/chat/rust/twoReturned.test.ts`. */

import { ComposerModel } from './composer';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(value: unknown): void };

type Restore = { type: string; text: string; current: string };

/** The core's half (composer/submission.rs, `restore_undelivered_text`). */
const merged = ({ text, current }: Restore) => (current === '' || current === text ? text : `${text}\n${current}`);

/** The chat box and the core: what one round dispatches goes to the core together, then its effects come back. */
function box() {
  const queue: Restore[] = [];
  const model = new ComposerModel({
    onChange() {},
    dispatch: (action: Restore) => void (action.type === 'restoreSubmission' && queue.push(action)),
    document: () => null,
    onFocusRequested() {},
    onSendBlocked() {},
  } as unknown as ConstructorParameters<typeof ComposerModel>[0]);
  const drive = () => {
    for (const text of queue.splice(0).map(merged)) model.replace(text, null, false);
  };
  return { model, drive };
}

test('messages that come back in one round are all in the chat box, in order', () => {
  const { model, drive } = box();
  model.replace('typed since', null, false);
  model.failed('first');
  model.failed('second');
  model.failed('third');
  drive();
  expect(model.state.text).toBe('first\nsecond\nthird\ntyped since');
});

test('messages that come back one after the other keep their order', () => {
  const { model, drive } = box();
  model.failed('first');
  drive();
  model.failed('second');
  drive();
  expect(model.state.text).toBe('first\nsecond');
});

test('a message that comes back again after it was sent again stands there once', () => {
  const { model, drive } = box();
  model.failed('first');
  drive();
  model.failed('first');
  drive();
  expect(model.state.text).toBe('first');
  model.replace('', null, false);
  model.failed('first');
  drive();
  expect(model.state.text).toBe('first');
});
