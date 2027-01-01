/** A question whose answer waits in the chat box, not sent yet (gx-chat-core `questions/box_answers.rs`; desktop `inline_answers.rs`). */

/** What such a question says. Desktop: `IN_CHAT_BOX` in question_form.rs. */
export const IN_CHAT_BOX = 'In the chat box, not sent yet';

/** The answer the words after a question's pill open with ("Left, but smaller" is Left), the longest when several do. */
export function inBoxChoice(labels: readonly string[], words: string): number | null {
  let found: number | null = null;
  labels.forEach((label, index) => {
    if (label.length === 0 || !words.startsWith(label)) return;
    if (/^[\p{L}\p{N}]/u.test(words.slice(label.length))) return;
    if (found === null || label.length > (labels[found] ?? '').length) found = index;
  });
  return found;
}
