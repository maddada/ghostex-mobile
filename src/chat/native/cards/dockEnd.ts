/**
 * Where a list with sticky titles ends (`StickyDockScroll` in DockStick.tsx).
 *
 * CDXC:Inbox 2026-12-31 DECISION: User, of the phone's Inbox at its end, where the folded titles below had pushed
 * "Review" half out: "see how it's cutting off review when I scroll", "When I reach the bottom in this case, I think we
 * need to fix it so it doesn't keep scrolling me." So the list never ends with a title half pushed out: it gets just the
 * room for the next title to reach the top, and there is nothing to scroll past that.
 */

/** A sticky title's place in the list's content. */
export type StickyTitle = { readonly top: number; readonly height: number };

/** Layouts come rounded to the screen's pixels. */
const ROUNDING = 0.5;

/** The room to add under a list `content` tall, seen through `viewport`, whose titles are in order. */
export function roomAtEnd(viewport: number, content: number, titles: readonly StickyTitle[]): number {
  const end = content - viewport;
  if (end <= 0) return 0;
  for (let index = 1; index < titles.length; index++) {
    const next = titles[index]!.top;
    const pushedFrom = next - titles[index - 1]!.height;
    if (end > pushedFrom + ROUNDING && end < next - ROUNDING) return next - end;
  }
  return 0;
}

/**
 * Where a list goes whose rows just changed, or null to stay. Folding a long group shortens the list first, so it ends
 * up at its last row, and the room above is added under it afterwards: a list that stands there goes on into the room.
 */
export function restAtEnd(
  viewport: number,
  content: number,
  titles: readonly StickyTitle[],
  offset: number,
): number | null {
  const room = roomAtEnd(viewport, content, titles);
  return room > 0 && offset > content - viewport - 1 ? content - viewport + room : null;
}
