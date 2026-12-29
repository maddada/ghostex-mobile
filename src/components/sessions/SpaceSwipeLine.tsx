/**
 * The line under the project list that says a swipe goes to the next Space, until the reader has done it once.
 *
 * CDXC:Spaces 2026-12-28 DECISION: The user: "I want to indicate to the user that he can swipe left or right to go
 * between the different spaces. Let's please add it to the bottom and keep it added there until they swipe left or
 * right. It's like a line at the bottom that says, "Swipe left to go to the next space." If they don't have multiple
 * spaces, don't show it." So it stands still at the bottom while the list scrolls, and the list ends above it: it covers
 * no row. The first swipe takes it away for good on this phone; a second Space that comes later brings it to a reader
 * who has never swiped.
 *
 * CDXC:Spaces 2026-12-28 WHY: A screen reader keeps the one-finger swipe for itself, so to it the line is a button that
 * goes there, named after the Space. A tap does the same for everyone.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { create } from 'zustand';

import { useWasmMaskedText } from '../../broadcast/wasmMask';
import { SessionsPageCopy } from '../../copy/sessionsPage';
import { inkWash, useSidebarInk } from './rows';

const STORAGE_KEY = 'sessions.spaceSwiped.v1';

/** `unknown` until the phone's storage has answered, so the line never flashes up for someone who knows the swipe. */
const useSwipedStore = create<{ swiped: 'unknown' | 'yes' | 'no' }>(() => ({ swiped: 'unknown' }));
let reading = false;

function read(): void {
  if (reading) return;
  reading = true;
  void AsyncStorage.getItem(STORAGE_KEY)
    .then((value) => {
      if (useSwipedStore.getState().swiped === 'unknown') {
        useSwipedStore.setState({ swiped: value === null ? 'no' : 'yes' });
      }
    })
    .catch(() => undefined);
}

/** A swipe went to another Space (SpaceSwipe.tsx). */
export function noteSpaceSwipe(): void {
  if (useSwipedStore.getState().swiped === 'yes') return;
  useSwipedStore.setState({ swiped: 'yes' });
  void AsyncStorage.setItem(STORAGE_KEY, '1').catch(() => undefined);
}

/** Where the line points: the next Space, on the last one the previous; null while there is nothing to say. */
export type SpaceSwipeTarget = { spaceId: string; to: 'next' | 'previous' };

export function useSpaceSwipeTarget(order: readonly string[], selectedId: string): SpaceSwipeTarget | null {
  useEffect(read, []);
  const wanted = useSwipedStore((state) => state.swiped === 'no');
  const index = order.indexOf(selectedId);
  if (!wanted || index < 0) return null;
  const next = order[index + 1];
  if (next !== undefined) return { spaceId: next, to: 'next' };
  const previous = order[index - 1];
  return previous === undefined ? null : { spaceId: previous, to: 'previous' };
}

export default function SpaceSwipeLine({
  target,
  name,
  bottom,
  onGo,
}: {
  target: SpaceSwipeTarget;
  /** The target Space's name, for screen readers. */
  name: string;
  /** What the floating bar and the Inbox line above it take of the list's area. */
  bottom: number;
  onGo: () => void;
}) {
  const ink = useSidebarInk();
  const shownName = useWasmMaskedText(name);
  const next = target.to === 'next';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={next ? SessionsPageCopy.nextSpace(shownName) : SessionsPageCopy.previousSpace(shownName)}
      onPress={onGo}
      style={({ pressed }) => [
        styles.line,
        { marginBottom: bottom, borderTopColor: inkWash(ink, 0.1) },
        pressed ? styles.pressed : null,
      ]}
    >
      <Text style={[styles.text, { color: ink.muted }]}>
        {next ? SessionsPageCopy.swipeLeft : SessionsPageCopy.swipeRight}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  line: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  pressed: { opacity: 0.5 },
  text: { fontSize: 13, lineHeight: 18, textAlign: 'center' },
});
