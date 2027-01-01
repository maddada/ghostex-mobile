/**
 * The chat screen is made ready behind the list, with the chats a tap is likeliest to open in it, so that the tap only
 * has to bring it in.
 *
 * CDXC:SessionChat 2027-01-01 DECISION: User, of opening chats: "I want it to be very smooth and ready."
 *
 * CDXC:SessionChat 2027-01-01 WHY: the screen was built with the tap and thrown away on the way back, also for the chat
 * that was just left. Between the finger and the first picture of it nothing moved for 0.4 to 0.55 s on an emulator.
 * Now that is done once the list stands still and nobody touches it. Until it was opened (`opened` in
 * `TerminalScreen.tsx`) the screen counts as one without tabs: it shows, reports and attaches nothing. The chats in it
 * are drawn from their saved rows, parked as the ones beside the open chat are, and ask their computers for nothing.
 *
 * Keeping the screen that is left instead would save building it again, but Android's side of the navigation takes no
 * screen back (`Screen.kt`, "activityState can only progress").
 */

import { startTransition, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { WarmChatTarget } from '../../chat/native/WarmChats';
import { anyRustChatOpening } from '../../chat/rust/host';
import { likelyChats, onLikelyChats } from '../../chat/rust/readAhead';
import type { RootStackParamList } from '../../navigation/types';
import { attachSessionKey } from '../../terminal/sessions';

/** How long the list has been in front, and nobody touched or moved it, before anything is made. */
const QUIET_MS = 500;
const LOOK_MS = 200;
/** How many chats are made ready: the two opened last, or one that has news. */
const PREPARED_CHATS = 2;
/** The ones that were not opened go once the opened one has come to rest. */
const LEAVE_MS = 3_000;

/** What the prepared screen is given until a tap says which chat it shows. */
export const NO_CHAT_YET: RootStackParamList['Terminal'] = { sessionKey: '', machineId: '' };

/** The list is the screen in front: behind another one nothing more is made. */
let listInFront = false;
let movedAt = 0;
/** The list is touched or moves: nothing is made meanwhile. */
export function noteListMoves(): void {
  movedAt = Date.now();
}

/**
 * Runs `work` once the app and the list are in front, the list has been quiet and no chat is opening. Returns what calls
 * it off.
 */
function onceQuiet(work: () => void): () => void {
  const since = Date.now();
  const timer = setInterval(() => {
    if (AppState.currentState !== 'active' || !listInFront) return;
    if (Date.now() - Math.max(since, movedAt) < QUIET_MS || anyRustChatOpening()) return;
    clearInterval(timer);
    work();
  }, LOOK_MS);
  return () => clearInterval(timer);
}

/** In the list: makes the chat screen ready while the list is in front (`on`). */
export function usePreparedChatScreen(
  navigation: NativeStackNavigationProp<RootStackParamList, 'Sessions'>,
  on: boolean,
): void {
  useEffect(() => {
    if (!on) return undefined;
    listInFront = true;
    const callOff = onceQuiet(() => {
      const { preloadedRoutes } = navigation.getState();
      if (!preloadedRoutes.some(({ name }) => name === 'Terminal')) navigation.preload('Terminal', NO_CHAT_YET);
    });
    return () => {
      listInFront = false;
      callOff();
    };
  }, [navigation, on]);
}

const sameChats = (left: readonly WarmChatTarget[], right: readonly WarmChatTarget[]): boolean =>
  left.length === right.length && left.every((chat, at) => chat.sessionKey === right[at]?.sessionKey);

/** In the chat screen: the chats to hold ready until it is opened, one after the other, and a moment longer. */
export function usePreparedChats(opened: boolean): readonly WarmChatTarget[] {
  const [chats, setChats] = useState<readonly WarmChatTarget[]>([]);
  const now = useRef(chats);
  now.current = chats;
  useEffect(() => {
    if (opened) {
      if (now.current.length === 0) return undefined;
      const timer = setTimeout(() => startTransition(() => setChats([])), LEAVE_MS);
      return () => clearTimeout(timer);
    }
    let callOff: (() => void) | null = null;
    const look = (): void => {
      callOff?.();
      const wanted = likelyChats(PREPARED_CHATS).map(({ machine, projectId, sessionId }): WarmChatTarget => {
        const sessionKey = attachSessionKey(machine.id, sessionId);
        // One that is there keeps its object, and with it its place on the screen.
        const there = now.current.find((chat) => chat.sessionKey === sessionKey);
        return there ?? { sessionKey, machine, projectId, sessionId };
      });
      const stay = now.current.filter((chat) => wanted.some(({ sessionKey }) => sessionKey === chat.sessionKey));
      const next = wanted.find((chat) => !stay.includes(chat));
      const step = next === undefined ? stay : [...stay, next];
      callOff = sameChats(step, now.current)
        ? null
        : onceQuiet(() => {
            startTransition(() => setChats(step));
            callOff = onceQuiet(look);
          });
    };
    look();
    const stop = onLikelyChats(look);
    return () => {
      stop();
      callOff?.();
    };
  }, [opened]);
  return chats;
}
