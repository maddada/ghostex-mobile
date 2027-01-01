/** The two answers of a suggestion in both Catch ups that put it in the queue: Comment + queue and Queue it, each its icon beside its words. */

/**
 * A suggestion's `answers` with its Comment + queue among them (`comment`, where it takes one): left of Queue it, the
 * main one, as on the suggestion's card. The desktop's is `in_card_order` (packages/gx-chat-core/src/extras/suggestion_queue.rs,
 * with the user's 2026-12-30 decision).
 */
export function inCardOrder<T>(answers: T[], comment: T | null, queues: (answer: T) => boolean): T[] {
  if (comment === null) return answers;
  const main = answers.findIndex(queues);
  const at = main < 0 ? answers.length : main;
  return [...answers.slice(0, at), comment, ...answers.slice(at)];
}

/** The sides of the page and the gap between two answers, then a button's own sides, its icon and the gap after it. */
const OUTSIDE = 16 * 2 + 8;
const INSIDE = 8 * 2 + 20 + 6;
/** A letter of an answer at the usual text size, about. */
const LETTER = 7.8;

/** How many of the two share a line: both when each has room for its words on one line, else one, so the words always stay. */
export function queueAnswersPerLine(labels: string[], width: number, fontScale: number): number {
  const room = (width - OUTSIDE) / 2 - INSIDE;
  return labels.length === 2 && labels.every((label) => label.length * LETTER * fontScale <= room) ? 2 : 1;
}
