/**
 * A suggestion's Add to Chat: the suggestion goes into its chat's box as a pill, with no sheet in between, to write
 * about it there. Nothing is sent and it stays in the Inbox.
 *
 * CDXC:Inbox 2026-12-31 SEE-ALSO: the user's decision is at `ADD_TO_CHAT` in the main repo's
 * packages/gx-protocol/src/suggestion_types.rs.
 */

/**
 * `[title](regarding:S3) `, as gx-chat-core `answer_pills::pill` writes it; null for an id that is no suggestion's.
 * The full Inbox's items call it `status-note:S3` (gx-chat-core `inbox_statuses::note_key`).
 */
export function suggestionPill(id: string, title: string): string | null {
  const tag = id.replace(/^status-note:/, '');
  if (!/^S\d+$/.test(tag)) return null;
  const name = title.split(/\s+/).filter(Boolean).join(' ').replace(/[[\]]/g, '');
  return `[${name.length > 0 ? name : tag}](regarding:${tag}) `;
}

/** A suggestion's `reply` of a gx-chat-core from before Add to Chat (15.1), with what this one gives. */
export function toChat<Reply extends Record<string, unknown>>(reply: Reply): Reply {
  if (typeof reply.pill === 'string') return { ...reply, toChat: true };
  const send = reply.send as { id?: unknown } | undefined;
  const words = (key: string) => (typeof reply[key] === 'string' ? (reply[key] as string) : '');
  const pill = suggestionPill(typeof send?.id === 'string' ? send.id : '', words('realName') || words('name'));
  return pill === null ? reply : { ...reply, pill, toChat: true };
}
