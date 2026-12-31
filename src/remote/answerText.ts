/** Reads a large HTTP answer piece by piece, so that each piece counts as a sign of life of its connection. */

import { utf8Text } from './inflate';

/** Up to this size the whole answer arrives nearly at once, and the platform's own decoding is quicker. */
const SMALL_BYTES = 64 * 1024;

/**
 * The text of `response`; `came` hears of every piece with its size. The app's `fetch` (Expo's) hands them over as they
 * arrive. Without a body to read (a stand-in, another `fetch`) it is read in one go.
 */
export async function answerText(response: Response, came: (bytes: number) => void): Promise<string> {
  const size = Number(response.headers?.get('content-length') ?? Number.NaN);
  const reader = size <= SMALL_BYTES ? undefined : response.body?.getReader();
  if (reader === undefined) return response.text();
  const pieces: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    pieces.push(value);
    length += value.byteLength;
    came(value.byteLength);
  }
  // A character may be split between two pieces.
  const whole = pieces.length === 1 ? pieces[0]! : new Uint8Array(length);
  let at = 0;
  if (pieces.length !== 1) for (const piece of pieces) whole.set(piece, (at += piece.byteLength) - piece.byteLength);
  return utf8Text(whole, 0, length);
}
