/**
 * The time an Undo has left: a bar along the bottom edge of its card that empties to the left. The desktop's is
 * `apps/desktop/src/app/window/toast/undo_clock.rs`, with the user's words (CDXC:AppModal 2026-12-30 DECISION).
 */

import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useReduceMotion } from './reduceMotion';

/** When an Undo is over, and how long it had. */
export type UndoTime = { readonly untilMs: number; readonly waitMs: number };

const FRAME_MS = 50;
/** With Reduce Motion it only steps once a second. */
const STILL_FRAME_MS = 200;

/** Its parent clips it to the card's round corners. */
export function CountdownBar({ time, track, color }: { time: UndoTime; track: string; color: string }) {
  const still = useReduceMotion();
  const [now, setNow] = useState(() => Date.now());
  const { untilMs, waitMs } = time;
  useEffect(() => {
    const timer = setInterval(
      () => {
        const at = Date.now();
        setNow(at);
        if (at >= untilMs) clearInterval(timer);
      },
      still ? STILL_FRAME_MS : FRAME_MS,
    );
    return () => clearInterval(timer);
  }, [still, untilMs]);
  const left = Math.max(0, untilMs - now);
  const share = Math.min(1, (still ? Math.ceil(left / 1000) * 1000 : left) / Math.max(1, waitMs));
  return (
    <View
      style={[styles.bar, { backgroundColor: track }]}
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[styles.left, { width: `${share * 100}%`, backgroundColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 2 },
  left: { height: 2 },
});
