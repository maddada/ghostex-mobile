/** Where a long file, branch, account or project name may go on to its next line. Free of React Native. */

/** An invisible place to break: no letter, no room, and screen readers skip it. */
const BREAK = '\u200b';

/**
 * `name` as it is drawn on several lines: it goes to the next line after a dash, underscore, slash or @, so no word is
 * cut in two and an ending such as `.html` stays with what stands before it. Only for text that can't be selected: a
 * copied name would carry the invisible breaks.
 */
export function nameWithBreaks(name: string): string {
  return name.replace(/([-_/\\@])(?=\S)/g, `$1${BREAK}`);
}
