/**
 * When a question that is open makes the app look whether its connection still lives.
 *
 * CDXC:RemoteMachines 2027-01-01 WHY: it looked once, a second after the question, and a sign of life in that second
 * used the look up. In the lab the answer to an earlier check came 0.1 s after a question and the line fell silent
 * 0.6 s later: nothing looked any more for 2.6 s, and for 16 s where the chat's rows were the question. So a look is
 * due again each time the line brought something and then stands still. While bytes come in there is no second one: on
 * a slow line an answer may wait behind another one for seconds, and a check would only wait there too.
 */

import { GhostexNative } from '../../../modules/ghostex-native/src';

/** So long a question goes unanswered, and the line brings nothing, before the connection is looked at. */
export const SILENT_MS = 1_000;
const LOOK_MS = 250;
/** Less than this is the answer to a check. It shows that the line lives, not that it brings what was asked for. */
const ROWS_BYTES = 1_024;
/** From then on the watch over all connections is enough (`stallWatch.ts`). */
const MOST_MS = 20_000;

/**
 * Calls `suspect` when the line falls silent while the question is open. `heardAt`: when anything last came back.
 * `counts`: whether a look still means anything. Returns how to stop. Without `linkStats` it looks once, as it did.
 */
export function lookWhenSilent(
  machineId: string,
  { heardAt, counts, suspect }: { heardAt: () => number; counts: () => boolean; suspect: () => void },
): () => void {
  const askedAt = Date.now();
  let over = false;
  let asking = false;
  /** A look is due once the line stands still. */
  let due = true;
  let grown: { bytes: number; at: number } | null = null;

  const measure = async (): Promise<void> => {
    if (asking) return;
    asking = true;
    const bytes = (await GhostexNative.linkStats?.(machineId).catch(() => null))?.bytesIn;
    asking = false;
    if (typeof bytes !== 'number') return;
    if (grown === null) grown = { bytes, at: askedAt };
    else if (bytes < grown.bytes || bytes - grown.bytes >= ROWS_BYTES) {
      grown = { bytes, at: Date.now() };
      due = true;
    } else if (Date.now() - grown.at >= SILENT_MS) {
      // The answers to checks don't add up to rows.
      grown.bytes = bytes;
    }
  };
  const look = (): void => {
    const now = Date.now();
    if (over || !counts() || now - askedAt > MOST_MS) return;
    const first = now - askedAt < SILENT_MS + LOOK_MS;
    if (due && now - Math.max(askedAt, heardAt(), first ? 0 : (grown?.at ?? 0)) >= SILENT_MS) {
      due = false;
      suspect();
    }
    if (GhostexNative.linkStats === undefined) return;
    void measure();
    timer = setTimeout(look, LOOK_MS);
  };
  if (GhostexNative.linkStats !== undefined) void measure();
  let timer = setTimeout(look, SILENT_MS);
  return () => {
    over = true;
    clearTimeout(timer);
  };
}
