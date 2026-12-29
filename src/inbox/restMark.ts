/**
 * The mark an Inbox row shows before its time when it waits for a yes: Merge?, Allow? or Secret. Every other row
 * shows its time alone. The same three as the desktop's (gx-chat-core `extras/row_asks.rs`, CDXC:Inbox 2026-12-28,
 * where the user's decision is); whether a row asks to merge is the core's to say (`asksMerge`).
 */

import { InboxCopy } from '../copy';

type Row = { kind?: unknown; waitKind?: unknown; asksMerge?: unknown };

export function restMark(row: Row): string {
  if (row.asksMerge === true) return InboxCopy.asksMerge;
  if (row.kind === 'approval' || row.waitKind === 'approval') return InboxCopy.asksAllow;
  if (row.kind === 'secret' || row.waitKind === 'secret') return InboxCopy.asksSecret;
  return '';
}
