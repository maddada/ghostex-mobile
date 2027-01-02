/**
 * Bubbles of a coordinator's chat right after another one (gx-chat-core `transcript/quiet_bubbles.rs`, where the user's
 * words are; desktop `native_chat/thread_bubble.rs`): they sit close together, and one from the same thread as the
 * bubble above it leaves out the thread's icon and name. Opening a line between two puts them apart.
 */

import { useCallback, useContext, useSyncExternalStore } from 'react';

import type { QuietBubble } from '../../rust/document';
import { useNativeChatUi } from './context';
import { QuietLinesContext, useQuietLines } from './quietLinesSource';

/** The space between two bubbles, the time below the first included in that bubble (desktop `BUBBLE_GAP`). */
const BUBBLE_GAP = 9;

/** Whether nothing is drawn between `bubble` and the one above it: each line between them is shut. */
function useTouches(bubble: QuietBubble | null): boolean {
  const { disclosures } = useNativeChatUi();
  const source = useContext(QuietLinesContext);
  const keys = bubble?.lines;
  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = (keys ?? []).map((key) => disclosures.subscribe(key, listener));
      return () => stops.forEach((stop) => stop());
    },
    [disclosures, keys],
  );
  return useSyncExternalStore(subscribe, () => {
    if (bubble === null) return false;
    if (keys === undefined || keys.length === 0) return true;
    const rows = source?.lines?.rows;
    const open = (key: string) => {
      for (const line of rows?.values() ?? []) {
        if (line.key === key) return line.empty !== true && disclosures.isOpen(key, line.open === true);
      }
      return false;
    };
    return !keys.some(open);
  });
}

/** Whether the bubble above message `id` is from the same thread, with nothing drawn between them. */
export function useFollowsItsThread(id: string): boolean {
  const bubble = useQuietLines((lines) => lines?.bubbles.get(id) ?? null);
  return useTouches(bubble) && bubble?.same === true;
}

/** The space under row `index` when a bubble ends it and the next thing in view is one, else `null`. */
export function useBubbleGap(index: number): number | null {
  return useTouches(useQuietLines((lines) => lines?.bubblesBelow.get(index) ?? null)) ? BUBBLE_GAP : null;
}

/** How much closer than `rowGap` message `id` sits to the bubble above it in the same row. */
export function useBubbleGapInside(id: string, rowGap: number): number {
  const bubble = useQuietLines((lines) => lines?.bubbles.get(id) ?? null);
  return useTouches(bubble) && bubble?.row === bubble?.above ? BUBBLE_GAP - rowGap : 0;
}
