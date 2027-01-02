/**
 * Which of a card's buttons its row has room for (`ActionRow.tsx`).
 *
 * `order` is the buttons by their use, the main one first. All of them when they fit; else as many as fit, in that
 * order, beside the three dots, which are `dots` wide. The main one always shows, however narrow the row.
 */
export function fittingActions(
  order: readonly string[],
  widths: Readonly<Record<string, number>>,
  room: number,
  gap: number,
  dots: number,
): string[] {
  const width = (key: string) => widths[key] ?? 0;
  const all = order.reduce((sum, key) => sum + width(key), 0) + gap * Math.max(0, order.length - 1);
  if (all <= room) return [...order];
  const [main, ...others] = order;
  if (main === undefined) return [];
  const shown = [main];
  let used = width(main) + gap + dots;
  for (const key of others) {
    used += gap + width(key);
    // The next one may be narrower, but one further down never shows before one that is used more.
    if (used > room) break;
    shown.push(key);
  }
  return shown;
}
