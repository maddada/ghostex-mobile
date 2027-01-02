/**
 * The phone's queue opens where the keyboard is (`queuePanelPhase.ts`).
 *
 * CDXC:SessionChat 2026-12-30 DECISION: User, of the queue on the phone: "I think let's do two rows for each queued item
 * here, and they can actually be collapsed. I have to click something, then they expand so I can scroll through them.
 * Sometimes I have a bunch of queue, and on my phone, there's no space because the keyboard is up." Of three looks (Q3838)
 * they picked "In the keyboard's place": one line in the chat box says how many wait, a tap puts the keyboard away and
 * shows the list there, so the chat keeps its room; folding it brings the keyboard back. Q3841: "Phone
 * always folds, computer folds from 3", so one message is a line here too.
 */

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { BackHandler, Dimensions, Keyboard } from 'react-native';

import { currentKeyboardTop, subscribeKeyboardFrame } from '../../../components/common/keyboard/keyboardFrame';
import { useFollowsKeyboard } from '../../../components/common/keyboard/keyboardFollow';
import { useChatPlacement } from '../chatPlacement';
import { nextPhase, queuePanelHeight } from './queuePanelPhase';

/** How long the room stays for a keyboard that was asked for. None comes with a hardware keyboard. */
const KEYBOARD_WAIT = 700;

/** The keyboard's height last seen in a window of this size, for every chat. */
const seenHeights = new Map<string, number>();

function recordCurrentKeyboardHeight(): number | null {
  const win = Dimensions.get('window');
  const top = currentKeyboardTop(win.height);
  if (top !== null) seenHeights.set(`${win.width}x${win.height}`, win.height - top);
  return top;
}

let keyboardTrackers = 0;
let stopTrackingKeyboard: (() => void) | null = null;

/** Keeps `seenHeights` updated from keyboard frames without triggering React re-renders on closed/empty queues. */
function trackKeyboardHeight(): () => void {
  recordCurrentKeyboardHeight();
  if (keyboardTrackers === 0) {
    stopTrackingKeyboard = subscribeKeyboardFrame(() => {
      recordCurrentKeyboardHeight();
    });
  }
  keyboardTrackers += 1;
  return () => {
    keyboardTrackers -= 1;
    if (keyboardTrackers === 0) {
      stopTrackingKeyboard?.();
      stopTrackingKeyboard = null;
    }
  };
}

export type QueuePanel = {
  readonly open: boolean;
  /** How tall the list under the chat box is now; 0 while it is folded or the keyboard still covers its place. */
  readonly height: number;
  /** The line was tapped. */
  toggle(): void;
  /** The text field took the focus. */
  focused(): void;
};

export function useQueuePanel({
  messages,
  chat,
  focusField,
}: {
  /** How many messages the queue holds. */
  messages: number;
  /** The chat it belongs to: another one starts folded. */
  chat: string;
  focusField: () => void;
}): QueuePanel {
  const [phase, tell] = useReducer(nextPhase, 'closed');
  const wanted = messages > 0;
  const active = wanted && phase !== 'closed';
  const placement = useChatPlacement();
  const [windowSize, setWindowSize] = useState(() => Dimensions.get('window'));
  const [keyboardUp, setKeyboardUp] = useState(false);
  /** The keyboard was up when the list opened. */
  const typed = useRef(false);

  useEffect(() => trackKeyboardHeight(), []);

  useEffect(() => {
    if (!active) return undefined;
    let prevUp = recordCurrentKeyboardHeight() !== null;
    setKeyboardUp(prevUp);
    setWindowSize(Dimensions.get('window'));
    const update = () => {
      const nextUp = recordCurrentKeyboardHeight() !== null;
      const becameUp = !prevUp && nextUp;
      prevUp = nextUp;
      setKeyboardUp(nextUp);
      if (becameUp) tell({ type: 'keyboard' });
    };
    const stopKeyboard = subscribeKeyboardFrame(update);
    const dimSub = Dimensions.addEventListener('change', () => {
      setWindowSize(Dimensions.get('window'));
      update();
    });
    return () => {
      stopKeyboard();
      dimSub.remove();
    };
  }, [active]);

  useEffect(() => tell({ type: 'close' }), [chat]);
  useEffect(() => {
    if (!wanted) tell({ type: 'close' });
  }, [wanted]);
  useEffect(() => {
    if (phase !== 'leaving') return;
    const timer = setTimeout(() => tell({ type: 'close' }), KEYBOARD_WAIT);
    return () => clearTimeout(timer);
  }, [phase]);
  useEffect(() => {
    if (phase !== 'open') return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      tell({ type: 'close' });
      return true;
    });
    return () => back.remove();
  }, [phase]);

  const toggle = useCallback(() => {
    if (phase === 'open') {
      tell({ type: 'toggle', typed: typed.current });
      if (typed.current) focusField();
      return;
    }
    const upNow = recordCurrentKeyboardHeight() !== null;
    typed.current = upNow;
    setKeyboardUp(upNow);
    tell({ type: 'toggle', typed: upNow });
    Keyboard.dismiss();
  }, [phase, focusField]);
  const focused = useCallback(() => tell({ type: 'focused' }), []);

  // Where the chat box follows the keyboard the list stands behind it as it goes and comes, so the box holds still.
  const follows = useFollowsKeyboard();
  const shows = active && (follows || !keyboardUp);
  const size = `${windowSize.width}x${windowSize.height}`;
  const chatHeight = placement.inPane && placement.size !== null ? placement.size.height : windowSize.height;
  return {
    open: wanted && phase === 'open',
    height: shows ? queuePanelHeight(seenHeights.get(size), windowSize.height, chatHeight) : 0,
    toggle,
    focused,
  };
}
