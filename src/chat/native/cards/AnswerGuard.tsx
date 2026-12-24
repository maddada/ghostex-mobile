/**
 * Keeps an answer with the card it was pressed on: it goes out only when the same card with the same answers was in
 * sight from touch-down to lift, and had been in sight for `ANSWER_ARM_MS` at the lift. Every card that answers an
 * approval or a question uses it.
 *
 * A card that is replaced in place keeps its buttons mounted, so a finger that landed on one card's Deny would lift on
 * the next card's answer. Locking the buttons is not enough: React Native calls `onPress` at the lift even for a button
 * disabled under the finger. So the buttons take `key`, which mounts new ones for another card or list and ends the
 * press with the old ones, and send through `press`, which waits for a tap meant for what was there before. Only the
 * buttons take the key, not their card: a remounted card would drop the keyboard and what is typed in it.
 *
 * A chat behind its terminal, another tab or another screen stays mounted, and so do its cards: `key` ends a press there
 * too. The app in the background and a sheet over the chat only start the wait again (`uncoveredClock.ts`): the system
 * ends a press itself, and new buttons would move a screen reader away from the one it was on. What stands in an open
 * sheet of the chat is in sight for as long as that sheet is open, also over another chat or screen.
 */

import { useContext, useEffect, useRef } from 'react';

import { uncoveredSince } from '../../../app/uncoveredClock';
import { ChatInViewContext } from '../chatShown';

/** How long a card's answers stand in sight before they take a tap (desktop `approval_armed`). */
const ANSWER_ARM_MS = 400;

export type AnswerGuard = {
  /** The card, its answers and whether they are in sight, for the `key` of every button that answers it. */
  key: string;
  /** The card and its answers alone, for what the reader set on it, which stays while the chat is out of sight. */
  asked: string;
  /** Whether the answers have been in sight long enough to take a tap. */
  armed: () => boolean;
  /** `send` as a button's `onPress`: nothing goes out before the answers are armed. */
  press: (send: () => void) => () => void;
};

/** The guard of a button while it answers nothing, where an answer can stand the next moment (Review's Open, Approve). */
export const AT_ONCE: AnswerGuard = { key: 'at once', asked: '', armed: () => true, press: (send) => send };

/**
 * The guard of `card` (what tells it from the next one) and its `answers`, their words in order. Give both without
 * Broadcast mode's masks (`realStr`). `inSight`: whether the reader sees the card, for one that stands in no chat.
 */
export function useAnswerGuard(card: string, answers: string[], inSight?: boolean): AnswerGuard {
  const chatInView = useContext(ChatInViewContext);
  const seen = inSight ?? chatInView;
  const asked = JSON.stringify([card, answers]);
  const key = `${seen}:${asked}`;
  // An elapsed-time clock, so a change of the device's clock does not lock the answers.
  const shown = useRef({ key: '', at: 0 });
  useEffect(() => {
    shown.current = { key, at: performance.now() };
  }, [key]);
  const armed = () =>
    seen &&
    shown.current.key === key &&
    performance.now() - Math.max(shown.current.at, uncoveredSince()) >= ANSWER_ARM_MS;
  return {
    key,
    asked,
    armed,
    press: (send) => () => {
      if (armed()) send();
    },
  };
}
