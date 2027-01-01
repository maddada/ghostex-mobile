/**
 * How long ago a Chat Resources row was asked: "now" under a minute, "4m", "23h", "6d",
 * "7w", then "1y", never more than three characters. Elapsed time like the core's `age_label`
 * (packages/gx-chat-core/src/transcript/message_time.rs; the user's words are there), so the list can
 * recompute it as the clock moves. A row with no stamp keeps the core's own `age`.
 */
import { InboxCopy } from '../../../copy';
import type { QuestionListRow } from '../../rust/document';

export function ageLabel(nowMs: number, atMs: number): string {
  const minutes = Math.floor(Math.max(0, nowMs - atMs) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  if (minutes < 10_080) return `${Math.floor(minutes / 1440)}d`;
  if (minutes < 525_600) return `${Math.floor(minutes / 10_080)}w`;
  return `${Math.floor(minutes / 525_600)}y`;
}

export function rowAge(row: Pick<QuestionListRow, 'atMs' | 'age'>, nowMs: number): string {
  return typeof row.atMs === 'number' ? ageLabel(nowMs, row.atMs) : (row.age ?? '');
}

/**
 * The chat core's own `age` in at most three characters: "30h" reads "1d", "63d" reads "9w". The core inside an
 * installed app stays until the next store build, and one from before 15.1 still sends the long ones. Every other
 * wording stays as it is ("back in 30h" on a snoozed row, "now", none).
 */
export function shortAge(age: string): string {
  const [, count, unit] = /^(\d+)([hd])$/.exec(age) ?? [];
  return count === undefined ? age : ageLabel(Number(count) * (unit === 'h' ? 3_600_000 : 86_400_000), 0);
}

/**
 * The time of an Inbox row, always how long ago (the user: "never show the time here like you show 12:01 AM, always say
 * 30m 1h etc"). A chat core from before 15.1 has a suggestion's count ("2 times") in the time's place, or only the clock
 * time or date it was `sent`; both are worked out from `at`.
 */
export function noteAge(row: Readonly<Record<string, unknown>> | null | undefined, nowMs: number = Date.now()): string {
  const own = typeof row?.age === 'string' ? row.age : '';
  const sent = typeof row?.sent === 'string' ? row.sent : '';
  // That core sends the clock time as the row's `age` too.
  const noTime = own.length > 0 ? own === row?.count || own === sent : sent.length > 0;
  return noTime && typeof row?.at === 'number' ? ageLabel(nowMs, row.at) : shortAge(own || sent);
}

/**
 * The statuses of a form or page that can be put off: one waiting for an answer, and a page that asks
 * nothing (`unread` until it is opened, then `opened`: gx-chat-core `UNREAD_STATUS`, `OPENED_STATUS`).
 */
export const OPEN_STATUSES: ReadonlySet<string> = new Set(['waiting', 'unread', 'opened']);

/**
 * A row's snooze button: on an open form or page (`OPEN_STATUSES`) it opens the Snooze lengths (`action` is `null`),
 * and it brings a snoozed one back (the row's `status`, gx-chat-core `QuestionListRow`), as the question cards'
 * own buttons do; none for any other row. Desktop: `questions_list.rs` `later_action`.
 */
export function laterAction(
  status: string | undefined,
  kind: string,
  id: string,
): {
  label: string;
  glyph: 'clock' | 'arrow-back-up';
  action: { type: 'questionForLater'; id: string; later: boolean } | null;
} | null {
  if (kind === 'chart') return null;
  if (status !== undefined && OPEN_STATUSES.has(status)) {
    return { label: InboxCopy.snooze, glyph: 'clock', action: null };
  }
  if (status === 'later') {
    return { label: InboxCopy.bringBack, glyph: 'arrow-back-up', action: { type: 'questionForLater', id, later: false } };
  }
  return null;
}

/**
 * The X a snoozed row offers beside Bring back: removes the question without answering it
 * (`questionRemove`, gx-chat-core `questions/later.rs`). Only a snoozed form or page gets it.
 * Desktop: `questions_list.rs` `remove_action`.
 */
export function removeAction(
  status: string | undefined,
  kind: string,
  id: string,
): { label: string; glyph: 'x'; action: { type: 'questionRemove'; id: string } } | null {
  if (status !== 'later' || kind === 'chart') return null;
  return { label: 'Remove without answering', glyph: 'x', action: { type: 'questionRemove', id } };
}

/** The word a row carries before its age: `snoozed` on a snoozed one (the document's `snoozedWords`), "Seen" (a page that only waited to be seen,
 * done with: gx-chat-core `SEEN_STATUS`) or "Canceled" (desktop `status_label`). */
export function statusLabel(status: string | undefined, snoozed: string | undefined): string | null {
  if (status === 'later') return snoozed ?? InboxCopy.snoozedMark;
  if (status === 'seen') return 'Seen';
  if (status === 'canceled') return 'Canceled';
  return null;
}
