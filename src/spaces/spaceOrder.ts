/**
 * Finding a Space among many and putting them in the user's own order, in the Spaces sheet
 * (components/sessions/SpacesTitle.tsx). The desktop's list does the same (space_row_fit.rs, menu_state.rs).
 */

/** From this many Spaces on, the sheet has its search field and handles; with fewer it stays as it was. */
export const MANY_SPACES = 7;

/** The Spaces a typed text leaves: names one of whose words starts with it first, then names that hold it. */
export function foundSpaces<T extends { name: string }>(spaces: readonly T[], typed: string): readonly T[] {
  const words = typed.toLowerCase().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return spaces;
  const text = words.join(' ');
  const starts = (space: T): boolean => {
    const name = space.name.toLowerCase();
    return name.startsWith(text) || name.split(/\s+/u).some((word) => word.startsWith(text));
  };
  const found = spaces.filter((space) => words.every((word) => space.name.toLowerCase().includes(word)));
  return [...found.filter(starts), ...found.filter((space) => !starts(space))];
}

/** `ids` with `id` moved to `position`, its place in the new list; the same list when it is there already. */
export function movedTo(ids: readonly string[], id: string, position: number): readonly string[] {
  const from = ids.indexOf(id);
  const at = Math.min(Math.max(position, 0), ids.length - 1);
  if (from < 0 || from === at) return ids;
  const rest = ids.filter((held) => held !== id);
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** Where a row let go with its middle at `y` lands: after every other row whose middle is above it. */
export function dropPosition(
  ids: readonly string[],
  id: string,
  y: number,
  rows: ReadonlyMap<string, { y: number; height: number }>,
): number {
  return ids.filter((held) => {
    const row = rows.get(held);
    return held !== id && row !== undefined && row.y + row.height / 2 < y;
  }).length;
}

/** The stored order with the Spaces of `ids` in that order, in the places they held; every other Space stays put. */
export function withOrder(stored: readonly string[], ids: readonly string[]): string[] {
  const known = ids.filter((id) => stored.includes(id));
  const next = known.values();
  return stored.map((id) => (known.includes(id) ? (next.next().value ?? id) : id));
}
