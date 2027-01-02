/**
 * What opens and closes in one short movement: it is uncovered from its upper end, and what is below it gives way.
 * Used by the Inbox over the chat box: the whole of it, its sections and a card that opens in place.
 *
 * CDXC:SessionChat 2027-01-01 WHY: React Native eases a layout change by itself on the iPhone only (`foldMotion.ts`),
 * so on Android what opened appeared and went in one step. There its height is moved here, on the UI thread, as long
 * as the iPhone takes and not with the system's Reduce Motion on. The content keeps its own size meanwhile: only what
 * shows of it grows, so its rows are laid out once and not in every frame.
 */

import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, View, type ViewInstance } from 'react-native';
import Animated, {
  runOnJS,
  runOnUI,
  scrollTo,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type AnimatedRef,
} from 'react-native-reanimated';

import { useReduceMotion } from '../reduceMotion';
import { FOLD_MOTION } from './motion';
import { foldTarget, type FoldView } from './foldTarget';

/** What the list around its sections does while one of them moves (`DockStick.tsx`). */
export type FoldList = {
  /** Where `box` stands in what the list shows now; null where it can't be told. */
  view: (box: ViewInstance) => FoldView | null;
  /** The list itself, to scroll. */
  scroll: AnimatedRef<never>;
  /** One of its parts starts to move, or rests. */
  moving: (moving: boolean) => void;
};

/** Without it nothing inside eases: a list that can't take its parts moving keeps them in one step. */
export const FoldListContext = createContext<FoldList | null>(null);

type Props = {
  open: boolean;
  /** False where nobody sees it: it is just there, or gone. */
  moves?: boolean;
  /** How much of it always shows, while it is closed (pt): a card's own line. Measured once it was drawn closed. */
  least?: number;
  /** How many frames what opens gets to reach the screen before it is uncovered; a long one takes a moment. */
  waits?: number;
  /** Told as it starts to move and once it rests, as the list around it is. */
  onMoving?: (moving: boolean) => void;
  /** It rests open, or closed. */
  onRest?: (open: boolean) => void;
  /**
   * `open` stays true until it has closed. `whole` is false while it opens: then only the rows the screen can show are
   * needed, and the others come once it rests.
   */
  children: (drawn: { open: boolean; whole: boolean }) => ReactNode;
};

export const FoldBox = Platform.OS === 'ios' ? PlainBox : EasedBox;

function PlainBox({ open, least = 0, children }: Props) {
  return open || least > 0 ? children({ open, whole: true }) : null;
}

function EasedBox({ open, moves, least = 0, waits = 1, onMoving, onRest, children }: Props) {
  const list = useContext(FoldListContext);
  const eases = !useReduceMotion() && (moves ?? list !== null);
  const [, redraw] = useState(0);
  const state = useRef({ rests: true, drawn: open, wasOpen: open }).current;
  if (open && !state.drawn) {
    state.drawn = true;
    state.rests = !eases;
  } else if (state.wasOpen !== open) {
    state.rests = !eases;
    if (!eases && !open) state.drawn = false;
  }
  const opened = open && !state.wasOpen;
  state.wasOpen = open;
  /** It stays as it was drawn while it moves, so a row that comes or goes meanwhile doesn't shake it. */
  const shown = useRef<ReactNode>(null);
  if (state.rests || opened) shown.current = children({ open: state.drawn, whole: state.rests });

  const latest = useRef({ open, onMoving, onRest, list });
  latest.current = { open, onMoving, onRest, list };
  /** Whether its moving was told and its rest not yet. */
  const told = useRef<((moving: boolean) => void) | null>(null);
  const starts = useCallback(() => {
    if (told.current !== null) return;
    const { onMoving: own, list: around } = latest.current;
    told.current = (moving) => {
      own?.(moving);
      around?.moving(moving);
    };
    told.current(true);
  }, []);
  const ends = useCallback(() => {
    const tell = told.current;
    told.current = null;
    tell?.(false);
  }, []);
  const rested = useCallback(
    (at: boolean) => {
      if (latest.current.open !== at) return;
      state.rests = true;
      state.drawn = at;
      redraw((count) => count + 1);
      ends();
      latest.current.onRest?.(at);
    },
    [ends, state],
  );
  // Gone with its last row while it moves: nothing else would tell that it rests.
  useLayoutEffect(() => ends, [ends]);

  // A new one for every opening: it starts at no height by itself, whatever its last closing left behind.
  return state.drawn || least > 0 ? (
    <Room
      open={open}
      eases={eases}
      opens={opened && eases && least === 0}
      rests={state.rests}
      least={least}
      waits={waits}
      onStart={starts}
      onRest={rested}
    >
      {shown.current}
    </Room>
  ) : null;
}

type RoomProps = {
  open: boolean;
  eases: boolean;
  /** As it comes: whether it opens now, rather than being there already. */
  opens: boolean;
  rests: boolean;
  least: number;
  waits: number;
  onStart: () => void;
  onRest: (open: boolean) => void;
  children: ReactNode;
};

/** More than anything here: no limit. */
const WHOLE = 100_000;

/** What shows of it. */
function Room({ open, eases, opens, rests, least, waits, onStart, onRest, children }: RoomProps) {
  const list = useContext(FoldListContext);
  const shown = useSharedValue(opens ? 0 : open ? WHOLE : least);
  const box = useRef<ViewInstance | null>(null);
  const content = useRef<ViewInstance | null>(null);
  /** As high as it is closed. */
  const closed = useRef(least);
  const asked = useRef(!opens && open);
  /** What it was last asked for, so that a start that still waits doesn't open what was closed again. */
  const goal = useSharedValue(open);

  const move = useCallback(
    (to: boolean, full: number, fresh: boolean, view: FoldView | null) => {
      const low = closed.current;
      const target = to || view === null ? low : foldTarget(view, low);
      const from = to || view === null ? full : Math.min(full, view.seen);
      const top = !to && view !== null && target > low ? view.top : null;
      const scroll = list?.scroll;
      runOnUI(() => {
        'worklet';
        goal.value = to;
        const start = (): void => {
          'worklet';
          if (goal.value !== to) return;
          // Nothing that is off the screen has to move.
          if (!to) shown.value = Math.min(shown.value, from);
          shown.value = withTiming(to ? full : target, FOLD_MOTION, (finished) => {
            'worklet';
            if (finished !== true) return;
            // Scrolled deep into it: what was above goes as its title stands still.
            if (top !== null && scroll !== undefined) scrollTo(scroll, 0, top, false);
            shown.value = to ? WHOLE : low;
            runOnJS(onRest)(to);
          });
        };
        // Keep recursion local to this worklet. A separate worklet captures its own name before it is assigned.
        function wait(frames: number): void {
          if (frames === 0) start();
          else requestAnimationFrame(() => wait(frames - 1));
        }
        wait(fresh ? waits : 0);
      })();
    },
    [goal, list, onRest, shown, waits],
  );

  useLayoutEffect(() => {
    if (asked.current === open) return;
    asked.current = open;
    const low = closed.current;
    const full = content.current?.getBoundingClientRect().height ?? 0;
    if (!eases || full === 0) {
      runOnUI(() => {
        'worklet';
        goal.value = open;
        shown.value = open ? WHOLE : low;
      })();
      onRest(open);
      return;
    }
    onStart();
    move(open, full, open, open || box.current === null ? null : (list?.view(box.current) ?? null));
    // Only its opening and closing move it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const style = useAnimatedStyle(() => ({ maxHeight: shown.value }));
  return (
    <Animated.View
      ref={(view: ViewInstance | null) => {
        box.current = view;
      }}
      style={[styles.clip, style]}
      pointerEvents={open || least > 0 ? 'auto' : 'none'}
      accessibilityElementsHidden={!open && least === 0}
      importantForAccessibility={open || least > 0 ? 'auto' : 'no-hide-descendants'}
    >
      <View
        ref={(view: ViewInstance | null) => {
          content.current = view;
        }}
        style={rests ? styles.shrinks : null}
        onLayout={(event) => {
          // Closed and at rest it shows all there is, whatever its line has grown to.
          const { height } = event.nativeEvent.layout;
          if (least === 0 || open || !rests || height === closed.current) return;
          closed.current = height;
          shown.value = height;
        }}
      >
        {children}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // `scroll` cuts off what is over it as `hidden` does, and lets the content keep its own height. `hidden` squeezes it
  // into the frame: in one of no height the content's height was told as 0, and there was nothing to open.
  clip: { flexShrink: 1, overflow: 'scroll' },
  // A list inside scrolls in what is left of it (WorkCards.tsx `dockColumn`).
  shrinks: { flexShrink: 1 },
});
