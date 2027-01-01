import { afterAll, expect, mock, test } from 'bun:test';

import { reactNative } from '../../../../test/setup';

const heard = {};
let field = null;
mock.module('react-native', () => ({
  Keyboard: { addListener: (name, listener) => void (heard[name] = listener) },
  TextInput: { State: { currentlyFocusedInput: () => field } },
}));
const { keyboardPutAway } = await import('./keyboardPutAway');
afterAll(() => mock.module('react-native', () => reactNative));

test('a keyboard is put away while its field keeps the caret, until it is up again or another field has the caret', () => {
  const box = {};
  expect(keyboardPutAway()).toBe(false);
  // A hardware keyboard: nothing ever came up.
  field = box;
  expect(keyboardPutAway()).toBe(false);
  heard.keyboardDidShow();
  expect(keyboardPutAway()).toBe(false);
  heard.keyboardDidHide();
  expect(keyboardPutAway()).toBe(true);
  field = {};
  expect(keyboardPutAway()).toBe(false);
  field = box;
  heard.keyboardDidShow();
  expect(keyboardPutAway()).toBe(false);
  // The field let go of it itself.
  field = null;
  heard.keyboardDidHide();
  field = box;
  expect(keyboardPutAway()).toBe(false);
});
