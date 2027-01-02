/**
 * Keeps a closed sheet or modal unmounted before its first opening and again once its closing animation
 * (and, on iOS, its native Modal dismissal) has finished.
 *
 * CDXC:PhoneDialogs 2027-01-02 WHY: closed sheets mounted behind a chat or screen used to run all of their hooks,
 * store subscriptions (keyboard, window size, Broadcast masking), and JSX construction on every render—including ~20
 * updates during every chat open across up to 4 warm chats. Unmounting immediately on `visible: false` would cut off
 * `useSheetPresence`'s 200 ms slide-out animation and trigger `AppModal.tsx`'s 650 ms iOS `rest()` lock while
 * dropping `onDismissed`/`onClosed` callbacks. Keeping the inner body mounted only across `visible || closing` and
 * clearing it in `done()` preserves animations, rapid reopen, and iOS modal handoffs while costing zero hooks when
 * idle.
 */

import { useCallback, useRef, useState } from 'react';
import { Platform } from 'react-native';

const NOOP = (): void => undefined;

/**
 * Presence-aware mount gate for animated bottom sheets (`Sheet`, `BottomSheet`, `DialogSheet`, and their wrappers).
 * Returns `mounted === false` while closed and idle, flips `mounted` to `true` synchronously in the commit `visible`
 * becomes `true`, and returns to `false` only when `done()` is called while `visible` is `false`.
 */
export function useSheetMount(visible: boolean): { mounted: boolean; done: () => void } {
  const [mounted, setMounted] = useState(visible);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  if (visible && !mounted) setMounted(true);
  const done = useCallback(() => {
    if (!visibleRef.current) setMounted(false);
  }, []);
  return { mounted: visible || mounted, done };
}

/**
 * Mount gate for plain `<Modal visible={visible} animationType="fade">` overlays (`ContextMenu`, `ProgressOverlay`,
 * `DetailsSheet`, `LogsSheet`).
 *
 * On iOS (non-inline), stays mounted across `visible: true -> false` until `Modal.onDismiss` calls `done()` so
 * `AppModal.tsx`'s `OneAtATimeModal` reaches `phase === 'closed'` with zero `rest()` penalty and delivers
 * `onDismissed`. On Android or when `inline` is true, there is no `Modal.onDismiss`, so closing unmounts immediately.
 */
export function useModalFadeMount(visible: boolean, inline = false): { mounted: boolean; done: () => void } {
  const needsIosDismiss = !inline && Platform.OS === 'ios';
  const ios = useSheetMount(needsIosDismiss && visible);
  return needsIosDismiss ? ios : { mounted: visible, done: NOOP };
}
