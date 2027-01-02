/**
 * What changed in a chat's document (`DocumentPatch` in document.ts), as the chat core names it
 * (`packages/gx-chat-json/src/document_changes.rs` in the main repo, which says why it goes down to single rows).
 */

import type { Json } from './document';

export type DocumentChange =
  | { to: Json }
  | { keys: { [key: string]: DocumentChange }; gone: string[] }
  /** Rows it had (`[from, count]`), a row it had, changed (`[at, change]`), and a new row (`[value]`), in order. */
  | { list: ([from: number, count: number] | [at: number, change: DocumentChange] | [value: Json])[] };

/** `was` with `change`: new objects where something changed, the ones it had everywhere else. */
export function changed(was: unknown, change: DocumentChange): unknown {
  if ('to' in change) return change.to;
  if ('list' in change) {
    const rows = was as unknown[];
    const next: unknown[] = [];
    for (const part of change.list) {
      if (part.length === 1) next.push(part[0]);
      else if (typeof part[1] === 'number') for (let at = part[0]; at < part[0] + part[1]; at += 1) next.push(rows[at]);
      else next.push(changed(rows[part[0]], part[1]));
    }
    return next;
  }
  const next = { ...(was as { [key: string]: unknown }) };
  for (const key of Object.keys(change.keys)) next[key] = changed(next[key], change.keys[key]!);
  for (const key of change.gone) delete next[key];
  return next;
}

/**
 * `is`, a whole document the core sent, with everything in it that is like in `was` being the object of `was`; `was`
 * itself when nothing differs. Writes into `is`, which has to be the caller's own.
 *
 * CDXC:SessionChat 2027-01-01 WHY: a core that sends no `DocumentChange` sends the whole document for every change. Each
 * of its parts was a new object, so the Inbox and every row of the chat were drawn again for each message sent: a third
 * of a second on a phone before the message showed.
 */
export function keeping<T>(was: unknown, is: T): T {
  if (Object.is(was, is) || typeof was !== 'object' || typeof is !== 'object' || was === null || is === null) return is;
  if (Array.isArray(was) || Array.isArray(is)) {
    if (!Array.isArray(was) || !Array.isArray(is)) return is;
    let same = was.length === is.length;
    // Rows that came or went move the ones after them: those are found again from the end.
    let moved = 0;
    for (let at = 0; at < is.length; at += 1) {
      is[at] = keeping(was[at + moved], is[at]);
      if (Object.is(was[at + moved], is[at])) continue;
      same = false;
      if (moved !== 0 || was.length === is.length) continue;
      moved = was.length - is.length;
      is[at] = keeping(was[at + moved], is[at]);
    }
    return same ? (was as T) : is;
  }
  const before = was as { [key: string]: unknown };
  const now = is as { [key: string]: unknown };
  const keys = Object.keys(now);
  let same = keys.length === Object.keys(before).length;
  for (const key of keys) {
    now[key] = keeping(before[key], now[key]);
    if (!Object.is(before[key], now[key]) || !(key in before)) same = false;
  }
  return same ? (was as T) : is;
}
