/**
 * The chat on Android moves with the keyboard: what stands at its bottom makes the keyboard's room itself, frame by frame
 * on the UI thread, as on the iPhone. The chat's own height stays, so nothing in it is measured or sized anew meanwhile.
 *
 * CDXC:SessionChat 2027-01-02 WHY: React Native tells of Android's keyboard only once it is up, and without the gesture
 * bar's height. The screen then ended at the keyboard in one step, some 24 points too low until that was measured: the
 * chat box was gone behind the keyboard first, and then its lower edge with Send. Reanimated reads the keyboard's true
 * height in every frame. It is deprecated there for a library with native parts of its own, which an over-the-air update
 * could not bring.
 */

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import {
  runOnJS,
  useAnimatedKeyboard,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';

import { KEYBOARD_OPENING, keyboardCover, roomUnder } from './keyboardCover';
import { useKeyboardTop } from './keyboardFrame';

type KeyboardFollow = {
  /** How far the keyboard covers the window now. */
  readonly cover: SharedValue<number>;
  /** How far it will once it has come: what things are sized for as it starts to. */
  readonly expected: number;
};

const FollowContext = createContext<KeyboardFollow | null>(null);

/** The keyboard's share of a window it was never seen in. */
const GUESS = 0.38;
const seenCovers = new Map<string, number>();

const movingListeners = new Set<(moving: boolean) => void>();
/** Told as the keyboard starts to move with the chat, and once it rests. */
export function onKeyboardMoving(listener: (moving: boolean) => void): () => void {
  movingListeners.add(listener);
  return () => void movingListeners.delete(listener);
}
const tellMoving = (moving: boolean): void => movingListeners.forEach((listener) => listener(moving));

/** Around the chat where it follows the keyboard (`follows`): the chat in the whole window on Android. */
export const KeyboardFollowProvider = Platform.OS === 'android' ? AndroidFollow : PlainFollow;

type Props = { follows: boolean; children: ReactNode };

function PlainFollow({ children }: Props) {
  return children;
}

function AndroidFollow({ follows, children }: Props) {
  const keyboard = useAnimatedKeyboard({
    isStatusBarTranslucentAndroid: true,
    isNavigationBarTranslucentAndroid: true,
  });
  const { width, height: windowHeight } = useWindowDimensions();
  const size = `${width}x${windowHeight}`;
  const top = useKeyboardTop();
  const reported = top === null ? 0 : Math.max(0, windowHeight - top);
  const reportedNow = useSharedValue(reported);
  const seen = useSharedValue(false);
  const cover = useSharedValue(reported);
  const [comes, setComes] = useState(false);
  useEffect(() => {
    reportedNow.value = reported;
    if (reported === 0) seen.value = false;
    else seenCovers.set(size, reported);
    setComes(false);
  }, [reported, reportedNow, seen, size]);
  useAnimatedReaction(
    () => ({ state: keyboard.state.value, height: keyboard.height.value, reported: reportedNow.value }),
    (now, before) => {
      if (now.height > 0) seen.value = true;
      cover.value = keyboardCover(now.state, now.height, seen.value, now.reported);
      if (now.state === before?.state) return;
      const moves = now.state === 1 || now.state === 3;
      runOnJS(setComes)(now.state === KEYBOARD_OPENING);
      runOnJS(tellMoving)(moves);
    },
  );
  const expected = reported > 0 ? reported : comes ? (seenCovers.get(size) ?? windowHeight * GUESS) : 0;
  const value = useMemo(() => (follows ? { cover, expected } : null), [cover, expected, follows]);
  return <FollowContext.Provider value={value}>{children}</FollowContext.Provider>;
}

/** Whether this stands in a chat that follows the keyboard. */
export const useFollowsKeyboard = (): boolean => useContext(FollowContext) !== null;

/**
 * The room under what stands at the chat's bottom: `style` moves it with the keyboard, `room` is what it comes to, for
 * sizes. Null where the chat doesn't follow the keyboard.
 */
export function useKeyboardRoom(edge: 'marginBottom' | 'paddingBottom', gap: number, rest: number, standsOn = 0) {
  const follow = useContext(FollowContext);
  const none = useSharedValue(0);
  const cover = follow?.cover ?? none;
  const style = useAnimatedStyle(
    () => ({ [edge]: roomUnder(cover.value, gap, rest, standsOn) }),
    [cover, edge, gap, rest, standsOn],
  );
  return follow === null ? null : { style, room: roomUnder(follow.expected, gap, rest, standsOn) };
}
