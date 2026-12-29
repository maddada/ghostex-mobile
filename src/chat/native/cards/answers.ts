/**
 * What the chat's question card sends into the session's chat core, and the card's fallback words and reconnecting
 * note, shared by the card and by the triage on the Sessions screen, which answers the same card of a session
 * from outside its chat: the same action into the same core builds the same `answerSessionChatPrompt` request. Free of
 * React Native, so `bun test` loads it.
 */

import type { UserAction } from '../../rust/actions';
import { arr, num, obj, type JsonRecord } from './json';

/** The approval card's title when the chat core names none. */
export const APPROVAL_TITLE_FALLBACK = 'Approval request';
/** The approval card's question when it has no command to show and the chat core words none. */
export const APPROVAL_ASK_FALLBACK = 'Allow this tool?';
/** Shown while the card's answer waits for gxserver to come back (gx-chat-core `questions/unreachable_retry.rs`). */
export const RECONNECTING_NOTE = "Reconnecting to Ghostex… your answer goes out as soon as it's back.";

/** Ticked answers with what was written beside them, as an agent reads both (gx-protocol `answer_with_note`). */
export function withNote(picks: readonly string[], note: string): string {
  const picked = picks.join(', ');
  return note.length > 0 ? `${picked}\nNote: ${note}` : picked;
}

/** Both as one text for a computer whose Ghostex keeps no notes (gx-protocol `answer_in_words`). */
export const inWords = (picks: readonly string[], note: string): string => `Picked: ${withNote(picks, note)}`;

/** `withNote` for a chat box the reader goes on writing in: with no note yet, its line is open for it (`answer_to_note`). */
export const withOpenNote = (picks: readonly string[], note: string): string =>
  note.length > 0 ? withNote(picks, note) : `${picks.join(', ')}\nNote: `;

/** Allow (`true`) or Deny on an approval card (desktop `approval.rs`). */
export function approvalAnswer(allow: boolean): UserAction {
  return { type: 'answer', answer: { kind: 'approval', approvalSend: allow ? '1' : '' } };
}

/** A tap on a question's option; a single-select question's last step sends the answers with it. */
export function questionOptionAnswer(index: number): UserAction {
  return { type: 'questionOption', index };
}

/**
 * The rows NoticeCard opens folded, already chosen by the core. Null means the notice uses another presentation:
 * numbered rows, a panel, a picker, pass-through, or a dialog input instead of folded buttons.
 */
export function foldedNoticeChoices(notice: JsonRecord): unknown[] | null {
  const choices = arr(notice.choices);
  const dialog = obj(notice.dialog);
  const presentation = obj(dialog?.presentation);
  if (
    choices.length === 0 ||
    notice.numbered === true ||
    arr(presentation?.blocks).length > 0 ||
    obj(presentation?.picker) !== null ||
    obj(notice.passthrough) !== null ||
    (dialog !== null && Array.isArray(dialog.rows) && dialog.rows.length === 0)
  ) {
    return null;
  }
  const positions = Array.isArray(notice.collapsedChoices) ? notice.collapsedChoices : null;
  return positions !== null
    ? positions.flatMap((position) =>
        typeof position === 'number' && choices[position] !== undefined ? [choices[position]] : [],
      )
    : choices.slice(0, num(notice, 'collapsedChoiceCount') ?? 2);
}
