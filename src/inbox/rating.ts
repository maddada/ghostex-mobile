/**
 * A suggestion's rating, P0 to P3: its place in every list of suggestions, and the word before its row's time. The
 * user's words and what each level means are in the main repo's packages/gx-protocol/src/suggestion_ratings.rs, which
 * sorts the same way.
 */
import type { InboxItem } from './list';

/** One without a rating (an older Ghostex) stands before P3. */
const ORDER = ['p0', 'p1', 'p2', '', 'p3'];

const rank = (rating: string): number => {
  const at = ORDER.indexOf(rating);
  return at < 0 ? ORDER.indexOf('') : at;
};

/** By rating, and the newest first inside each. */
export const bySuggestionRating = (left: InboxItem, right: InboxItem): number =>
  rank(left.rating) - rank(right.rating) || (right.at ?? 0) - (left.at ?? 0);

/** "P1", or empty for one without; `first` for the one that stands out. */
export function ratingMark(rating: unknown): { word: string; first: boolean } {
  const known = typeof rating === 'string' && rating.length > 0 && ORDER.includes(rating);
  return known ? { word: rating.toUpperCase(), first: rating === 'p0' } : { word: '', first: false };
}

/** `item` as it is once the user chose `rating`. */
export const withRating = (item: InboxItem, rating: string): InboxItem => ({
  ...item,
  rating,
  ratings: item.ratings.map((choice) => ({ ...choice, checked: choice.id === rating })),
});
