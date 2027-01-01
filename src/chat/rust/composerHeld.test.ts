/** Run with `bun test src/chat/rust/composerHeld.test.ts`. */

import { ComposerModel } from './composer';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(value: unknown): void };

/** A half-typed edit went out with a message whose chat was still on its way to its project. */
test('a message on its way is what was there at Send, with its pictures', () => {
  const model = new ComposerModel({
    onChange() {},
    dispatch() {},
    document: () => null,
    onFocusRequested() {},
    onSendBlocked() {},
  } as unknown as ConstructorParameters<typeof ComposerModel>[0]);
  model.edited('Bake it ', { start: 8, end: 8 });
  const [picture = 0] = model.placeUploads(['cake.png']);
  model.holdText();
  model.edited(`${model.state.text}and ice it`);
  model.landUpload(picture, ['/tmp/cake.png']);
  const held = model.heldText() ?? '';
  expect(held.trim()).toBe('Bake it [Image #1](/tmp/cake.png)');
  expect(model.typedSince(held)).toBe('and ice it');
  // Changed inside: the message goes as it was, and nothing of the edit is thrown away.
  model.edited('Bake two');
  expect(model.heldText()).toBe(held);
  expect(model.typedSince(held)).toBe('Bake two');
});

/** The pick was given to one try of Send, so a first message stopped by a warning started in the project's folder. */
test('where a moved chat starts stays with its message until a Send leaves', () => {
  const sent: { worktree?: { mode?: string } }[] = [];
  const model = new ComposerModel({
    onChange() {},
    dispatch: (action: { type: string; worktree?: { mode?: string } }) => {
      if (action.type === 'send') sent.push(action);
    },
    document: () => null,
    onFocusRequested() {},
    onSendBlocked() {},
  } as unknown as ConstructorParameters<typeof ComposerModel>[0]);
  model.init({}, 'S1:P1:G1');
  model.startIn({ mode: 'newWorktree' });
  model.replace(`use ${'sk-ant-' + 'a1B2'.repeat(12)}`, null, false);
  expect(model.submit('send')).toBe(false);
  expect(sent.length).toBe(0);
  const now = Date.now;
  Date.now = () => now() + 5_000;
  expect(model.submit('send')).toBe(true);
  Date.now = now;
  expect(sent[0]?.worktree?.mode).toBe('newWorktree');
  model.replace('next', null, false);
  expect(model.submit('send')).toBe(true);
  expect(sent[1]?.worktree).toBe(undefined);
});

/** A day is over the moment another message is sent: that one stood in the chat box too, beside having been sent. */
test('a message sent while others come back to the chat box does not come back with them', () => {
  const asked: { type: string; text?: string; current?: string }[] = [];
  const model = new ComposerModel({
    onChange() {},
    dispatch: (action: { type: string; text?: string; current?: string }) => {
      if (action.type === 'restoreSubmission') asked.push(action);
    },
    document: () => null,
    onFocusRequested() {},
    onSendBlocked() {},
  } as unknown as ConstructorParameters<typeof ComposerModel>[0]);
  const arrives = () => {
    const action = asked.shift();
    model.replace([action?.text, action?.current].filter((text) => text).join('\n'), null, false);
  };
  model.init({}, 'S1:P1:G1');
  model.replace('three', null, false);
  model.failed('one');
  model.failed('two');
  expect(model.submit('send')).toBe(true);
  model.failed('two and a half');
  arrives();
  expect(model.state.text).toBe('one');
  arrives();
  expect(model.state.text).toBe('one\ntwo');
  arrives();
  expect(model.state.text).toBe('one\ntwo\ntwo and a half');
  // An older message with the same words as the one just sent comes back too, and stays.
  model.replace('yes', null, false);
  model.failed('one');
  expect(model.submit('send')).toBe(true);
  model.failed('yes');
  arrives();
  arrives();
  expect(model.state.text).toBe('one\nyes');
  // What is typed while nothing is on its way stays.
  model.failed('four');
  arrives();
  expect(model.state.text).toBe('one\nyes\nfour');
});
