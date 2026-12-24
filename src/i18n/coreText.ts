/**
 * A sentence the chat core finished in English, in the app's language: its own words, or the words with a name or a
 * number already in them (`PLACES`). One that is not in `core-strings.json` shows as it came.
 * SEE-ALSO: packages/gx-chat-core/src/composer/delivery_words.rs (the words), packages/i18n/src/sent.rs (the computer's).
 */
import { t } from './index';

/** The listed sentences with something filled in. */
const PLACES = [
  '{computer} was offline for a day.',
  '{count} messages are already waiting. Wait for some to go out, or remove one.',
];

export function coreText(text: string): string {
  const own = t(text);
  if (own !== text) return own;
  for (const sentence of PLACES) {
    const [place] = /\{\w+\}/u.exec(sentence)!;
    const [before, after] = sentence.split(place) as [string, string];
    if (text.length > before.length + after.length && text.startsWith(before) && text.endsWith(after)) {
      const filled = text.slice(before.length, text.length - after.length);
      return t(sentence).replace(place, () => filled);
    }
  }
  return text;
}
