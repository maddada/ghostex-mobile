/**
 * The Inbox's list under its header row, which opens and folds in one short movement: the header slides, the list is
 * uncovered from its upper end, and what is below it stands still.
 *
 * CDXC:SessionChat 2027-01-01 WHY: React Native eases a layout change by itself on the iPhone only (`foldMotion.ts`),
 * so on Android the list appeared and went in one step. There its height is moved here, on the UI thread, as long as
 * the iPhone takes and not with the system's Reduce Motion on. The list keeps its own size meanwhile: only what shows
 * of it grows, so its rows are laid out once and not in every frame.
 */

import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  runOnUI,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { useReduceMotion } from '../../../components/common/reduceMotion';
import { FOLD_MS } from '../transcript/foldMotion';

type Props = {
  open: boolean;
  /** False for a chat nobody sees: its list is just there, or gone. */
  moves: boolean;
  /** Told as the list starts to move and once it rests. */
  onMoving: (moving: boolean) => void;
  children: ReactNode;
};

/** More than any list: no limit. */
const WHOLE = 100_000;
const MOTION = { duration: FOLD_MS, easing: Easing.inOut(Easing.ease) };

export const InboxFold = Platform.OS === 'ios' ? PlainFold : EasedFold;

function PlainFold({ open, children }: Props) {
  return open ? children : null;
}

function EasedFold({ open, moves, onMoving, children }: Props) {
  const eases = !useReduceMotion() && moves;
  /** It was open when this chat was first drawn, and since. */
  const wasThere = useRef(open);
  const [drawn, setDrawn] = useState(open);
  if (open && !drawn) setDrawn(true);
  // While it folds, the list is drawn as it was.
  const shown = useRef(children);
  if (open) shown.current = children;
  const latest = useRef({ open, onMoving });
  latest.current = { open, onMoving };

  /** Whether its moving was told and its rest not yet. */
  const told = useRef(false);
  const tell = useCallback((moving: boolean) => {
    told.current = moving;
    latest.current.onMoving(moving);
  }, []);
  const starts = useCallback(() => tell(true), [tell]);
  const rested = useCallback(
    (at: boolean) => {
      if (latest.current.open !== at) return;
      if (!at) {
        wasThere.current = false;
        setDrawn(false);
      }
      tell(false);
    },
    [tell],
  );
  // Gone with its last row while it moves: nothing else would tell that it rests.
  useLayoutEffect(
    () => () => {
      if (told.current) tell(false);
    },
    [tell],
  );
  // A new one for every opening: it starts at no height by itself, whatever its last folding left behind.
  return drawn ? (
    <Room open={open} eases={eases} opens={eases && !wasThere.current} onStart={starts} onRest={rested}>
      {shown.current}
    </Room>
  ) : null;
}

type RoomProps = {
  open: boolean;
  eases: boolean;
  /** As it comes: whether it opens now, rather than being there already. */
  opens: boolean;
  onStart: () => void;
  onRest: (open: boolean) => void;
  children: ReactNode;
};

/** What shows of the list. */
function Room({ open, eases, opens, onStart, onRest, children }: RoomProps) {
  const [still, setStill] = useState(!opens);
  const room = useSharedValue(opens ? 0 : WHOLE);
  const height = useRef(0);
  const asked = useRef(!opens);
  /** It opens as soon as its height is known. */
  const waits = useRef(false);
  /** What it was last asked for, so that a start that still waits doesn't open a list that was folded again. */
  const goal = useSharedValue(!opens);
  const rested = useCallback(
    (at: boolean) => {
      setStill(true);
      onRest(at);
    },
    [onRest],
  );
  const move = useCallback(
    (to: boolean, full: number, fresh: boolean) => {
      runOnUI(() => {
        'worklet';
        goal.value = to;
        const start = (): void => {
          'worklet';
          if (goal.value !== to) return;
          if (!to) room.value = Math.min(room.value, full);
          room.value = withTiming(to ? full : 0, MOTION, (finished) => {
            'worklet';
            if (finished !== true) return;
            if (to) room.value = WHOLE;
            runOnJS(rested)(to);
          });
        };
        // The height is known before the rows are on the screen, and a long list takes a moment to get there.
        if (fresh) requestAnimationFrame(() => requestAnimationFrame(start));
        else start();
      })();
    },
    [goal, rested, room],
  );
  useLayoutEffect(() => {
    if (asked.current === open) return;
    asked.current = open;
    if (!eases) {
      goal.value = open;
      room.value = open ? WHOLE : 0;
      rested(open);
      return;
    }
    setStill(false);
    onStart();
    waits.current = open && height.current === 0;
    if (height.current > 0) move(open, height.current, false);
    // Folded again before it was there.
    else if (!open) rested(false);
    // Only its opening and folding move it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const style = useAnimatedStyle(() => ({ maxHeight: room.value }));
  return (
    <Animated.View
      style={[styles.clip, style]}
      pointerEvents={open ? 'auto' : 'none'}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
    >
      <View
        style={still ? styles.shrinks : null}
        onLayout={(event) => {
          height.current = event.nativeEvent.layout.height;
          if (!waits.current || height.current === 0) return;
          waits.current = false;
          move(true, height.current, true);
        }}
      >
        {children}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // `scroll` cuts off what is over it as `hidden` does, and lets the list keep its own height. `hidden` squeezes it
  // into the frame: in one of no height the list's height was told as 0, and there was nothing to open.
  clip: { flexShrink: 1, overflow: 'scroll' },
  // The list inside scrolls in what is left of it (WorkCards.tsx `dockColumn`).
  shrinks: { flexShrink: 1 },
});
