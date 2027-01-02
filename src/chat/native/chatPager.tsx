/**
 * The tabs' chats beside each other: a sideways swipe on the text moves the whole chat with the finger (text, Inbox,
 * pills and chat box), the next tab's chat stands right beside it, and the tab strip's pill goes along.
 *
 * Which chat is in front is decided on the UI thread (`front`), so a swipe never waits for React. The tab is selected as
 * the finger lets go, while the chats still move; React then only tells the two chats which of them is used now, which
 * moves nothing. A tab selected in any other way (a tap, a notification, a closed tab) puts its chat in front at once.
 *
 * CDXC:SessionChat 2027-01-01 DECISION: User, of swiping between tabs on the phone: "I want it to be very smooth and
 * ready" and "I think everything should swipe maybe". Before, only the text slid away, over an empty screen, and the
 * Inbox and the chat box changed at once. When a drag is a swipe is still the decision of 2026-11-28 (`TabSwipe.tsx`).
 */

import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View, type LayoutChangeEvent, type ViewInstance } from 'react-native';
import { GestureDetector, type PanGesture } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  runOnUI,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { HorizontalSwipeContext } from '../../components/common/HorizontalSwipe';
import {
  edgeGive,
  flicked,
  SWIPE_EDGE_MARGIN,
  useSidewaysPan,
  type SidewaysPanConfig,
} from '../../components/common/sidewaysPan';
import { arrivalMs, sheetPlace, type SwipeArea } from './chatPagerPlace';
import type { Finger } from './WarmChats';

/** A press held this long without travelling is a hold (selection, the message menu), never a swipe. */
export const SWIPE_HOLD_MS = 380;
const EASING = Easing.out(Easing.cubic);
/** Back to its place without swinging past it, which would show the chat on the other side. */
const BACK_SPRING = { damping: 30, stiffness: 320, mass: 0.8, overshootClamping: true };

export type ChatPager = {
  /** The tab whose chat is in front. During a swipe it can be ahead of the selected tab. */
  front: SharedValue<string | null>;
  /** How far the chat in front is from its place; the ones beside it are a width away on either side. */
  shift: SharedValue<number>;
  width: SharedValue<number>;
  /** The tabs in the strip's order. */
  keys: SharedValue<readonly string[]>;
  /** Where in each chat a swipe may start: its text, not its chat box or Inbox, which have swipes of their own. */
  areas: SharedValue<Readonly<Record<string, SwipeArea>>>;
  /** The tab a swipe just selected: its chat box takes over the keyboard, if the one before had it. */
  arriving: { current: string | null };
};

export function useChatPager({
  selectedKey,
  keys,
  enabled,
  select,
  finger,
}: {
  selectedKey: string | null;
  keys: readonly string[];
  /** Whether the selected tab shows its chat and has others beside it. */
  enabled: boolean;
  /** Selects a tab and answers the one selected then, which is another one if that tab is gone. */
  select: (sessionKey: string) => string | null;
  /** What the chats mounted ahead wait for (`WarmChats.tsx`). */
  finger: Finger;
}): { pager: ChatPager; pan: PanGesture } {
  const { width: windowWidth } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const front = useSharedValue(selectedKey);
  const shift = useSharedValue(0);
  const width = useSharedValue(windowWidth);
  const window = useSharedValue(windowWidth);
  const order = useSharedValue<readonly string[]>(keys);
  const areas = useSharedValue<Readonly<Record<string, SwipeArea>>>({});
  const still = useSharedValue(reduceMotion);
  /** The chat that is on its way to the front after the finger let go. */
  const goal = useSharedValue<string | null>(null);
  /** The side it comes from: 1 is the next tab, -1 the one before. */
  const turn = useSharedValue(0);
  /** The tabs as they are by now, when they changed while a chat is on its way: taken once it is there. */
  const later = useSharedValue<readonly string[] | null>(null);
  const from = useSharedValue(0);
  /** How many swipes selected a tab, here and as far as React has heard: until they agree React's word is an old one. */
  const swipes = useSharedValue(0);
  const heard = useRef(0);
  const arriving = useRef<string | null>(null);

  const land = useCallback(() => {
    'worklet';
    if (goal.value === null) return;
    shift.value = shift.value + turn.value * width.value;
    front.value = goal.value;
    goal.value = null;
    if (later.value !== null) order.value = later.value;
    later.value = null;
  }, [front, goal, later, order, shift, turn, width]);

  const settle = useCallback(
    (selected: string | null, tabs: readonly string[], known: number) => {
      runOnUI(() => {
        'worklet';
        const stands = known !== swipes.value || (goal.value ?? front.value) === selected;
        // A new chat nobody wrote in closes as it is swiped away, and the two moving are named by the tabs they had.
        if (stands && goal.value !== null) {
          later.value = tabs;
          return;
        }
        order.value = tabs;
        later.value = null;
        if (stands) return;
        cancelAnimation(shift);
        goal.value = null;
        front.value = selected;
        shift.value = 0;
      })();
    },
    [front, goal, later, order, shift, swipes],
  );

  const keysId = keys.join('\n');
  useLayoutEffect(() => {
    // Selected in another way since the last swipe.
    if (arriving.current !== selectedKey) arriving.current = null;
    settle(selectedKey, keys, heard.current);
  }, [selectedKey, keysId, settle]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    window.value = windowWidth;
    still.value = reduceMotion;
  }, [window, windowWidth, still, reduceMotion]);

  const latest = useRef({ select, finger, keys });
  latest.current = { select, finger, keys };
  const swiped = useCallback(
    (key: string, count: number) => {
      heard.current = count;
      arriving.current = key;
      const selected = latest.current.select(key);
      if (selected === key) return;
      arriving.current = null;
      settle(selected, latest.current.keys, count);
    },
    [settle],
  );
  const touched = useCallback((swipes: boolean) => {
    latest.current.finger.at = Date.now();
    if (swipes) latest.current.finger.swipe?.();
  }, []);

  const moves = useMemo((): Pick<SidewaysPanConfig, 'startsAt' | 'onBegin' | 'onStart' | 'onDrag' | 'onRelease'> => ({
    startsAt: (y) => {
      'worklet';
      const area = areas.value[goal.value ?? front.value ?? ''];
      return area !== undefined && y >= area.top && y <= area.bottom;
    },
    onBegin: () => {
      'worklet';
      runOnJS(touched)(false);
    },
    onStart: () => {
      'worklet';
      cancelAnimation(shift);
      // Caught on its way: the chat that was coming is the one in front from here on.
      land();
      from.value = shift.value;
      runOnJS(touched)(true);
    },
    onDrag: (drag) => {
      'worklet';
      const offset = from.value + drag;
      const beside = order.value[order.value.indexOf(front.value ?? '') + (offset < 0 ? 1 : -1)];
      shift.value =
        beside === undefined ? edgeGive(offset) : Math.max(-width.value, Math.min(width.value, offset));
    },
    onRelease: (release) => {
      'worklet';
      const offset = from.value + release.drag;
      // One flick, one tab, also while the chat of the flick before is still coming.
      const turns = flicked(release);
      const delta = (turns ? release.drag : offset) < 0 ? 1 : -1;
      const next = order.value[order.value.indexOf(front.value ?? '') + delta];
      if (next !== undefined && !release.canceled && (turns || Math.abs(offset) >= width.value * 0.5)) {
        goal.value = next;
        turn.value = delta;
        swipes.value = swipes.value + 1;
        runOnJS(swiped)(next, swipes.value);
        if (still.value) {
          shift.value = -delta * width.value;
          land();
          return;
        }
        const left = Math.abs(-delta * width.value - offset);
        shift.value = withTiming(
          -delta * width.value,
          { duration: arrivalMs(left, release.velocity), easing: EASING },
          (finished) => {
            'worklet';
            if (finished === true) land();
          },
        );
        return;
      }
      shift.value = still.value ? 0 : withSpring(0, BACK_SPRING);
    },
  }), [areas, from, front, goal, land, order, shift, still, swiped, swipes, touched, turn, width]);
  const pan = useSidewaysPan({
    enabled,
    edgeMargin: SWIPE_EDGE_MARGIN,
    holdMs: SWIPE_HOLD_MS,
    windowWidth: window,
    ...moves,
  });
  const pager = useMemo(
    () => ({ front, shift, width, keys: order, areas, arriving }),
    [front, shift, width, order, areas],
  );
  return { pager, pan };
}

type ChatSheetPlace = { pager: ChatPager; sessionKey: string; frame: { current: ViewInstance | null } };
const ChatSheetContext = createContext<ChatSheetPlace | null>(null);

/** The sheet a chat stands on, or null for one that has its place for itself (a pane, a side). */
export function useChatSheet(): ChatSheetPlace | null {
  return useContext(ChatSheetContext);
}

/** Everything that moves: the chats' sheets, and the finger on them. */
export function ChatPagerView({
  pager,
  pan,
  enabled,
  children,
}: {
  pager: ChatPager;
  pan: PanGesture;
  enabled: boolean;
  children: ReactNode;
}) {
  const { width } = pager;
  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      width.value = event.nativeEvent.layout.width;
    },
    [width],
  );
  return (
    <HorizontalSwipeContext.Provider value={enabled ? pan : null}>
      <GestureDetector gesture={pan}>
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none" collapsable={false} onLayout={onLayout}>
          {children}
        </View>
      </GestureDetector>
    </HorizontalSwipeContext.Provider>
  );
}

/**
 * One chat's sheet: in its place in front, beside it while a finger moves the two, else out of the window, where it is
 * not drawn and no touch reaches it even before React has heard of a swipe.
 */
export function ChatSheet({
  pager,
  sessionKey,
  active,
  hidden = false,
  children,
}: {
  pager: ChatPager;
  sessionKey: string;
  /** The selected tab's chat: the only one that takes touches. */
  active: boolean;
  /** Not shown by a swipe either. */
  hidden?: boolean;
  children: ReactNode;
}) {
  const { front, shift, width, keys } = pager;
  const frame = useRef<ViewInstance | null>(null);
  const style = useAnimatedStyle(() => {
    const place = sheetPlace(hidden ? '' : sessionKey, front.value, shift.value, width.value, keys.value);
    return { opacity: place.shown ? 1 : 0, transform: [{ translateX: place.x }] };
  }, [hidden, sessionKey]);
  const sheet = useMemo(() => ({ pager, sessionKey, frame }), [pager, sessionKey]);
  return (
    <ChatSheetContext.Provider value={sheet}>
      <Animated.View ref={frame} style={[StyleSheet.absoluteFill, style]} pointerEvents={active ? 'box-none' : 'none'}>
        {children}
      </Animated.View>
    </ChatSheetContext.Provider>
  );
}

/** Around a chat's text on a sheet: a swipe starts in here. */
export function ChatSwipeArea({ sheet, children }: { sheet: ChatSheetPlace; children: ReactNode }) {
  const view = useRef<ViewInstance>(null);
  const { pager, sessionKey, frame } = sheet;
  const { areas } = pager;
  const measure = useCallback(() => {
    frame.current?.measureInWindow((_x, sheetTop) =>
      view.current?.measureInWindow((_left, top, _width, height) => {
        const area = { top: top - sheetTop, bottom: top - sheetTop + height };
        areas.modify((all) => {
          'worklet';
          return { ...all, [sessionKey]: area };
        });
      }),
    );
  }, [areas, frame, sessionKey]);
  useLayoutEffect(
    () => () => {
      areas.modify((all) => {
        'worklet';
        const { [sessionKey]: _gone, ...others } = all;
        return others;
      });
    },
    [areas, sessionKey],
  );
  return (
    <View ref={view} style={styles.fill} collapsable={false} onLayout={measure}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
