/**
 * Whether the Inbox over the chat box (`WorkDock`) has anything new to draw.
 *
 * CDXC:SessionChat 2027-01-01 WHY: the chat screen draws anew with every frame of the chat core, several times for each
 * message sent, and the Inbox was the largest part of it: a fifth of a second on a phone, before the message showed,
 * with nothing in it changed. The core's patches keep every part of the document that did not change as the same object,
 * so comparing them is enough. Only what is listed here is left out; anything else, and anything new, draws it.
 */

import type { ChatDocument } from '../../rust/document';
import type { RustChat } from '../../rust/useRustChat';

/** Parts of the document that change as a message is written and sent, and that nothing in the Inbox reads. */
export const NOT_IN_INBOX: ReadonlySet<string> = new Set<string>([]);

/** Of the chat itself: what the Inbox shows of its state comes as `document`. */
const NOT_OF_CHAT: ReadonlySet<string> = new Set<keyof RustChat>(['state', 'painted']);

function sameBut(was: object | null, is: object | null, without: ReadonlySet<string>): boolean {
  if (Object.is(was, is)) return true;
  if (was === null || is === null) return false;
  const before = was as Record<string, unknown>;
  const now = is as Record<string, unknown>;
  return [...new Set([...Object.keys(before), ...Object.keys(now)])].every(
    (key) => without.has(key) || Object.is(before[key], now[key]),
  );
}

type Inputs = { document: ChatDocument | null; chat: RustChat };

export function sameInbox<T extends Inputs>(was: T, is: T): boolean {
  return (
    sameBut(was, is, new Set(['document', 'chat'])) &&
    sameBut(was.document, is.document, NOT_IN_INBOX) &&
    sameBut(was.chat, is.chat, NOT_OF_CHAT)
  );
}
