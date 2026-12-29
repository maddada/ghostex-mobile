/**
 * What a change of a list's rows means for the empty room below its last one (session-list.tsx `useSteadyEnd`). Free of
 * React Native, so it loads in a plain `bun test`.
 *
 * `hold`: something in view was closed, so rows left right below a row that stays where it is. `keep`: nothing left.
 * `release`: anything else, such as a search, a filter or Collapse All; its rows may all stand above what the screen
 * shows, so the list moves to its new end by itself.
 */
export function roomAfter(
  before: readonly string[],
  after: readonly string[],
  inView: ReadonlySet<string>,
): 'hold' | 'keep' | 'release' {
  const least = Math.min(before.length, after.length);
  let above = 0;
  while (above < least && before[above] === after[above]) above++;
  let below = 0;
  while (below < least - above && before[before.length - 1 - below] === after[after.length - 1 - below]) below++;
  if (above + below < least) {
    // Chats that only change places, as busy ones often do, leave the list as high as it was.
    const known = new Set(before);
    return before.length === after.length && after.every((key) => known.has(key)) ? 'keep' : 'release';
  }
  if (after.length >= before.length) return 'keep';
  return above > 0 && inView.has(after[above - 1]!) ? 'hold' : 'release';
}
