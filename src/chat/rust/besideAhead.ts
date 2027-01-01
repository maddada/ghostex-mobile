/**
 * Whether the chat of a tab beside the open one may be loaded before anybody goes there (`chat/native/WarmChats.tsx`).
 *
 * CDXC:SessionChat 2027-01-01 WHY: it loads as a whole chat, 54 to 151 KB packed in real ones, two of them as soon as the
 * open one is there. On a slow line that is 2 to 6 seconds at 400 kbit/s in which a message waits behind them. So none
 * loads ahead over a line known to be slow, and a line nothing is known of is tried first, which takes a good one less
 * than half a second.
 */

import { isDemoMachineId } from '../../demo/identity';
import { runningRustChatHost, type RustChatTarget } from './host';
import { lineRestsFor, lineStands, tryLine } from './lineSpeed';
import { somebodyWaits } from './readAhead';

/** So long no finger was on the screen before a line nothing is known of is tried, and one that was slow before. */
const QUIET_MS = 400;
const SLOW_QUIET_MS = 2_500;
/** A try that proved nothing, as something else was asked meanwhile, is made again after this long. */
const AGAIN_MS = 2_000;
const againAt = new Map<string, number>();

/** Costs the line nothing: the chat runs already, or has no computer. */
const free = (target: RustChatTarget): boolean =>
  isDemoMachineId(target.machine.id) || runningRustChatHost(target) !== null;

/** For a swipe that begins now, which waits for no try. */
export function besideLoadsInSwipe(target: RustChatTarget): boolean {
  return free(target) || lineStands(target.machine.id) !== 'slow';
}

/** For a chat nobody goes to yet. Where that isn't known, it has the line tried once nobody waits for anything. */
export function besideMayLoad(target: RustChatTarget): boolean {
  if (free(target)) return true;
  const { id } = target.machine;
  const stands = lineStands(id);
  if (stands === 'fine') return true;
  const quietMs = stands === 'slow' ? SLOW_QUIET_MS : QUIET_MS;
  const waited = (): boolean => somebodyWaits(quietMs);
  if (lineRestsFor(id, Date.now()) > 0 || Date.now() < (againAt.get(id) ?? 0) || waited()) return false;
  void tryLine(target, waited).then(() => {
    if (lineStands(id) === 'untried') againAt.set(id, Date.now() + AGAIN_MS);
  });
  return false;
}
