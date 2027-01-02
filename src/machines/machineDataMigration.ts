/**
 * Moves everything the phone saved under a dropped machine id to the machine
 * kept in its place (see `dedupeMachineRecords`).
 *
 * Per-machine data is spread over many AsyncStorage entries: the selected
 * workspace and Web Preview port per machine, the drawer's open folders, the
 * terminal tabs' font sizes and view modes (`<machineId>:<sessionId>`), the
 * chat core's drafts and retained transcripts (`remote-<machineId>:…`) and more.
 * Rather than teach every store a migration, this rewrites the id wherever it
 * appears, in key names and inside values. Machine ids are random UUIDs, so a
 * textual match cannot hit anything else. Where the kept machine already has
 * its own entry, that entry wins and the dropped machine's copy is discarded,
 * except for a chat's unsent text (`draftOf`) and the messages the phone keeps for
 * the computer, which both go (`joinUnsent`). Those go on under the kept machine's pairing (`underPairing`).
 *
 * The planner is pure (`bun test` runs it); `migrateMachineData` applies it.
 */

import type { PairingMarks } from './pairingMark';

export type IdRenames = ReadonlyMap<string, string>;

function renameText(text: string, renames: IdRenames): string {
  let next = text;
  for (const [from, to] of renames) {
    if (next.includes(from)) next = next.split(from).join(to);
  }
  return next;
}

function mentionsAny(text: string, renames: IdRenames): boolean {
  for (const from of renames.keys()) if (text.includes(from)) return true;
  return false;
}

function renameJson(value: unknown, renames: IdRenames): unknown {
  if (typeof value === 'string') return renameText(value, renames);
  if (Array.isArray(value)) return value.map((item) => renameJson(item, renames));
  if (typeof value !== 'object' || value === null) return value;
  const entries = Object.entries(value as Record<string, unknown>);
  const result: Record<string, unknown> = {};
  // Entries already under their final key go first, so the kept machine's own entry wins.
  for (const [key, item] of entries) {
    if (!mentionsAny(key, renames)) result[key] = renameJson(item, renames);
  }
  for (const [key, item] of entries) {
    if (!mentionsAny(key, renames)) continue;
    const renamed = renameText(key, renames);
    if (!(renamed in result)) result[renamed] = renameJson(item, renames);
  }
  return result;
}

/** A stored value with every renamed id rewritten; JSON stays JSON, anything else is plain text. */
export function migrateStoredValue(raw: string, renames: IdRenames): string {
  if (!mentionsAny(raw, renames)) return raw;
  try {
    return JSON.stringify(renameJson(JSON.parse(raw) as unknown, renames));
  } catch {
    return renameText(raw, renames);
  }
}

export type StoragePlan = {
  /** Entries to write (new keys, and rewritten values under unchanged keys). */
  set: [string, string][];
  /** Keys to delete: the dropped machine's entries that moved or lost to the kept machine's own. */
  remove: string[];
};

const DRAFT_PREFIX = 'ghostex.sessionChat.draft.';

/** A saved draft's unsent text and when it was written. A chat keeps an empty record after a send. */
function draftOf(raw: string | null | undefined): { unsent: boolean; at: number } {
  try {
    const record = JSON.parse(raw ?? '') as { w?: number; v: string };
    const draft = JSON.parse(record.v) as { text?: string; submitted?: boolean };
    return { unsent: (draft.text ?? '').trim() !== '' && draft.submitted !== true, at: record.w ?? 0 };
  } catch {
    return { unsent: false, at: 0 };
  }
}

/** Whether the dropped machine's draft replaces the kept one's: unsent text goes before none, then the later one. */
function draftReplaces(dropped: string, kept: string | null | undefined): boolean {
  const [from, to] = [draftOf(dropped), draftOf(kept)];
  return from.unsent && (!to.unsent || from.at > to.at);
}

/** The messages of a chat that are not delivered yet (gx-chat-core `composer/unsend.rs`, `chat/rust/storage.ts`). */
const UNSENT_PREFIX = 'ghostex.sessionChat.unsend.';

/**
 * The two entries are one computer, so a message written under the dropped one's pairing is now one of the kept one's. A
 * message from an earlier pairing of that entry keeps its own, and stays for the person.
 */
function underPairing(raw: string, dropped: string | undefined, kept: string | undefined): string {
  if (dropped === undefined || kept === undefined) return raw;
  try {
    const record = JSON.parse(raw) as { v: string };
    const messages = JSON.parse(record.v) as Record<string, { pairing?: unknown } | null | undefined>[];
    for (const message of messages) {
      for (const way of [message.unsent, message.goes]) if (way?.pairing === dropped) way.pairing = kept;
    }
    return JSON.stringify({ ...record, v: JSON.stringify(messages) });
  } catch {
    return raw;
  }
}

/** Both entries' messages, each once: losing one record loses what the phone keeps for the computer. */
function joinUnsent(dropped: string, kept: string): string {
  try {
    const [from, to] = [dropped, kept].map((raw) => JSON.parse(raw) as { w?: number; v: string });
    const [moved, own] = [from.v, to.v].map((value) => JSON.parse(value) as { id?: unknown }[]);
    const more = moved.filter((message) => !own.some(({ id }) => id === message.id));
    return JSON.stringify({ ...to, w: Math.max(from.w ?? 0, to.w ?? 0), v: JSON.stringify([...more, ...own]) });
  } catch {
    return kept;
  }
}

/**
 * What to change in storage given every `[key, value]` row. `skipKeys` are left
 * untouched (the machine list, which the caller writes itself).
 */
export function planStorageMigration(
  rows: readonly (readonly [string, string | null])[],
  renames: IdRenames,
  skipKeys: ReadonlySet<string> = new Set(),
  marks: PairingMarks = new Map(),
): StoragePlan {
  const plan: StoragePlan = { set: [], remove: [] };
  if (renames.size === 0) return plan;
  const existing = new Map(rows);
  for (const [key, raw] of rows) {
    if (skipKeys.has(key) || raw === null) continue;
    const nextKey = renameText(key, renames);
    const nextValue = migrateStoredValue(raw, renames);
    if (nextKey === key) {
      if (nextValue !== raw) plan.set.push([key, nextValue]);
      continue;
    }
    plan.remove.push(key);
    if (nextKey.startsWith(UNSENT_PREFIX)) {
      const own = existing.get(nextKey);
      const [dropped, kept] = [...renames].find(([from]) => key.includes(from)) ?? ['', ''];
      const moved = underPairing(nextValue, marks.get(dropped), marks.get(kept));
      const joined = own == null ? moved : joinUnsent(moved, own);
      existing.set(nextKey, joined);
      plan.set.push([nextKey, joined]);
      continue;
    }
    if (!existing.has(nextKey) || (nextKey.startsWith(DRAFT_PREFIX) && draftReplaces(raw, existing.get(nextKey)))) {
      plan.set.push([nextKey, nextValue]);
    }
  }
  return plan;
}

type MigrationStorage = {
  getAllKeys(): Promise<readonly string[]>;
  multiGet(keys: readonly string[]): Promise<readonly (readonly [string, string | null])[]>;
  multiSet(pairs: [string, string][]): Promise<void>;
  multiRemove(keys: readonly string[]): Promise<void>;
};

/** Rewrites storage so each dropped machine id reads as the id kept in its place. */
export async function migrateMachineData(
  storage: MigrationStorage,
  renames: IdRenames,
  skipKeys: ReadonlySet<string>,
  marks: PairingMarks,
): Promise<void> {
  if (renames.size === 0) return;
  const keys = await storage.getAllKeys();
  const rows = await storage.multiGet(keys);
  const plan = planStorageMigration(rows, renames, skipKeys, marks);
  if (plan.set.length > 0) await storage.multiSet(plan.set);
  // Keep the source rows until every picture send (even one still waiting for
  // its first chat write) has moved. A failed join resumes at the next startup.
  // Already moved entries have the kept key and keep their original send id.
  const { movePictureEntries } = await import('../chat/rust/pictureJournal');
  movePictureEntries(renames, marks);
  if (plan.remove.length > 0) await storage.multiRemove(plan.remove);
}
