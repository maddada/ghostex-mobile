/**
 * A sideways swipe on the chat's transcript goes to the previous or next tab, in the tab strip's order.
 *
 * CDXC:SessionChat 2026-11-28 DECISION:
 * Supersedes the 2026-11-12 WHY and 2026-11-14 30-degree PanResponder rule: user reported swiping sideways
 * between tabs felt rough and often scrolled vertically instead. Now driven on the UI thread via
 * `HorizontalSwipeView` (react-native-gesture-handler + Reanimated worklets): any drag more sideways than
 * vertical (within 45 degrees of horizontal) claims the gesture before the vertical `FlatList` starts
 * scrolling, follows the finger 1:1 at 60fps, switches on a fast flick or past halfway, and snaps back
 * otherwise. Still never starts from a screen edge (`EDGE_MARGIN`), yields to inner horizontal scrolls
 * (`NestedHorizontalScroll`: code blocks, tables, image strips, file diffs), and backs off during text
 * selection / message-menu holds (`SWIPE_HOLD_MS`).
 */

import { useCallback, useRef, type ReactNode } from 'react';

import { HorizontalSwipeView, SWIPE_EDGE_MARGIN, type EntranceToken } from '../../components/common/HorizontalSwipe';
import { ChatSwipeArea, SWIPE_HOLD_MS, useChatSheet } from './chatPager';

/** The page a swipe just left: the next chat shown within this window slides in from the other side. */
const entranceBus: { current: EntranceToken | null } = { current: null };

export type TabSwipe = {
  /** Whether there is a tab that way (-1 previous, 1 next), asked when the drag starts. */
  canSwipe: (delta: -1 | 1) => boolean;
  /** Goes to that tab (after the page starts sliding out). */
  onSwipe: (delta: -1 | 1) => void;
};

type TabSwipeViewProps = {
  swipe: TabSwipe | null;
  /** Whether this page is the one on screen. */
  shown?: boolean;
  /**
   * The tab this page shows, where one page stays mounted across tabs (the terminal's state screen,
   * `TerminalStateOverlay`): a new tab slides in like a newly shown chat.
   */
  entranceKey?: string;
  children: ReactNode;
};

/** Around a chat's text or the terminal's state screen. On a sheet the whole chat is swiped (`chatPager.tsx`). */
export function TabSwipeView(props: TabSwipeViewProps) {
  const sheet = useChatSheet();
  return sheet === null ? (
    <PageSwipe {...props} />
  ) : (
    <ChatSwipeArea sheet={sheet}>{props.children}</ChatSwipeArea>
  );
}

function PageSwipe({
  swipe,
  shown = true,
  entranceKey,
  children,
}: TabSwipeViewProps) {
  const swipeRef = useRef(swipe);
  swipeRef.current = swipe;

  const canPrev = swipe?.canSwipe(-1) ?? false;
  const canNext = swipe?.canSwipe(1) ?? false;

  const resolveBounds = useCallback(() => {
    const current = swipeRef.current;
    return {
      canPrev: current?.canSwipe(-1) ?? false,
      canNext: current?.canSwipe(1) ?? false,
    };
  }, []);

  const onCommit = useCallback((delta: -1 | 1) => {
    const current = swipeRef.current;
    if (current === null || !current.canSwipe(delta)) return false;
    current.onSwipe(delta);
    return true;
  }, []);

  return (
    <HorizontalSwipeView
      enabled={swipe !== null && shown}
      canPrev={canPrev}
      canNext={canNext}
      resolveBounds={resolveBounds}
      onCommit={onCommit}
      entranceBus={entranceBus}
      entranceKey={entranceKey}
      shown={shown}
      edgeMargin={SWIPE_EDGE_MARGIN}
      holdMs={SWIPE_HOLD_MS}
    >
      {children}
    </HorizontalSwipeView>
  );
}
