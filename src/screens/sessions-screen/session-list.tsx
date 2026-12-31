/**
 * The Sessions screen's list: the Unified list when the computer's sidebar setting asks for it, else the classic
 * project list. A switch between them mounts the other list, as it always has (each has its own key). Half folded
 * like a laptop (`components/common/foldGap.tsx`) both end above the fold: the Unified list because each of its cards
 * keeps its own swipe-open state, which a copy below the band would keep separately, the classic list because the
 * frame continues only React Native's own `FlatList` below the band and this is Gesture Handler's.
 *
 * Closing something near the end of either list leaves its rows where they are (`useSteadyEnd`).
 */

import { useLayoutEffect, useMemo, useRef, useState, type ComponentRef, type ReactElement } from 'react';
import type {
  FlatListProps,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
} from 'react-native';
import { FlatList as GestureFlatList } from 'react-native-gesture-handler';

import { useHorizontalSwipeGesture } from '../../components/common/HorizontalSwipe';
import { FoldListFrame } from '../../components/common/foldGap';
import { useLaptopFold } from '../../components/common/verticalBar/laptopFold';
import { netEvent } from '../../netlog/netlog';
import { roomAfter } from './steadyEnd';

/** Whether this start's first list is in the timings (`list.built`). */
let firstListTimed = false;

export type SessionListProps<ItemT> = Omit<FlatListProps<ItemT>, 'renderScrollComponent' | 'ref'>;

/** A row counts as in view from half its height on. */
const IN_VIEW: SessionListProps<unknown>['viewabilityConfig'] = { itemVisiblePercentThreshold: 50, minimumViewTime: 50 };

/**
 * Keeps the rows on screen still when something in view is closed: a list scrolled to its end would otherwise slide
 * down to fill the screen, and the project just closed with it. The content stays as high as what the screen shows
 * reaches, so the room is left empty below the last row, and scrolling up takes that room away again. Every other
 * change (`roomAfter`) takes it away at once, or a search in a list scrolled far down would show an empty screen.
 */
function useSteadyEnd<T>({ data, keyExtractor }: SessionListProps<T>, shows: string) {
  const at = useRef({ offset: 0, height: 0, content: 0 });
  const inView = useRef<ReadonlySet<string>>(new Set());
  const end = useRef(0);
  const [, redraw] = useState(0);
  const last = useRef<{ data: unknown; shows: string; keys: string[] }>({ data: null, shows, keys: [] });
  // Worked out with the rows it belongs to, so both reach the screen together.
  if (last.current.data !== data || last.current.shows !== shows) {
    const keys = Array.from(data ?? [], (row, index) => keyExtractor?.(row, index) ?? String(index));
    if (last.current.shows !== shows) {
      // Another list starts at its top.
      at.current.offset = 0;
      end.current = 0;
    } else {
      const room = roomAfter(last.current.keys, keys, inView.current);
      const { offset, height, content } = at.current;
      if (room === 'release') end.current = 0;
      if (room === 'hold') end.current = Math.max(0, Math.min(offset, content - height)) + height;
    }
    last.current = { data, shows, keys };
  }
  const events = useMemo(() => {
    const moved = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>): void => {
      at.current.offset = nativeEvent.contentOffset.y;
    };
    /** Takes away what no longer shows, only while the empty room is what makes the list this high. */
    const settle = (): void => {
      const { offset, height, content } = at.current;
      if (content > end.current + 1 || offset + height > end.current - 1) return;
      end.current = Math.max(0, offset) + height;
      redraw((count) => count + 1);
    };
    const settled = (event: NativeSyntheticEvent<NativeScrollEvent>): void => {
      moved(event);
      settle();
    };
    return {
      onScroll: moved,
      onScrollEndDrag: settled,
      onMomentumScrollEnd: settled,
      onLayout: (event: LayoutChangeEvent): void => {
        at.current.height = event.nativeEvent.layout.height;
        settle();
      },
      onContentSizeChange: (_: number, height: number): void => {
        at.current.content = height;
      },
      onViewableItemsChanged: ({ viewableItems }: { viewableItems: { key: string }[] }): void => {
        inView.current = new Set(viewableItems.map((row) => row.key));
      },
    };
  }, []);
  return { ...events, viewabilityConfig: IN_VIEW, room: { minHeight: end.current } };
}

export function SessionList<U, C>({
  unified,
  classic,
  classicShows,
}: {
  /** The Unified list's props while it is on, else null. */
  unified: SessionListProps<U> | null;
  classic: SessionListProps<C>;
  /** What the classic list is of (the open Space); another one starts at its top. */
  classicShows: string;
}): ReactElement {
  const swipePan = useHorizontalSwipeGesture();
  const rows = (unified ?? classic).data?.length ?? 0;
  useLayoutEffect(() => {
    if (firstListTimed || rows === 0) return;
    firstListTimed = true;
    netEvent(null, 'list.built', { rows });
  }, [rows]);
  const classicList = useRef<ComponentRef<typeof GestureFlatList<C>>>(null);
  const shown = useRef(classicShows);
  useLayoutEffect(() => {
    if (shown.current === classicShows) return;
    shown.current = classicShows;
    classicList.current?.scrollToOffset({ offset: 0, animated: false });
  }, [classicShows]);
  const { room, ...steady } = useSteadyEnd<U | C>(
    (unified ?? classic) as SessionListProps<U | C>,
    unified === null ? classicShows : 'unified',
  );
  return (
    <FoldListFrame fold={useLaptopFold()} endAboveFold={unified !== null}>
      {unified !== null ? (
        <GestureFlatList
          key="unified"
          {...unified}
          {...steady}
          contentContainerStyle={[unified.contentContainerStyle, room]}
          requireToFail={swipePan ?? undefined}
        />
      ) : (
        <GestureFlatList
          key="classic"
          ref={classicList}
          {...classic}
          {...steady}
          contentContainerStyle={[classic.contentContainerStyle, room]}
          requireToFail={swipePan ?? undefined}
        />
      )}
    </FoldListFrame>
  );
}
