/**
 * The effort slider: a soft pill with one dot per level and the level's name beside it. A tap or a
 * drag sets one level, when the finger lifts.
 *
 * CDXC:ModelPicker 2026-12-30 SEE-ALSO: apps/desktop/src/app/window/native_modal_kit/effort_slider.rs (the desktop's, with the user's decision).
 */

import { useMemo, useRef, useState } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';

import { nearestStop, stepFrom, stopsOf, swipeAxis, type EffortStep } from './effortSteps';
import { themedStyles } from '../transcript/theme';

const TRACK = 28;
const KNOB = 24;
/** The first and last stop sit this far inside the pill, so the knob never leaves it. */
const INSET = 14;
const DOT = 5;

export function EffortSlider({
  steps,
  current,
  none,
  disabled,
  onSet,
  onBlocked,
}: {
  steps: EffortStep[];
  /** The level's place in `steps`, or -1. */
  current: number;
  /** Stands in the name's place while no level is set. */
  none: string;
  disabled: boolean;
  onSet: (index: number) => void;
  /** A tap on a level this chat can't use. */
  onBlocked: (index: number) => void;
}) {
  const styles = useStyles();
  const [width, setWidth] = useState(0);
  /** The level under the finger while it is down. */
  const [held, setHeld] = useState<number | null>(null);
  const live = !disabled && steps.length > 0;
  const now = useRef({ steps, current, width, live, onSet, onBlocked });
  now.current = { steps, current, width, live, onSet, onBlocked };

  const pan = useMemo(() => {
    let from = 0;
    let axis: ReturnType<typeof swipeAxis> = null;
    const part = (x: number) => (x - INSET) / Math.max(1, now.current.width - INSET * 2);
    return PanResponder.create({
      onStartShouldSetPanResponder: () => now.current.live,
      onMoveShouldSetPanResponder: () => now.current.live,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        from = event.nativeEvent.locationX;
        axis = null;
        setHeld(nearestStop(now.current.steps, part(from)));
      },
      onPanResponderMove: (_event, gesture) => {
        axis ??= swipeAxis(gesture.dx, gesture.dy);
        setHeld(axis === 'across' ? null : nearestStop(now.current.steps, part(from + gesture.dx)));
      },
      onPanResponderRelease: (_event, gesture) => {
        setHeld(null);
        // A swipe over the sheet that only began on the slider sets nothing.
        if ((axis ?? swipeAxis(gesture.dx, gesture.dy)) === 'across') return;
        const { steps: levels, onSet: set, onBlocked: blocked } = now.current;
        const at = part(from + gesture.dx);
        const wanted = nearestStop(levels, at, true);
        if (Math.abs(gesture.dx) < 6 && wanted !== null && levels[wanted]?.unavailable) {
          blocked(wanted);
          return;
        }
        const next = nearestStop(levels, at);
        // Also the level the knob stood on: it can be one that is only held for the next pick.
        if (next !== null) set(next);
      },
      onPanResponderTerminate: () => setHeld(null),
    }).panHandlers;
  }, []);

  const shown = held ?? current;
  const stops = stopsOf(steps);
  const room = Math.max(0, width - INSET * 2);
  const at = stops[shown];
  const name = steps[shown]?.label ?? none;
  return (
    <View style={[styles.row, live ? null : styles.off]}>
      <View
        {...pan}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Effort"
        accessibilityValue={{ text: name }}
        accessibilityState={{ disabled: !live }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={({ nativeEvent }) => {
          const next = live ? stepFrom(steps, current, nativeEvent.actionName === 'increment') : null;
          if (next !== null) onSet(next);
        }}
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
        style={styles.touch}
      >
        <View pointerEvents="none" style={styles.track}>
          {at === undefined ? null : <View style={[styles.fill, { width: at * room + INSET * 2 }]} />}
          {stops.map((stop, index) => (
            <View
              key={steps[index]?.value ?? index}
              style={[styles.dot, steps[index]?.unavailable ? styles.dotOff : null, { left: INSET + stop * room - DOT / 2 }]}
            />
          ))}
          {at === undefined ? null : <View style={[styles.knob, { left: INSET + at * room - KNOB / 2 }]} />}
        </View>
      </View>
      <Text style={[styles.name, steps[shown] === undefined ? styles.nameNone : null]} numberOfLines={1}>
        {name}
      </Text>
    </View>
  );
}

const useStyles = themedStyles((P) => ({
  row: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 },
  off: { opacity: 0.42 },
  // 44pt to touch around a 28pt pill.
  touch: { flex: 1, minWidth: 0, height: 44, justifyContent: 'center' },
  track: { height: TRACK, borderRadius: TRACK / 2, backgroundColor: P.ink(0.11), overflow: 'hidden' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: TRACK / 2, backgroundColor: P.ink(0.17) },
  dot: {
    position: 'absolute',
    top: (TRACK - DOT) / 2,
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
    backgroundColor: P.ink(0.45),
  },
  dotOff: { backgroundColor: P.ink(0.18) },
  knob: {
    position: 'absolute',
    top: (TRACK - KNOB) / 2,
    width: KNOB,
    height: KNOB,
    borderRadius: KNOB / 2,
    backgroundColor: '#ffffff',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(0, 0, 0, 0.2)',
  },
  // Wide enough for "Extra High" and "Ultracode", so no level moves its neighbours.
  name: { width: 74, color: P.menuForeground, fontSize: 14, fontWeight: '500' },
  nameNone: { color: P.ink(0.64) },
}));
