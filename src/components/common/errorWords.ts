/** What an error card says at once and what waits behind its Details. Free of React Native. */

/** The most an error says under its title before the rest goes behind Details: about three lines. */
const SHOWN_MAX = 180;
/** A session's or conversation's own long number, which helps nobody who reads the card. */
const LONG_ID = /[0-9a-f]{8}-[0-9a-f]{4}-|\b[0-9a-f]{20,}\b/iu;

/**
 * The sentences of `message` to draw under `title`: what the title didn't say yet, without the ones that carry a long
 * number. `more` is the whole message when something was left out, else ''.
 */
export function errorWords(title: string, message: string): { shown: string; more: string } {
  const whole = message.trim();
  const rest = whole.startsWith(title) ? whole.slice(title.length).replace(/^[\s.:,]+/u, '') : whole;
  let shown = '';
  for (const sentence of rest.split(/\n+|(?<=[.!?])\s+/u)) {
    if (LONG_ID.test(sentence)) continue;
    const longer = shown.length > 0 ? `${shown} ${sentence}` : sentence;
    // A first sentence may be longer, but raw output without an end to its sentence is no reading.
    if (longer.length > (shown.length > 0 ? SHOWN_MAX : 2 * SHOWN_MAX)) break;
    shown = longer;
  }
  const said = shown.replace(/\s+/gu, ' ') === rest.replace(/\s+/gu, ' ');
  return { shown: shown.charAt(0).toUpperCase() + shown.slice(1), more: said ? '' : whole };
}
