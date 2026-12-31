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
