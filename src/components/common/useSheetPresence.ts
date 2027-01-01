/**
 * How a bottom sheet comes and goes: its backdrop fades in place over the whole screen while its
 * panel slides up by its own height, and both reverse on close. The sheet's `Modal` has no animation
 * of its own (`animationType="none"`) and stays mounted until the closing animation has finished.
 *
 * The slide starts with the sheet's first picture: `panelRef` measures the panel while React puts it on screen, and the
 * animation runs without JavaScript from there. A list too long for that first picture draws the rest after the slide
 * (`useAfterSheetSlide`). With Reduce Motion on the panel fades in and out in its place (`fade`).
 *
 * CDXC:SessionChat 2026-10-25 DECISION: User: "we are showing the backdrop, the black backdrop, animating up. It should fade in the backdrop and the sheet should animate up." The Modal's own "slide" moved backdrop and panel together.
 * CDXC:VoiceMode 2026-11-10 DECISION: User, on Android: "when I click on the settings button on Android, the overlay behind animates up. It should not animate up; it should fade in over the whole screen at one time." The free-form `BottomSheet` (the voice screen's gear, voice and speed sheets, setup's sheets) moves the same way as the chat's `Sheet`, through this hook.
 * CDXC:PhoneDialogs 2027-01-01 DECISION: User, of a sheet that came late: "This click takes a few seconds to make the sheet appear. This one should animate." Every sheet answers its tap at once: nothing is waited for before the slide starts, neither the panel's `onLayout` nor an answer of the chat core.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, useWindowDimensions, type LayoutChangeEvent, type ViewInstance } from 'react-native';

import { useReduceMotion } from './reduceMotion';

const OPEN_MS = 260;
const CLOSE_MS = 200;
/** How long after a sheet's content was put there its slide is over for sure. */
const SLID_MS = OPEN_MS + 60;

export function useSheetPresence(visible: boolean): {
  /** The Modal's `visible`: true from opening until the panel has slid away. */
  mounted: boolean;
  /** 0 closed, 1 open: the backdrop's opacity. */
  progress: Animated.Value;
  /** The panel's slide, from its own height below to its place; it stays in its place with Reduce Motion on. */
  translateY: Animated.AnimatedMultiplication | Animated.Value;
  /** The panel's own style with Reduce Motion on, null otherwise. */
  fade: { opacity: Animated.Value } | null;
  /** The panel's `ref`: the slide starts as the panel comes on screen. */
  panelRef: (panel: ViewInstance | null) => void;
  /** The panel's `onLayout`: its height for the way out, and the start of the slide where `panelRef` could not measure. */
  onPanelLayout: (event: LayoutChangeEvent) => void;
} {
  const windowHeight = useWindowDimensions().height;
  const [mounted, setMounted] = useState(visible);
  if (visible && !mounted) setMounted(true);
  const progress = useRef(new Animated.Value(0)).current;
  // How far below its place the closed panel stands: a whole screen until it has been measured.
  const distance = useRef(new Animated.Value(windowHeight)).current;
  const reduceMotion = useReduceMotion();
  const translateY = useMemo(
    () =>
      reduceMotion
        ? new Animated.Value(0)
        : Animated.multiply(distance, progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] })),
    [reduceMotion, distance, progress],
  );
  const fade = useMemo(() => (reduceMotion ? { opacity: progress } : null), [reduceMotion, progress]);
  /** The panel's height, 0 while it is not on screen. */
  const height = useRef(0);
  /** What the panel last set out for; null before it did. */
  const heading = useRef<'open' | 'closed' | null>(null);
  const wanted = useRef(visible);
  /** The panel measured last. */
  const onScreen = useRef<ViewInstance | null>(null);

  const slideIn = useCallback(() => {
    if (!wanted.current || height.current <= 0 || heading.current === 'open') return;
    // A panel on its way out comes back from where it is.
    if (heading.current === null) {
      progress.setValue(0);
      distance.setValue(height.current);
    }
    heading.current = 'open';
    Animated.timing(progress, {
      toValue: 1,
      duration: OPEN_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      // It also ends early when the window's content leaves the screen (`openSheetPage` in AppModal.tsx), with nothing
      // else having set out since: measured anew when the window is back, the panel slides in again.
      if (finished || heading.current !== 'open' || !wanted.current) return;
      heading.current = null;
      height.current = 0;
    });
  }, [distance, progress]);

  const panelRef = useCallback(
    (panel: ViewInstance | null) => {
      // React Native hands the ref out anew on every render that builds the panel's moving style again, as null and then
      // the same panel: only another panel is one that comes on screen.
      if (panel === null || panel === onScreen.current) return;
      onScreen.current = panel;
      height.current = 0;
      if (wanted.current) heading.current = null;
      // Answers before this returns, with the layout of the picture React is about to show.
      panel.measure?.((_x, _y, _width, measured) => {
        if (!(measured > 0)) return;
        height.current = measured;
        slideIn();
      });
    },
    [slideIn],
  );
  const onPanelLayout = useCallback(
    (event: LayoutChangeEvent) => {
      height.current = event.nativeEvent.layout.height;
      slideIn();
    },
    [slideIn],
  );

  // A layout effect, so the slide of a sheet whose panel is there already starts with this picture too.
  useLayoutEffect(() => {
    wanted.current = visible;
    if (visible) slideIn();
  }, [visible, mounted, slideIn]);

  useEffect(() => {
    if (visible || !mounted) return undefined;
    let current = true;
    // Its content may have grown since it came in.
    if (heading.current === 'open' && height.current > 0) distance.setValue(height.current);
    heading.current = 'closed';
    Animated.timing(progress, {
      toValue: 0,
      duration: CLOSE_MS,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(() => {
      // Opened again meanwhile, it is on its way back in.
      if (!current || heading.current !== 'closed') return;
      setMounted(false);
      // The next open measures its own content.
      heading.current = null;
      height.current = 0;
    });
    return () => {
      current = false;
    };
  }, [visible, mounted, distance, progress]);

  return { mounted, progress, translateY, fade, panelRef, onPanelLayout };
}

/**
 * False for a sheet's first picture and its slide, true from then on. Content with more than one screen of rows draws
 * the first screen at once and the rest when this turns true, so the tap's answer never waits for rows nobody sees yet.
 */
export function useAfterSheetSlide(): boolean {
  const [after, setAfter] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setAfter(true), SLID_MS);
    return () => clearTimeout(timer);
  }, []);
  return after;
}
