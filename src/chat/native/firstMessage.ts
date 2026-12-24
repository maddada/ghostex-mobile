/**
 * Hands what was typed before a chat existed (`startingChats.ts`) to that chat: into its box, and sent when Send was
 * tapped. The chat's host is held here meanwhile, so the message goes whether or not its screen is open.
 */

import { acquireRustChatHost } from '../rust/host';
import type { RustChatTarget } from '../rust/host';

/** How long the chat may take to be ready for text. */
const READY_WAIT_MS = 60_000;
/** Kept open after the hand-over, so the draft or the message reaches the computer with no screen on the chat. */
const SETTLE_MS = 20_000;

/** `onLate` is told when the chat was not ready in time, so the text can be offered again. */
export function handOverFirstMessage(
  target: RustChatTarget,
  { text, send }: { text: string; send: boolean },
  onLate: () => void,
): void {
  const { host, release } = acquireRustChatHost(target);
  let done = false;
  const finish = (): void => {
    done = true;
    clearTimeout(late);
    unsubscribe();
  };
  const attempt = (): void => {
    const composer = host.getState()?.composer;
    if (done || composer?.ready !== true) return;
    finish();
    // Typed in the chat's own box since it opened: that stays, under what came first.
    const typed = composer.text.trim().length > 0 ? `${text}\n\n${composer.text}` : text;
    host.composerInput.replace(typed);
    if (send) host.composerInput.submit('send');
    setTimeout(release, SETTLE_MS);
  };
  const unsubscribe = host.subscribe(attempt);
  const late = setTimeout(() => {
    finish();
    release();
    onLate();
  }, READY_WAIT_MS);
  attempt();
}
