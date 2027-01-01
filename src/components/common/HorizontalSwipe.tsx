/**
 * Shared UI-thread horizontal swipe container and nested-scroll helpers for full-height lists/transcripts.
 *
 * The finger's part is `useSidewaysPan` (`sidewaysPan.ts`). The page tracks it 1:1 at 60fps (with rubber-band
 * resistance past either end), switches on release past halfway or on a short fast flick, and otherwise springs back.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import { StyleSheet, useWindowDimensions, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import {
  GestureDetector,
  GestureStateManager,
  ScrollView as GestureScrollView,
  type PanGesture,
} from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { SWIPE_EDGE_MARGIN, edgeGive, flicked, useSidewaysPan } from './sidewaysPan';

export { SWIPE_ACTIVATE_SLOP, SWIPE_EDGE_MARGIN, SWIPE_FLICK_MIN_DISTANCE, SWIPE_FLICK_VELOCITY } from './sidewaysPan';
/** Subtle dimming share at full-width drag so the page stays crisp while moving. */
const DRAG_DIM = 0.12;
const ENTRANCE_OPACITY = 0.25;
const PAGE_OUT_MS = 140;
const PAGE_IN_MS = 180;
const SNAP_OPACITY_MS = 120;
const PAGE_EASING = Easing.out(Easing.cubic);
const SNAP_SPRING = { damping: 24, stiffness: 280, mass: 0.8 };
const ENTRANCE_WINDOW_MS = 1200;

export type EntranceToken = { from: -1 | 1; at: number };

export const HorizontalSwipeContext = createContext<PanGesture | null>(null);

/** The enclosing horizontal swipe pan gesture, for vertical lists (`requireToFail`) and inner horizontal areas. */
export function useHorizontalSwipeGesture(): PanGesture | null {
  return useContext(HorizontalSwipeContext);
}

/** Whether a sideways row shows all it has: `content` and `room` are its widths (pt), null until they are measured. */
export function fitsSideways(content: number | null, room: number | null): boolean {
  return content !== null && room !== null && content <= room + 0.5;
}

/**
 * A horizontal `ScrollView` inside a swipable transcript (code block, table, image strip, file diff): once its native
 * scroll activates, it fails the outer tab swipe on the UI thread so wide content scrolls freely.
 *
 * CDXC:SessionChat 2027-01-01 WHY: what fits the screen doesn't scroll at all. Android's sideways scroll view takes the
 * drag also when it has nothing to scroll, so a swipe that started on a single photo, or on a short code block, did
 * nothing: neither the row nor the chat moved.
 */
export function NestedHorizontalScroll({
  onActivate,
  onLayout,
  onContentSizeChange,
  scrollEnabled = true,
  ...props
}: ComponentProps<typeof GestureScrollView>) {
  const parentPan = useHorizontalSwipeGesture();
  const parentTag = parentPan?.handlerTag ?? 0;
  const widths = useRef<{ content: number | null; room: number | null }>({ content: null, room: null });
  const [fits, setFits] = useState(false);
  const measured = (more: { content?: number; room?: number }): void => {
    Object.assign(widths.current, more);
    setFits(fitsSideways(widths.current.content, widths.current.room));
  };
  return (
    <GestureScrollView
      {...props}
      horizontal
      scrollEnabled={scrollEnabled && !fits}
      onLayout={(event) => {
        measured({ room: event.nativeEvent.layout.width });
        onLayout?.(event);
      }}
      onContentSizeChange={(width, height) => {
        measured({ content: width });
        onContentSizeChange?.(width, height);
      }}
      onActivate={(event) => {
        'worklet';
        if (parentTag > 0) GestureStateManager.fail(parentTag);
        onActivate?.(event);
      }}
    />
  );
}

/**
 * A vertical nested `ScrollView` inside a swipable transcript or list: waits for the outer horizontal swipe's
 * direction check (`requireToFail`) so a mostly sideways drag over a scrollable card still switches pages.
 */
export function NestedVerticalScroll(props: ComponentProps<typeof GestureScrollView>) {
  const swipePan = useHorizontalSwipeGesture();
  return <GestureScrollView {...props} requireToFail={swipePan ?? undefined} />;
}

export type HorizontalSwipeViewProps = {
  enabled: boolean;
  canPrev: boolean;
  canNext: boolean;
  /** Called before activation / on gesture begin so dynamic stores (e.g. tab order) can refresh `canPrev` / `canNext`. */
  resolveBounds?: () => { canPrev: boolean; canNext: boolean };
  /** Called when a drag commits (-1 previous, 1 next). Return `false` if the switch did not happen. */
  onCommit: (delta: -1 | 1) => boolean | void;
  /** Value whose change triggers the incoming slide when `entranceBus` has a recent swipe (e.g. `selectedSpaceId`). */
  entranceKey?: string | boolean;
  /** Shared entrance bus across multiple mounted pages (used by `TabSwipeView` with `WarmChats`). */
  entranceBus?: MutableRefObject<EntranceToken | null>;
  /** Whether this view is the currently visible page (parked warm chats stay slid out until shown again). */
  shown?: boolean;
  /** Edge margin (pt) where swipes never start. */
  edgeMargin?: number;
  /** Press hold duration (ms) without travel that blocks swiping for this and the next touch (0 disables). */
  holdMs?: number;
  /** Share of container width the incoming page slides from, capped at `entranceMaxShift`. */
  entranceShiftFraction?: number;
  entranceMaxShift?: number;
  style?: StyleProp<ViewStyle>;
  onLayout?: (event: LayoutChangeEvent) => void;
  children: ReactNode;
};

export function HorizontalSwipeView({
  enabled,
  canPrev,
  canNext,
  resolveBounds,
  onCommit,
  entranceKey,
  entranceBus,
  shown = true,
  edgeMargin = SWIPE_EDGE_MARGIN,
  holdMs = 0,
  entranceShiftFraction = 0.32,
  entranceMaxShift = 160,
  style,
  onLayout,
  children,
}: HorizontalSwipeViewProps) {
  const { width: windowWidth } = useWindowDimensions();
  const reduceMotion = useReducedMotion();

  const translateX = useSharedValue(0);
  const opacity = useSharedValue(1);
  const containerWidth = useSharedValue(0);
  const windowWidthSV = useSharedValue(windowWidth);
  const canPrevSV = useSharedValue(canPrev);
  const canNextSV = useSharedValue(canNext);
  const reduceMotionSV = useSharedValue(reduceMotion);
  // Shared values are written after render, never during it (Reanimated warns about that and a render can be thrown away).
  useLayoutEffect(() => {
    windowWidthSV.value = windowWidth;
    canPrevSV.value = canPrev;
    canNextSV.value = canNext;
    reduceMotionSV.value = reduceMotion;
  }, [windowWidth, canPrev, canNext, reduceMotion, windowWidthSV, canPrevSV, canNextSV, reduceMotionSV]);

  const dragStartOffset = useSharedValue(0);

  const localEntranceBus = useRef<EntranceToken | null>(null);
  const busRef = entranceBus ?? localEntranceBus;
  const pagedOutRef = useRef(false);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const containerWidthRef = useRef(0);
  const windowWidthRef = useRef(windowWidth);
  windowWidthRef.current = windowWidth;
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const latestRef = useRef({ resolveBounds, onCommit });
  latestRef.current = { resolveBounds, onCommit };

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) clearTimeout(resetTimerRef.current);
    };
  }, []);

  const refreshBounds = useCallback(() => {
    const resolved = latestRef.current.resolveBounds?.();
    if (resolved !== undefined) {
      canPrevSV.value = resolved.canPrev;
      canNextSV.value = resolved.canNext;
    }
  }, [canNextSV, canPrevSV]);

  const commit = useCallback(
    (delta: -1 | 1) => {
      if (resetTimerRef.current !== null) {
        clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
      busRef.current = { from: delta, at: Date.now() };
      pagedOutRef.current = true;
      const result = latestRef.current.onCommit(delta);
      if (result === false) {
        busRef.current = null;
        pagedOutRef.current = false;
        cancelAnimation(translateX);
        cancelAnimation(opacity);
        translateX.value = 0;
        opacity.value = 1;
        return;
      }
      // If the page stayed shown without switching (e.g. external guard rejected the switch), restore it cleanly.
      resetTimerRef.current = setTimeout(() => {
        resetTimerRef.current = null;
        if (!pagedOutRef.current || !shownRef.current) return;
        pagedOutRef.current = false;
        if (busRef.current !== null && Date.now() - busRef.current.at <= ENTRANCE_WINDOW_MS) {
          busRef.current = null;
        }
        cancelAnimation(translateX);
        cancelAnimation(opacity);
        translateX.value = 0;
        opacity.value = 1;
      }, PAGE_OUT_MS + 60);
    },
    [busRef, opacity, translateX],
  );

  useLayoutEffect(() => {
    if (!shown) return;
    if (resetTimerRef.current !== null) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    if (pagedOutRef.current) {
      pagedOutRef.current = false;
      cancelAnimation(translateX);
      cancelAnimation(opacity);
      translateX.value = 0;
      opacity.value = 1;
    }
    const coming = busRef.current;
    busRef.current = null;
    if (coming === null || Date.now() - coming.at > ENTRANCE_WINDOW_MS) return;
    if (reduceMotion) {
      cancelAnimation(translateX);
      cancelAnimation(opacity);
      translateX.value = 0;
      opacity.value = 1;
      return;
    }
    const width = containerWidthRef.current > 0 ? containerWidthRef.current : windowWidthRef.current;
    const shift = Math.min(width * entranceShiftFraction, entranceMaxShift);
    cancelAnimation(translateX);
    cancelAnimation(opacity);
    translateX.value = coming.from * shift;
    opacity.value = ENTRANCE_OPACITY;
    translateX.value = withTiming(0, { duration: PAGE_IN_MS, easing: PAGE_EASING });
    opacity.value = withTiming(1, { duration: PAGE_IN_MS });
  }, [shown, entranceKey, busRef, entranceMaxShift, entranceShiftFraction, reduceMotion, opacity, translateX]);

  const swipeEnabled = enabled && (canPrev || canNext);
  const pan = useSidewaysPan({
    enabled: swipeEnabled,
    edgeMargin,
    holdMs,
    windowWidth: windowWidthSV,
    onBegin: () => {
      'worklet';
      if (resolveBounds !== undefined) runOnJS(refreshBounds)();
    },
    onStart: () => {
      'worklet';
      cancelAnimation(translateX);
      cancelAnimation(opacity);
      dragStartOffset.value = translateX.value;
    },
    onDrag: (drag) => {
      'worklet';
      const offset = dragStartOffset.value + drag;
      const width = containerWidth.value > 0 ? containerWidth.value : windowWidthSV.value;
      const delta: -1 | 1 = offset < 0 ? 1 : -1;
      const canStep = delta === 1 ? canNextSV.value : canPrevSV.value;
      if (canStep) {
        translateX.value = offset;
        opacity.value = 1 - DRAG_DIM * Math.min(1, Math.abs(offset) / Math.max(1, width));
      } else {
        translateX.value = edgeGive(offset);
        opacity.value = 1;
      }
    },
    onRelease: (release) => {
      'worklet';
      const { drag, canceled } = release;
      const offset = dragStartOffset.value + drag;
      const width = containerWidth.value > 0 ? containerWidth.value : windowWidthSV.value;
      const delta: -1 | 1 = drag !== 0 ? (drag < 0 ? 1 : -1) : offset < 0 ? 1 : -1;
      const canStep = delta === 1 ? canNextSV.value : canPrevSV.value;
      const halfway = Math.abs(offset) >= width * 0.5;
      if (!canceled && canStep && (halfway || flicked(release))) {
        if (reduceMotionSV.value) {
          translateX.value = 0;
          opacity.value = 1;
        } else {
          translateX.value = withTiming(-delta * width, { duration: PAGE_OUT_MS, easing: PAGE_EASING });
          opacity.value = withTiming(0, { duration: PAGE_OUT_MS });
        }
        runOnJS(commit)(delta);
        return;
      }
      if (reduceMotionSV.value) {
        translateX.value = 0;
        opacity.value = 1;
      } else {
        translateX.value = withSpring(0, SNAP_SPRING);
        opacity.value = withTiming(1, { duration: SNAP_OPACITY_MS });
      }
    },
  });

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateX: translateX.value }],
  }));

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const nextWidth = event.nativeEvent.layout.width;
      containerWidthRef.current = nextWidth;
      containerWidth.value = nextWidth;
      onLayout?.(event);
    },
    [containerWidth, onLayout],
  );

  return (
    <HorizontalSwipeContext.Provider value={swipeEnabled ? pan : null}>
      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.fill, style, animatedStyle]} onLayout={handleLayout}>
          {children}
        </Animated.View>
      </GestureDetector>
    </HorizontalSwipeContext.Provider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
