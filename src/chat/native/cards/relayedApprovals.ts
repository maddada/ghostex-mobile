/**
 * The relayed approval cards a coordinator's chat document carries (`relayedApprovals`, gx-chat-core
 * `extras/relayed_approvals.rs`), read without React so the transcript, the board and the pill
 * sheet agree on which card goes where. Drawn by `RelayedApprovalCard.tsx`.
 */

import type { ChatDocument } from '../../rust/document';
import { arr, isTrue, obj, str, type JsonRecord } from './json';

/** The relayed cards in the document, open ones first. */
export function relayedCards(document: ChatDocument | null): JsonRecord[] {
  return arr(document?.relayedApprovals)
    .map(obj)
    .filter((card): card is JsonRecord => card !== null && str(card, 'key').length > 0);
}

/**
 * The open card of the thread `sessionId`, which its board row and its Needs you row answer, when it
 * has buttons: a card with none (one from an older computer) leaves the row its Open. OMP's approval left to its
 * terminal has one, Open terminal.
 */
export function openRelayedCardForThread(document: ChatDocument | null, sessionId: string): JsonRecord | null {
  if (sessionId.length === 0) return null;
  return (
    relayedCards(document).find(
      (card) => isTrue(card, 'open') && str(card, 'sessionId') === sessionId && arr(card.choices).length > 0,
    ) ?? null
  );
}

/** Each card by the report row it is drawn under (`anchorId`), open or ended. */
export function relayedByReport(document: ChatDocument | null): { [messageId: string]: JsonRecord } {
  const byReport: { [messageId: string]: JsonRecord } = {};
  for (const card of relayedCards(document)) {
    const anchor = str(card, 'anchorId');
    if (anchor.length === 0 || byReport[anchor] !== undefined) continue;
    // The answer given here just before it rides along, drawn above it (`relayedAnsweredBefore`).
    const before = relayedAnsweredBefore(document, card);
    byReport[anchor] = before === null ? card : { ...card, answeredBeforeCard: before };
  }
  return byReport;
}

/**
 * The line of the card the user answered here just before `card`, when the same thread asked again
 * (gx-chat-core relayed_approvals.rs `mark_answered_before`), so the answer stays drawn above the new
 * request instead of the new card taking its place looking the same. The desktop's
 * `relayed_answered_before`.
 */
export function relayedAnsweredBefore(document: ChatDocument | null, card: JsonRecord): JsonRecord | null {
  const before = str(card, 'answeredBefore');
  if (before.length === 0) return null;
  return relayedCards(document).find((other) => str(other, 'key') === before && !isTrue(other, 'open')) ?? null;
}

/**
 * The Approvals sheet's detail under its title: how many threads wait for the user, in the desktop
 * menu's words (`relayed_approval.rs`, "1 thread waiting for you").
 */
export function approvalsWaitingLine(document: ChatDocument | null): string {
  const count = relayedCards(document).filter((card) => isTrue(card, 'open')).length;
  return `${count} ${count === 1 ? 'thread' : 'threads'} waiting for you`;
}
