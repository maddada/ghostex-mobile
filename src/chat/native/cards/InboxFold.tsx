/**
 * The Inbox's list under its header row, which opens and folds in one short movement: the header slides, the list is
 * uncovered from its upper end, and what is below it stands still.
 *
 * CDXC:SessionChat 2027-01-01 WHY: React Native eases a layout change by itself on the iPhone only (`foldMotion.ts`), so
 * on Android the list appeared and went in one step. There its height is moved here, on the UI thread, as long as the
 * iPhone takes and not with the system's Reduce Motion on. The list keeps its own size meanwhile: only what shows of it
 * grows, so its rows are laid out once and not in every frame.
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
  /** Where it rests, or rested before it started to move. */
  const [rests, setRests] = useState(open);
  const room = useSharedValue(open ? WHOLE : 0);
  const height = useRef(0);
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
  const rested = useCallback(
    (at: boolean) => {
      if (latest.current.open !== at) return;
      setRests(at);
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
  /** What it was last asked for, so that a start that still waits doesn't open a list that was folded again. */
  const goal = useSharedValue(open);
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
        // The rows of a list that was not there come onto the screen in the next frame, which can take as long as the
        // whole movement: a clock that ran meanwhile showed only its end.
        if (fresh) requestAnimationFrame(() => requestAnimationFrame(start));
        else start();
      })();
    },
    [goal, rested, room],
  );
  useLayoutEffect(() => {
    if (open === rests && height.current === 0) {
      // Shut again before it was there.
      if (told.current) tell(false);
      return;
    }
    if (!eases) {
      goal.value = open;
      room.value = open ? WHOLE : 0;
      rested(open);
      return;
    }
    tell(true);
    // A list that was not there yet starts once its height is known (`onLayout`).
    if (height.current > 0) move(open, height.current, false);
    // Only its opening and folding move it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const drawn = open || rests;
  useLayoutEffect(() => {
    if (!drawn) height.current = 0;
  }, [drawn]);
  const moving = open !== rests;
  const style = useAnimatedStyle(() => ({ maxHeight: room.value }));
  return (
    <Animated.View
      style={[styles.clip, style]}
      pointerEvents={open ? 'auto' : 'none'}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
    >
      {drawn ? (
        <View
          style={moving ? null : styles.shrinks}
          onLayout={(event) => {
            const first = height.current === 0;
            height.current = event.nativeEvent.layout.height;
            if (first && open && moving && eases) move(true, height.current, true);
          }}
        >
          {shown.current}
        </View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  clip: { flexShrink: 1, overflow: 'hidden' },
  // The list inside scrolls in what is left of it (WorkCards.tsx `dockColumn`).
  shrinks: { flexShrink: 1 },
});
