/**
 * The Inbox's list over the chat box (`WorkCards.tsx`) and its sticky section headers.
 *
 * The Inbox is see-through (`glassFills.ts`), so a header that stands still while its rows go under it can't have a
 * plain fill of its own: it draws again what the Inbox shows at its place, the chat's artwork and the Inbox's fill over
 * it, and the rows go behind that. The artwork is moved against the header's own movement, on the native side, so it
 * stays where the chat's is. Without an artwork the header has the Inbox's solid fill.
 *
 * CDXC:Coordinators 2026-12-09 SEE-ALSO: the user's decision ("please make this sticky to the top of inbox when i scroll
 * in it") lives in the main repo's apps/desktop/src/app/native_chat/sticky_section.rs, which draws the desktop's.
 */

import {
  Children,
  createContext,
  forwardRef,
  isValidElement,
  useContext,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import {
  Animated,
  PixelRatio,
  ScrollView,
  StyleSheet,
  View,
  type ScrollViewInstance,
  type ViewInstance,
} from 'react-native';
import { useAnimatedRef } from 'react-native-reanimated';

import { ScreenArtBackdrop, useHasScreenArtBackdrop } from '../../../theme/ScreenArtBackdrop';
import { FoldListContext, type FoldList } from '../../../components/common/fold/FoldBox';
import { useChatGlassFills } from '../transcript/glassFills';
import { FOLD_MS } from '../transcript/foldMotion';
import { PROSE_LINE, useTranscriptTheme } from '../transcript/theme';
import { restAtEnd, roomAtEnd } from './dockEnd';

/** Where the list stands in the chat, and the chat's size: what its artwork fills. */
export type DockArtPlace = { x: number; y: number; width: number; height: number };

type Stick = {
  place: DockArtPlace | null;
  scrollY: Animated.Value;
  top: number | undefined;
  next: number | undefined;
  onHeight: (height: number) => void;
  /** It stands over no row while the rows move, so it needs no artwork of its own, which would move with it. */
  bare: boolean;
};
const StickContext = createContext<Stick | null>(null);
/** How far a header reaches into the list's padding on both sides. */
const REACH = 4;

export function DockStick({ children }: { children: ReactNode }) {
  const P = useTranscriptTheme();
  const fill = useChatGlassFills(P).userBubble;
  const art = useHasScreenArtBackdrop(P.light);
  const stick = useContext(StickContext);
  const [height, setHeight] = useState(0);
  return (
    <View
      style={[styles.stick, { backgroundColor: art ? undefined : fill }]}
      onLayout={(event) => {
        setHeight(event.nativeEvent.layout.height);
        stick?.onHeight(event.nativeEvent.layout.height);
      }}
    >
      {art && stick !== null && stick.place !== null && stick.top !== undefined && !stick.bare && height > 0 ? (
        <HeaderArt
          place={stick.place}
          scrollY={stick.scrollY}
          top={stick.top}
          next={stick.next}
          height={height}
          background={P.background}
          light={P.light}
          fill={fill}
        />
      ) : null}
      {children}
    </View>
  );
}

function HeaderArt({
  place,
  scrollY,
  top,
  next,
  height,
  background,
  light,
  fill,
}: {
  place: DockArtPlace;
  scrollY: Animated.Value;
  top: number;
  next: number | undefined;
  height: number;
  background: string;
  light: boolean;
  fill: string;
}) {
  // The header's distance from the list's top edge: it comes up with the rows, stands at the top, and the next one
  // pushes it out.
  const against = useMemo(() => {
    const pushed = next === undefined ? null : Math.max(top, next - height);
    const from = pushed === null ? [top - 1, top, top + 1] : [top - 1, top, pushed + 0.01, pushed + 1.01];
    const at = pushed === null ? [1, 0, 0] : [1, 0, 0, -1];
    return scrollY.interpolate({ inputRange: from, outputRange: at.map((distance) => -place.y - distance) });
  }, [height, next, place.y, scrollY, top]);
  return (
    <View pointerEvents="none" style={styles.clip}>
      <Animated.View
        style={{
          position: 'absolute',
          left: -place.x,
          top: 0,
          width: place.width,
          height: place.height,
          backgroundColor: background,
          transform: [{ translateY: against }],
        }}
      >
        <ScreenArtBackdrop baseColor={background} area="chat" lightOverride={light} />
      </Animated.View>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: fill }]} />
    </View>
  );
}

/**
 * The Inbox's list, whose `DockStick` children are its sticky headers. It never ends with one half pushed out
 * (`dockEnd.ts`). With `sticks` off they move with the rows: in a list as low as one title, one would cover every row.
 */
export const StickyDockScroll = forwardRef<
  ScrollViewInstance,
  ComponentProps<typeof ScrollView> & {
    place: DockArtPlace | null;
    sticks?: boolean;
    /** Its sections and cards open and close in one movement (`FoldBox.tsx`). */
    folds?: boolean;
    /** Told as the first of them starts to move, and once all rest. */
    onMoves?: (moving: boolean) => void;
    /** Told where the list is scrolled to. */
    onScrolled?: (y: number) => void;
  }
>(function StickyDockScroll(
  { children, place, sticks = true, folds = false, onMoves, onLayout, onScrolled, ...props },
  ref,
) {
  const [scrollY] = useState(() => new Animated.Value(0));
  const [tops, setTops] = useState<Readonly<Record<string, number>>>({});
  const [heights, setHeights] = useState<Readonly<Record<string, number>>>({});
  const [viewport, setViewport] = useState(0);
  /** Where the last row ends, which the room under it doesn't move. */
  const [rowsEnd, setRowsEnd] = useState(0);
  const list = useRef<ScrollViewInstance>(null);
  useImperativeHandle(ref, () => list.current!, []);
  /** Where the list stands, and whether a finger holds it. */
  const offset = useRef(0);
  const held = useRef(false);
  const tellScrolled = useRef(onScrolled);
  tellScrolled.current = onScrolled;
  const onScroll = useMemo(
    () =>
      Animated.event<{ contentOffset: { y: number } }>([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
        useNativeDriver: true,
        listener: ({ nativeEvent }) => {
          offset.current = nativeEvent.contentOffset.y;
          tellScrolled.current?.(offset.current);
        },
      }),
    [scrollY],
  );
  // Rows that come in above move the titles and, where the list keeps its place, the scroll with them. React Native's
  // sticky title then stood some 37 points too low until the next scroll (iPhone, 2 of 3 times). It follows a value of
  // the scroll view's own, out of reach from here: its new sum is made, but on iOS it waits until any animated value is
  // set. Setting `scrollY`, which only moves the titles' artwork, is that push: now, and after the title's own 64 ms.
  useEffect(() => {
    const tell = () => scrollY.setValue(offset.current);
    tell();
    const timer = setTimeout(tell, 150);
    return () => clearTimeout(timer);
  }, [scrollY, tops, heights]);
  const moved = useAnimatedRef<never>();
  const setList = useMemo(
    () => (view: ScrollViewInstance | null) => {
      list.current = view;
      (moved as unknown as (view: ScrollViewInstance | null) => void)(view);
    },
    [moved],
  );
  /** The title that stood still at the top as the rows started to move; null while they rest. */
  const [moving, setMoving] = useState<{ stuck: string | null } | null>(null);
  const moves = useRef(0);
  const tellMoves = useRef(onMoves);
  tellMoves.current = onMoves;
  /** What was told of the sizes while the rows moved: it counts once they rest. */
  const waiting = useRef<{ viewport?: number; rowsEnd?: number }>({});
  const stuckNow = useRef<() => string | null>(() => null);
  const around = useMemo<FoldList>(
    () => ({
      scroll: moved,
      view: (box) => {
        const [frame, content] = [list.current?.getNativeScrollRef(), list.current?.getInnerViewRef()];
        if (!frame || !content) return null;
        const [shown, all, part] = [frame, content, box].map((view) => view.getBoundingClientRect());
        if (shown === undefined || all === undefined || part === undefined || shown.height === 0) return null;
        // Both stand in the same content, so how far it is scrolled is not in this.
        const y = part.top - all.top;
        const title = PROSE_LINE * PixelRatio.getFontScale() + 12;
        const edge = offset.current + (stuckNow.current() === null ? 0 : title);
        return {
          hidden: Math.max(0, edge - y),
          seen: Math.max(0, offset.current + shown.height - y),
          spare: shown.height - title - (all.height - y - part.height),
          top: Math.max(0, y - title),
        };
      },
      moving: (moving) => {
        moves.current = Math.max(0, moves.current + (moving ? 1 : -1));
        if (moving && moves.current === 1) {
          setMoving({ stuck: stuckNow.current() });
          tellMoves.current?.(true);
        }
        if (moves.current > 0) return;
        setMoving(null);
        const { viewport: high, rowsEnd: end } = waiting.current;
        waiting.current = {};
        if (high !== undefined) setViewport(high);
        if (end !== undefined) setRowsEnd(end);
        tellMoves.current?.(false);
      },
    }),
    [moved],
  );
  const items = Children.toArray(children);
  const keyOf = (item: ReactNode): string | null =>
    isValidElement(item) && item.type === DockStick ? String(item.key) : null;
  const headers = items.map(keyOf).filter((key): key is string => key !== null);
  stuckNow.current = () =>
    (sticks && offset.current > 0 ? headers.findLast((key) => (tops[key] ?? Infinity) <= offset.current) : undefined) ??
    null;
  const sticky: number[] = [];
  const drawn = items.flatMap((item): ReactNode[] => {
    const key = keyOf(item);
    if (key === null) return [item];
    const next = headers[headers.indexOf(key) + 1];
    const own = tops[key];
    // Pushed out by its own rows, it never stands still.
    const leaves = own === undefined ? undefined : own + (heights[key] ?? 0);
    return [
      // The scroll view keeps a sticky child's place to itself; this empty line over it tells it.
      <View
        key={`top:${key}`}
        onLayout={(event) => {
          const { y } = event.nativeEvent.layout;
          setTops((now) => (now[key] === y ? now : { ...now, [key]: y }));
        }}
      />,
      <StickContext.Provider
        key={key}
        value={{
          place,
          scrollY,
          bare: moving !== null && moving.stuck !== key,
          top: tops[key],
          next: !sticks ? leaves : next === undefined ? undefined : tops[next],
          onHeight: (height) => setHeights((now) => (now[key] === height ? now : { ...now, [key]: height })),
        }}
      >
        {item}
      </StickContext.Provider>,
    ];
  });
  drawn.forEach((item, index) => {
    if (isValidElement(item) && item.type === StickContext.Provider) sticky.push(index);
  });
  const padding = StyleSheet.flatten(props.contentContainerStyle) ?? {};
  const paddingBottom = Number(padding.paddingBottom ?? padding.paddingVertical ?? padding.padding ?? 0);
  const titles = headers.flatMap((key) => {
    const [top, height] = [tops[key], heights[key]];
    return top === undefined || height === undefined ? [] : [{ top, height }];
  });
  const content = rowsEnd + paddingBottom;
  const room = sticks ? roomAtEnd(viewport, content, titles) : 0;
  // A list that a fold left at its last row goes on into the room under it, once the fold has eased.
  const settle = useRef<() => void>(() => undefined);
  settle.current = () => {
    const to = held.current || moves.current > 0 ? null : restAtEnd(viewport, content, titles, offset.current);
    if (to !== null) list.current?.scrollTo({ y: to, animated: true });
  };
  useEffect(() => {
    if (room === 0) return;
    const timer = setTimeout(() => settle.current(), FOLD_MS + 50);
    return () => clearTimeout(timer);
  }, [content, room, viewport]);
  return (
    <Animated.ScrollView
      // Bouncing past the end would push the top title out again.
      bounces={false}
      {...props}
      ref={setList}
      onScrollBeginDrag={() => {
        held.current = true;
      }}
      onScrollEndDrag={() => {
        held.current = false;
      }}
      onLayout={(event) => {
        if (moves.current > 0) waiting.current.viewport = event.nativeEvent.layout.height;
        else setViewport(event.nativeEvent.layout.height);
        onLayout?.(event);
      }}
      onScroll={onScroll}
      scrollEventThrottle={16}
      stickyHeaderIndices={sticks ? sticky : undefined}
    >
      <FoldListContext.Provider value={folds ? around : null}>{drawn}</FoldListContext.Provider>
      <View
        key="end"
        style={{ height: room }}
        onLayout={(event) => {
          if (moves.current > 0) waiting.current.rowsEnd = event.nativeEvent.layout.y;
          else setRowsEnd(event.nativeEvent.layout.y);
        }}
      />
    </Animated.ScrollView>
  );
});

/**
 * Scrolls `list` just far enough to show all of a row that opened in place, never past its title. Once the fold has
 * eased, unless it `rests` already: before that the list is as short as it was and would stop too early.
 */
export function revealInDock(list: ScrollViewInstance | null, row: ViewInstance | null, rests = false): void {
  setTimeout(
    () => {
      const [content, frame] = [list?.getInnerViewRef(), list?.getNativeScrollRef()];
      if (!content || !frame || row === null) return;
      frame.measureInWindow((_x, listTop, _width, listHeight) => {
        row.measureInWindow((_rowX, top, _rowWidth, height) => {
          // The section's header stands over the list's first line.
          const aboveRow = top - listTop - (PROSE_LINE * PixelRatio.getFontScale() + 12);
          const hidden = top + height - (listTop + listHeight);
          const shift = aboveRow < 0 ? aboveRow : Math.min(aboveRow, Math.max(0, hidden));
          if (Math.abs(shift) < 1) return;
          row.measureLayout(content, (_contentX, y) => {
            list?.scrollTo({ y: Math.max(0, y - (top - listTop) + shift), animated: true });
          });
        });
      });
    },
    rests ? 0 : FOLD_MS + 50,
  );
}

const styles = StyleSheet.create({
  stick: { marginHorizontal: -REACH, paddingHorizontal: REACH },
  clip: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
});
