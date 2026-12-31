/**
 * The card a message's chip opened (`ReplyChip.tsx`). Kept apart from the sheet so a transcript row
 * can open it without importing the Inbox's drawing.
 */

import { create } from 'zustand';

import type { JsonRecord } from './json';

export const useReplyCardStore = create<{
  /** An answered card, shown read only (`ReplyCardSheet`). */
  card: JsonRecord | null;
  /** The Inbox row key of a card that still waits: the dock opens it as it does on a tap. */
  waiting: string | null;
}>(() => ({ card: null, waiting: null }));

/** Opens an entry of the document's `replyCards` that has no `open` of its own. */
export function openReplyCard(card: JsonRecord): void {
  const answered = card.readOnly !== undefined && card.readOnly !== null;
  useReplyCardStore.setState(
    answered ? { card, waiting: null } : { card: null, waiting: typeof card.key === 'string' ? card.key : null },
  );
}

/** Opens the card of an Inbox row that still waits. */
export function openWaitingCard(key: string): void {
  useReplyCardStore.setState({ card: null, waiting: key });
}

type Dispatch = (...args: never[]) => unknown;
const inboxItems = new WeakMap<Dispatch, (item: string) => string | null>();

/** The Inbox of the chat `dispatch` belongs to finds its rows by the item they are for; returns its undo. */
export function registerInboxItems(dispatch: Dispatch, keyOf: (item: string) => string | null): () => void {
  inboxItems.set(dispatch, keyOf);
  return () => {
    if (inboxItems.get(dispatch) === keyOf) inboxItems.delete(dispatch);
  };
}

/** The key of the Inbox row for a status, question or to-do (`S12`, `Q61`), while the Inbox has one. */
export function inboxKeyOf(dispatch: Dispatch, item: string): string | null {
  return inboxItems.get(dispatch)?.(item) ?? null;
}

export function closeReplyCard(): void {
  useReplyCardStore.setState({ card: null, waiting: null });
}
