/**
 * A sentence the computer finished in English, in the app's language: its own words, or the words with a name or a text
 * already in them. What stands at a `{sentence}` is a sentence of its own and is translated too. One that is not listed
 * shows as it came. So far these are a coordinator's Control panel: its changes and why one was refused
 * (server/src/coordinators/control_history.rs and control.rs in the main repo).
 * SEE-ALSO: packages/i18n/src/sent.rs (the computer's whole list and its `tr_sent`), coreText.ts (the chat core's).
 */
import { t } from './index';

const SENT = [
  'Goal added',
  'Goal changed',
  'Goal removed',
  'Instructions added',
  'Instructions changed',
  'Instructions removed',
  'Extra rules changed',
  'Extra rules removed',
  'Extra rules as in Settings again',
  'What every thread is told changed',
  'What every thread is told removed',
  'What every thread is told as in Settings again',
  'Your own playbook changed',
  'Your own playbook removed',
  'Your own playbook as in Settings again',
  'Your own playbook is used',
  "Ghostex's playbook is used",
  'Playbook as in Settings again',
  'Playbook: {sentence} changed',
  'Playbook: {sentence} removed',
  'Playbook: {sentence} as in Settings again',
  'Start & context',
  'Starting threads',
  'Automatic handling',
  'When you wake up',
  'Asking, memory & safety',
  'Rule added: {text}',
  'Rule changed: {text}',
  'Rule removed: {text}',
  'Note added: {text}',
  'Note changed: {text}',
  'Note removed: {text}',
  'Kind of work added: {name}',
  'Kind of work changed: {sentence}',
  'Kind of work removed: {name}',
  '{sentence} now starts with {model}',
  '{sentence} is not used here',
  '{sentence} as in Settings again',
  'Large and complex work',
  'Hard, focused work',
  'Simple work',
  'When usage runs low changed',
  'When usage runs low as in Settings again',
  'Threads on {computer} changed',
  'Threads on {computer} as in Settings again',
  '{sentence} turned on',
  '{sentence} turned off',
  'Work items',
  'Inbox and Live pages',
  'Automatic recovery',
  'Claude cloud subworkers',
  'Follow-up reminders',
  'Check reply length',
  'Keep work in Ghostex threads',
  'Updates in the chat',
  'Continue worker threads after Ghostex closes',
  'Close finished workers',
  'Profile {name} loaded',
  'Everything as in Settings again',
  'Control panel changed',
  'The suggestion changed. Look at it again.',
  'This suggestion is out of date. Dismiss it first.',
  'The coordinator, rules or computers changed. Reload and review the latest settings.',
  'This was already undone, or something changed it since. Look at what it says now.',
  'Check the goal, instructions and opening message lengths. Each memory must be 1–600 characters.',
  'Check empty sections or shorten the profile.',
  'Choose an unused profile name.',
];

/** What stands in `text` at each `{name}` of `sentence`, or null when it is another sentence. */
function filledIn(sentence: string, text: string): Record<string, string> | null {
  const [start, ...places] = sentence.split('{');
  if (places.length === 0 || !text.startsWith(start!)) return null;
  const filled: Record<string, string> = {};
  let rest = text.slice(start!.length);
  for (const [at, place] of places.entries()) {
    const [name, words] = place.split('}') as [string, string];
    const last = at === places.length - 1;
    const end = last ? (rest.endsWith(words) ? rest.length - words.length : -1) : rest.indexOf(words);
    if (end < 1) return null;
    filled[name] = rest.slice(0, end);
    rest = rest.slice(end + words.length);
  }
  return filled;
}

export function sentText(text: string): string {
  if (SENT.includes(text)) return t(text);
  // The longest: "Playbook: {sentence} changed" and not a shorter one that also fits. One that starts with its own words
  // goes first: "{sentence} turned off" also fits a rule someone wrote that ends so.
  const weight = (sentence: string) => (sentence.startsWith('{') ? 0 : 10_000) + sentence.length;
  let best: { sentence: string; filled: Record<string, string> } | null = null;
  for (const sentence of SENT) {
    const filled = filledIn(sentence, text);
    if (filled !== null && (best === null || weight(sentence) > weight(best.sentence))) best = { sentence, filled };
  }
  if (best === null) return text;
  const { sentence, filled } = best;
  return t(sentence).replace(/\{(\w+)\}/gu, (whole, name: string) => {
    const words = filled[name] ?? whole;
    return name === 'sentence' ? sentText(words) : words;
  });
}
