/** How a part closes that the list around it is scrolled into (`FoldBox.tsx`). Free of React Native, for `bun test`. */

export type FoldView = {
  /** How much of it is scrolled away, under the title that stands at the list's top. */
  hidden: number;
  /** How far down it the list shows, from its own top. */
  seen: number;
  /** How high the rest under its title may still be: what the list shows there, less what follows the part. */
  spare: number;
  /** Where the list is scrolled to once the part is closed and its title stands where it stood. */
  top: number;
};

/**
 * Where its lower edge goes: to the title over it, where everything that shows of it is gone. With too little after it
 * to fill the list, the list comes down by what is missing, and so the edge goes on by as much.
 */
export function foldTarget(view: FoldView, least: number): number {
  return Math.max(least, view.hidden - Math.max(0, view.spare));
}

/** The rows the screen can show of a part while it opens; the others come once it rests. */
export function firstRows<Row>(rows: readonly Row[], whole: boolean): readonly Row[] {
  return whole || rows.length <= FIRST_ROWS ? rows : rows.slice(0, FIRST_ROWS);
}
/** More rows than the Inbox's highest list has room for (WorkCards.tsx `DOCK_MAX_HEIGHT`). */
const FIRST_ROWS = 14;
