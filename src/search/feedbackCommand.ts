/**
 * Send Bug / Feedback in the search: one command, found however someone says it.
 *
 * CDXC:Sessions 2026-12-28 DECISION:
 * User: "also pelase add Send Bug / Feedback with AI to the actions in cmd + k. add it in multiple ways (like report a bug with ai also)". It is one row that goes by the name closest to what is typed, never two rows for the same screen. Words that clearly ask for it (`asksForFeedback`: "feedback", "send bug", "something is broken") put it on top, above a chat named so too; one ordinary word such as "bug" or "support" does not.
 * SEE-ALSO: packages/gx-core/src/quick_access/feedback_command.rs in the main repo (the same words), src/screens/FeedbackScreen.tsx.
 */

import { FeedbackCopy } from '../copy';
import { searchTerms } from './match';

/** What finds the row beside its name. */
export const FEEDBACK_SEARCH_TEXT =
  'send bug / feedback with ai report a bug with ai bug report problem issue something is broken not working support contact suggest a feature request idea';

/**
 * What someone sends or reports: with `send` or `report` it asks for the command. One of these alone doesn't, because
 * chats and projects are named so too.
 */
const THINGS = ['bug', 'bugs', 'issue', 'issues', 'problem', 'problems', 'suggestion', 'suggestions'];
/** Both of these together ask for it too, and so does `feedback` alone. */
const ASKING_TOGETHER = [
  ['contact', 'support'],
  ['feature', 'idea'],
  ['feature', 'request'],
  ['feature', 'suggest'],
  ['idea', 'suggest'],
  ['not', 'working'],
  ['broken', 'something'],
];
/**
 * The other words that may stand there. Any word beyond these means something else is looked for ("fix login bug").
 * The lone "s" is the end of "something's".
 */
const BESIDE = [
  'a',
  'ai',
  'an',
  'broken',
  'contact',
  'developer',
  'developers',
  'feature',
  'feedback',
  'ghostex',
  'give',
  'idea',
  'is',
  'my',
  'new',
  'not',
  'report',
  'request',
  's',
  'send',
  'something',
  'suggest',
  'support',
  'team',
  'the',
  'to',
  'with',
  'working',
];
const KNOWN = [...THINGS, ...BESIDE];
/** What the two names are picked by. */
const SEND_WORDS = ['send', 'bug', 'feedback', 'with', 'ai'];
const REPORT_WORDS = [
  'report',
  'a',
  'bug',
  'with',
  'ai',
  'broken',
  'issue',
  'issues',
  'problem',
  'problems',
  'not',
  'working',
];

function wordsOf(query: string): string[] {
  return searchTerms(query)
    .flatMap((term) => term.split(/[^\p{L}\p{N}]+/u))
    .filter((word) => word.length > 0);
}

function sends(words: readonly string[]): boolean {
  return words.includes('send') || words.includes('report');
}

function asked(words: readonly string[]): boolean {
  return (
    words.includes('feedback') ||
    (sends(words) && THINGS.some((thing) => words.includes(thing))) ||
    ASKING_TOGETHER.some((pair) => pair.every((word) => words.includes(word)))
  );
}

/** Whether the typed words clearly ask for this command and for nothing else. */
export function asksForFeedback(query: string): boolean {
  const words = wordsOf(query);
  const last = words[words.length - 1];
  if (last === undefined) return false;
  const before = words.slice(0, -1);
  if (!before.every((word) => KNOWN.includes(word))) return false;
  if (KNOWN.includes(last)) return asked(words);
  // The word still being typed: any start of a known one once they asked, and from its third letter the start of a
  // thing or of "feedback" after send, report or give.
  const starts = (list: readonly string[]): boolean => list.some((word) => word.startsWith(last));
  const begun =
    (sends(before) || before.includes('give')) && last.length >= 3 && (starts(THINGS) || starts(['feedback']));
  return begun || (asked(before) && starts(KNOWN));
}

/** The name that holds more of the typed words. */
export function feedbackTitle(query: string): string {
  const words = wordsOf(query);
  const held = (name: readonly string[]): number =>
    words.filter((typed) => name.some((word) => word.startsWith(typed))).length;
  return held(REPORT_WORDS) > held(SEND_WORDS) ? FeedbackCopy.reportLabel : FeedbackCopy.menuLabel;
}
