/**
 * Share into Ghostex: what another app shared with Ghostex (the iPhone's share extension, Android's share sheet), from
 * its arrival to the chat box of the chat the person picks.
 *
 * - `arrived` holds what came in until the chat picker (`ShareToChatScreen`) is done with it.
 * - `forChat` holds it for the picked chat, by its session key, until that chat's composer is ready and takes it
 *   (`useSharedItemsDelivery` in the chat screen): text goes in at the end of the draft, files and pictures as
 *   attachments, nothing is sent.
 *
 * CDXC:SessionChat 2026-12-03 DECISION:
 * User picked "Chat picker" for "Share into Ghostex from other apps" (Q5925): Ghostex opens on a short list of the
 * chats, newest first, with search; a tap opens that chat with the shared items in its chat box, ready to send. It
 * never drops them into a chat on its own, so a share cannot land in the wrong session.
 */

import { create } from 'zustand';

/** One thing another app shared. */
export type SharedItem =
  | { kind: 'text'; text: string }
  /** A file copied into the app's cache (`uri`, `file://`), with the name and media type the sharing app gave. */
  | { kind: 'file'; uri: string; name: string; mimeType: string };

type ShareInboxState = {
  /** What came in and waits for the chat picker, or null. */
  arrived: SharedItem[] | null;
  /** What waits for a chat's composer, by session key. */
  forChat: Record<string, SharedItem[]>;
};

export const useShareInbox = create<ShareInboxState>()(() => ({ arrived: null, forChat: {} }));

/** A new share replaces one the picker still shows: the newest share is the one the person means. */
export function receiveShared(items: SharedItem[]): void {
  if (items.length === 0) return;
  useShareInbox.setState({ arrived: items });
}

/** The picker is done: with a chat (`sessionKey`) the items wait for its composer, without one they are dropped. */
export function settleShared(sessionKey: string | null): void {
  const { arrived, forChat } = useShareInbox.getState();
  if (arrived === null) return;
  useShareInbox.setState({
    arrived: null,
    forChat: sessionKey === null ? forChat : { ...forChat, [sessionKey]: [...(forChat[sessionKey] ?? []), ...arrived] },
  });
}

/** Takes what waits for the chat `sessionKey` (it is gone from the inbox after this). */
export function takeSharedFor(sessionKey: string): SharedItem[] {
  const { forChat } = useShareInbox.getState();
  const items = forChat[sessionKey];
  if (items === undefined) return [];
  const rest = { ...forChat };
  delete rest[sessionKey];
  useShareInbox.setState({ forChat: rest });
  return items;
}

/** A short line naming what was shared, for the picker's header: "notes.txt", "3 items", "Text". */
export function sharedSummary(items: readonly SharedItem[]): string {
  if (items.length === 1) {
    const [item] = items;
    if (item === undefined) return '';
    return item.kind === 'file' ? item.name : 'Text';
  }
  return `${items.length} items`;
}

/** The draft with shared `text` added at its end, on a line of its own when the draft already has words. */
export function draftWithShared(draft: string, text: string): string {
  if (draft.trim().length === 0) return text;
  return `${draft.replace(/\s+$/u, '')}\n\n${text}`;
}
