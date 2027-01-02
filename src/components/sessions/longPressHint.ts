/**
 * The line under the project list that says a long press has more ("Long-press any item for more options.").
 *
 * CDXC:Sessions 2026-12-27 DECISION: The user picked that the line goes away once the reader has used a long press in
 * the list for the first time.
 *
 * CDXC:Sessions 2027-01-01 WHY: it goes once the list is out of sight, not at the long press itself: at the list's end
 * the rows slipped down under the finger by the line's height while the menu opened.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect } from 'react';
import { create } from 'zustand';

const STORAGE_KEY = 'sessions.longPressUsed.v1';

/**
 * `unknown` until the phone's storage has answered, so the line never flashes up for someone who knows it. `justNow`:
 * used, and the list is still on screen with the line.
 */
const useHintStore = create<{ used: 'unknown' | 'yes' | 'no' | 'justNow' }>(() => ({ used: 'unknown' }));
let reading = false;

function read(): void {
  if (reading) return;
  reading = true;
  void AsyncStorage.getItem(STORAGE_KEY)
    .then((value) => {
      if (useHintStore.getState().used === 'unknown') useHintStore.setState({ used: value === null ? 'no' : 'yes' });
    })
    .catch(() => undefined);
}

export function noteLongPress(): void {
  const { used } = useHintStore.getState();
  if (used === 'yes' || used === 'justNow') return;
  useHintStore.setState({ used: used === 'no' ? 'justNow' : 'yes' });
  void AsyncStorage.setItem(STORAGE_KEY, '1').catch(() => undefined);
}

/** `onScreen`: whether the list is in sight. */
export function useLongPressHint(onScreen: boolean): boolean {
  useEffect(read, []);
  const used = useHintStore((state) => state.used);
  useEffect(() => {
    if (!onScreen && used === 'justNow') useHintStore.setState({ used: 'yes' });
  }, [onScreen, used]);
  return used === 'no' || used === 'justNow';
}
