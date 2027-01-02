/**
 * Whether the Inbox over the chat box (`WorkDock`) has anything new to draw.
 *
 * CDXC:SessionChat 2027-01-01 WHY: the chat screen draws anew with every frame of the chat core, several times for each
 * message sent, and the Inbox was the largest part of it: a fifth of a second on a phone, before the message showed,
 * with nothing in it changed. A part of the document that did not change stays the same object (`documentChanges.ts`), so
 * comparing them is enough. Only what is listed here is left out; anything else, and anything new, draws it.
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

/**
 * The chat as the Inbox gives it to its rows and sheets. Its state is what it is when it is asked for, not what it was
 * when the Inbox was last drawn: "insert into the chat box" takes the text typed since along.
 */
export function inboxChat(chat: RustChat, dispatch: RustChat['dispatch']): RustChat {
  return {
    ...chat,
    dispatch,
    get state() {
      return chat.latest();
    },
  };
}

/**
 * A measured height (pt), the one before for as long as it only rounds another way: the same bar measures up to a pixel
 * more or less depending on where it stands, and the Inbox moves with every message sent. Each new value drew all of it
 * once more, up to a third of a second on a phone.
 */
export const steadyHeight = (was: number, is: number): number => (Math.abs(was - is) <= 0.5 ? was : is);

type Place = { x: number; y: number; width: number; height: number };
/** Whether two measured places are the same but for rounding. */
export const samePlace = (was: Place, is: Place): boolean =>
  (['x', 'y', 'width', 'height'] as const).every((side) => Math.abs(was[side] - is[side]) <= 0.5);
