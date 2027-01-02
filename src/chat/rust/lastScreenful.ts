/** Asks a computer for no more of a chat than its last screenful, over the connection that is there. */

import type { RustChatTarget } from './host';
import { chatMachineLink } from './machine-link';
import type { RpcAnswer } from './transport';

/**
 * CDXC:SessionChat 2027-01-01 WHY: by turns a long turn comes as its question, its answer and what its folded line says,
 * 1 to 7 KB packed, and the rows are the opened chat's. The last forty messages are 11 KB and more, and begin in the middle
 * of such a turn, which then shows as a shorter one. Every server since 14.0 reads by turns.
 */
const PAGE_MESSAGES = 12;
/** Long turns come one to a page: then up to three pages, or until there are so many messages. */
const PAGES = 3;
const ENOUGH = 6;
/** For a chat at work, whose state only the usual read tells, and one that can't be read by turns. */
const MESSAGES = 40;
const GIVE_UP_MS = 8_000;

type Page = { messages: unknown[]; hasMore?: unknown; beforeOffset?: unknown };

const pageOf = (answer: RpcAnswer | null): Page | null => {
  const page = answer?.result as Page | null | undefined;
  return Array.isArray(page?.messages) ? page : null;
};

/** `read`: what a chat's first read asks. Null when no answer came, or `signal` called it off. */
export async function lastScreenful(
  machine: RustChatTarget['machine'],
  read: Record<string, unknown>,
  working: boolean,
  signal: AbortSignal,
): Promise<RpcAnswer | null> {
  const ask = async (more: Record<string, unknown>): Promise<RpcAnswer | null> => {
    const params = { ...read, ...more };
    const answer = await chatMachineLink(machine).passiveRequest('readSessionChat', params, GIVE_UP_MS, signal);
    return answer.kind === 'answered' && !signal.aborted ? answer.answer : null;
  };
  const whole = (): Promise<RpcAnswer | null> => ask({ limit: MESSAGES });
  if (working) return whole();
  const byTurns = { limit: PAGE_MESSAGES, historyMode: 'turns' };
  const newest = await ask(byTurns);
  if (newest === null) return null;
  let first = pageOf(newest);
  // Nobody wrote in it yet, or its words are kept in another way.
  if (first === null || first.messages.length === 0) return whole();
  let messages = first.messages;
  for (let pages = 1; pages < PAGES && messages.length < ENOUGH; pages += 1) {
    if (first.hasMore !== true || typeof first.beforeOffset !== 'number') break;
    const earlier = pageOf(await ask({ ...byTurns, beforeOffset: first.beforeOffset }));
    if (signal.aborted) return null;
    // What came already is a good deal better than nothing.
    if (earlier === null || earlier.messages.length === 0) break;
    first = earlier;
    messages = [...earlier.messages, ...messages];
  }
  const { hasMore, beforeOffset } = first;
  return { error: null, result: { ...(newest.result as Page), hasMore, beforeOffset, messages } };
}
