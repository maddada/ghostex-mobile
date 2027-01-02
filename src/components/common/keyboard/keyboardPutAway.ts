/**
 * Whether the keyboard was put away from the field that still has the caret.
 *
 * CDXC:SessionChat 2027-01-01 WHY: Android's Back closes the keyboard and leaves the caret in the field. A swipe to the
 * next chat then took that caret for a keyboard that is up, moved it to that chat's box, and the keyboard the user had
 * put away came back. With a hardware keyboard none is ever up, and the caret goes along as before.
 */

import { Keyboard, TextInput } from 'react-native';

let left: ReturnType<typeof TextInput.State.currentlyFocusedInput> | null = null;

// From the app's start, as a keyboard may go before anybody asks.
Keyboard.addListener('keyboardDidHide', () => {
  left = TextInput.State.currentlyFocusedInput();
});
Keyboard.addListener('keyboardDidShow', () => {
  left = null;
});

export function keyboardPutAway(): boolean {
  const field = TextInput.State.currentlyFocusedInput();
  return field != null && field === left;
}
