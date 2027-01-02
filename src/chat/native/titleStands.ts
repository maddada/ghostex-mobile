import { useRef } from 'react';

import { stillLoading, type RustChat } from '../rust/useRustChat';

/**
 * Whether a chat's title stands where its text will be (`ChatTitlePlace.tsx`).
 *
 * CDXC:SessionChat 2027-01-01 WHY: it stood only while the chat was beside the open one. A swipe ends before a chat the
 * phone keeps no rows of has anything to show, so the title went and the screen was empty, for 0.4 to 0.5 s in two
 * films. It stays until there is text, or whatever else stands there. One that is opened without having been beside
 * starts empty, as before.
 */
export function useTitleStands(chat: Pick<RustChat, 'painted' | 'state'>, parked: boolean): boolean {
  const stood = useRef(false);
  const { document } = chat.state ?? { document: null };
  const empty =
    chat.painted === null &&
    stillLoading(chat.state) &&
    document?.transcriptSkeleton !== true &&
    (document?.loadingNotice ?? null) === null;
  stood.current = empty && (parked || stood.current);
  return stood.current;
}
