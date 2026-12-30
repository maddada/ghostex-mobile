/**
 * A suggestion's rating, P0 to P3: its place in every list of suggestions, and its words (`RatingMark.tsx` draws it). The
 * user's words and what each level means are in the main repo's packages/gx-protocol/src/suggestion_ratings.rs, which
 * sorts the same way.
 */
import { InboxCopy } from '../copy';
import type { InboxItem } from './list';

export type Rating = 'p0' | 'p1' | 'p2' | 'p3';

/** One without a rating (an older Ghostex) stands before P3. */
const ORDER = ['p0', 'p1', 'p2', '', 'p3'];

const rank = (rating: string): number => {
  const at = ORDER.indexOf(rating);
  return at < 0 ? ORDER.indexOf('') : at;
};

/** By rating, and the newest first inside each. */
export const bySuggestionRating = (left: InboxItem, right: InboxItem): number =>
  rank(left.rating) - rank(right.rating) || (right.at ?? 0) - (left.at ?? 0);

/** One of the four, or null for one without. */
export const ratingOf = (rating: unknown): Rating | null =>
  typeof rating === 'string' && rating.length > 0 && ORDER.includes(rating) ? (rating as Rating) : null;

/** "P1, high: …" in this phone's own words, whatever version the computer has; empty for one without. */
export function ratingWords(rating: unknown): string {
  const known = ratingOf(rating);
  return known === null ? '' : InboxCopy.ratings[known];
}

/** Catch up's line about an item ("P1 · Bug suggestion from Cakes") without the rating, which has its mark beside it. */
export const withoutRating = (rating: unknown, line: string): string =>
  ratingOf(rating) === null ? line : line.replace(/^P[0-3] · /u, '');

/** How often a suggestion came up, as its row says it: "x3 +1". One from a computer with an older Ghostex reads "3 times +1". */
export const repeats = (count: string): string => count.replace(/(\d+) times/u, 'x$1');

/** What `repeats` means, in whole words; empty for a suggestion that came up once. */
export const repeatWords = (count: string): string =>
  repeats(count)
    .split(' ')
    .filter((part) => part.length > 0)
    .map((part) => (part.startsWith('+') ? InboxCopy.related : InboxCopy.repeated).replace('{count}', part.slice(1)))
    .join(', ');

/** `item` as it is once the user chose `rating`. */
export const withRating = (item: InboxItem, rating: string): InboxItem => ({
  ...item,
  rating,
  ratings: item.ratings.map((choice) => ({ ...choice, checked: choice.id === rating })),
});
