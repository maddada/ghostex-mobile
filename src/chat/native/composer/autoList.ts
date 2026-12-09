/**
 * Auto List on the phone: the return key on a `1. `, `- ` or `* ` line continues the list, and on an empty item it
 * ends the list, while Settings › Chat › Auto List (`chatAutoList`) is on. The rule is the core's
 * (`autoListNewline`, gx-chat-core `composer/auto_list.rs`, where the user's words are); the phone only notices that
 * the field took a new line and asks it.
 *
 * CDXC:SessionChat 2026-12-09 SEE-ALSO: packages/gx-chat-core/src/composer/auto_list.rs (the user's decision),
 * apps/desktop/src/app/native_chat/keyboard.rs (the desktop's Shift+Enter).
 */

import type { RustChat } from '../../rust/useRustChat';

/** The core's answer: the whole new draft and its caret, in UTF-16 units. */
type ListEdit = { text: string; start: number; end: number; insert: string; caret: number };

/** Where one edit put a lone new line into `before` to make `after`, or null for any other edit. */
export function insertedNewlineAt(before: string, after: string): number | null {
  if (after.length !== before.length + 1) return null;
  let at = 0;
  while (at < before.length && before.charCodeAt(at) === after.charCodeAt(at)) at += 1;
  if (after[at] !== '\n') return null;
  return after.slice(at + 1) === before.slice(at) ? at : null;
}

function listEdit(answer: unknown): ListEdit | null {
  if (typeof answer !== 'object' || answer === null) return null;
  const edit = answer as Partial<ListEdit>;
  return typeof edit.text === 'string' && typeof edit.caret === 'number' ? (edit as ListEdit) : null;
}

/**
 * The field just took a new line at `at` of `before` (the draft is `after` now): asks the core what Auto List makes
 * of it and puts that in the chat box, unless the draft moved on meanwhile. A line that is not a list item stays a
 * plain new line.
 */
export function continueList(chat: RustChat, before: string, after: string, at: number, current: () => string): void {
  const input = chat.composer;
  if (input === null) return;
  void chat
    .queryAsync('autoListNewline', [before, at])
    .catch(() => null)
    .then((answer) => {
      const edit = listEdit(answer);
      if (edit === null || current() !== after) return;
      input.replace(edit.text, edit.caret);
    });
}
