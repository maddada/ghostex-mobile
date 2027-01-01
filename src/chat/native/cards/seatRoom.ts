/**
 * How wide the four seats of Catch up's bar are, and whether the item's one answer has a place beside the last of them
 * (`CatchUpSeats.tsx`). It only depends on the phone, its text size and its language, never on the card: a seat that
 * moved between two cards would put Approve under a tap meant for Seen. Free of React Native.
 */

import { widestWord, wordsWidth } from '../../../components/common/wordRoom';

export const LABEL_SIZE = 14;
/** No seat is narrower than a thumb needs, the arrow's too. */
export const SEAT_LEAST = 44;
export const SEAT_SIDE = 3;
/** `wordRoom.ts` knows about how wide words are, and the phone's own font can be a little wider: no word breaks inside. */
const FONT_SLACK = 1.1;
/** On both sides of the answer's place. */
export const MAIN_GAP = 8;
/** An answer's place narrower than this is none, and one wider than that gives the rest to the seats. */
const MAIN_LEAST = 70;
const MAIN_MOST = 132;
const MAIN_SIDE = 6;

export type SeatRoom = {
  /** The three seats and the last one. */
  widths: readonly [number, number, number, number];
  /** The answer's place between them, on every card; 0: answers stand over the seats. */
  main: number;
  /** Larger text stops growing here, so four seats stay one row; null while it does not have to. */
  mostScale: number | null;
};

/** `words`: all that each seat can say. Null where not even plain words fit beside each other. */
export function seatRoom(room: number, words: readonly (readonly string[])[], fontScale: number): SeatRoom | null {
  const needs = (textScale: number, whole: boolean) => {
    const scale = textScale * FONT_SLACK;
    return words.map((labels) =>
      Math.max(
        SEAT_LEAST,
        Math.ceil(
          2 * SEAT_SIDE +
            (whole
              ? Math.max(0, ...labels.map((label) => wordsWidth(label, LABEL_SIZE, scale)))
              : widestWord(labels, LABEL_SIZE, scale)),
        ),
      ),
    );
  };
  const sum = (widths: number[]) => widths.reduce((all, width) => all + width, 0);
  const seats = room - MAIN_GAP;
  let scale = Math.max(1, fontScale);
  while (scale > 1 && sum(needs(scale, false)) > seats) scale = Math.max(1, scale - 0.05);
  if (sum(needs(scale, false)) > seats) return null;
  // Whole words on one line each when there is room for that.
  const whole = needs(scale, true);
  const broken = needs(scale, false);
  const spare = (widths: number[]) => seats - MAIN_GAP - sum(widths);
  const beside = [whole, broken].find((widths) => spare(widths) >= MAIN_LEAST * Math.min(scale, 1.3));
  const base = beside ?? (sum(whole) <= seats ? whole : broken);
  const main = beside === undefined ? 0 : Math.min(MAIN_MOST, spare(beside));
  const rest = seats - sum(base) - (main > 0 ? MAIN_GAP + main : 0);
  const [one = 0, two = 0, three = 0, last = 0] = base.map((width) => width + Math.max(0, rest) / words.length);
  return { widths: [one, two, three, last], main, mostScale: scale < fontScale ? scale : null };
}

/** Whether the last seat has room for `label`. */
export function fitsLast(label: string, { widths, mostScale }: SeatRoom, fontScale: number): boolean {
  return widestWord([label], LABEL_SIZE, (mostScale ?? fontScale) * FONT_SLACK) + 2 * SEAT_SIDE <= widths[3];
}

/** Whether an answer's words fit its place, on two lines at the most. */
export function fitsMain(label: string, { main, mostScale }: SeatRoom, fontScale: number): boolean {
  const scale = (mostScale ?? fontScale) * FONT_SLACK;
  const room = main - 2 * MAIN_SIDE;
  return (
    room > 0 && widestWord([label], LABEL_SIZE, scale) <= room && wordsWidth(label, LABEL_SIZE, scale) <= room * 1.7
  );
}
