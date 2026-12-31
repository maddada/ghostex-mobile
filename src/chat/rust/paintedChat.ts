/**
 * The rows a chat last showed, kept so its next opening draws them in the tap's own frame. The core's own rows take
 * their place, under the same keys, as soon as it has any (`useRustChat`). One file per chat in the phone's own storage,
 * beside the retained transcripts (`storage.ts`); a computer's go when it is removed.
 *
 * CDXC:SessionChat 2026-12-26 DECISION: User: "make it INSTANT to connect and INSTANT to load a chat from fresh app".
 *
 * CDXC:SessionChat 2026-12-26 WHY: the retained transcript is stored too, but only the chat core can draw from it, and
 * the page the core runs in takes seconds to start on a freshly opened app. Only the rows and what they are drawn from
 * are kept, never the chat box, the cards or the questions above it: those wait for the core, so nothing out of date can
 * be pressed there. Broadcast mode keeps none and shows none, because these rows are not masked.
 */

import { Directory, File, Paths } from 'expo-file-system';

import { isBroadcastModeOn } from '../../settingsSync/broadcastMode';
import { hiddenByLine, quietLinesOf } from '../native/transcript/quietLines';
import type { ChatDocument, TranscriptItem } from './document';

const FOLDER = 'gx-chat-painted';
const VERSION = 1;
/** More than a tall phone's screen holds; the rest comes with the core. */
export const MAX_ROWS = 24;
/** Fewer rows when they are long: what is read at a tap stays a few milliseconds. */
const MAX_CHARS = 256 * 1024;
/** As many chats as keep a retained transcript (`storage.ts`), as long as they are small together. */
const MAX_CHATS = 200;
const MAX_BYTES = 16 * 1024 * 1024;
export const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** What the transcript's rows read from the document (`TranscriptScope`, `transcriptFlags`, `quietLinesOf`). */
const ROW_FIELDS = [
  'finalIds',
  'answeredPages',
  'answersBelow',
  'pageAnsweredAt',
  'pageAnswer',
  'pageSentAt',
  'withdrawnPages',
  'pageOpenQuestions',
  'laterQuestions',
  'starredPages',
  'questionForms',
  'savedPrompts',
  'deferredWork',
  'workflowCards',
  'gbotCardStates',
  'markedHeadingStrength',
  'chatTextStrength',
  'chatLook',
  'replySender',
  'viewLevel',
  'collapsePageCards',
  'replyFolds',
  'issueLinkBase',
  'agentMessageBubbles',
  'quietView',
  'workCards',
  'workAsksSettled',
  'workAskTags',
] as const satisfies readonly (keyof ChatDocument)[];

export type PaintedChat = {
  document: ChatDocument;
  items: TranscriptItem[];
  /** Each row's place in the whole transcript, by which rows are named there (`rowsToKeep`). */
  places: number[];
  /** The room the chat box and the cards over it took more than they do before the core is there; kept free meanwhile. */
  room: number;
};

type Stored = {
  v: number;
  key: string;
  places: number[];
  /** What an older app wrote instead of `places`: the first row's place, the others right after it. */
  from?: number;
  room: number;
  document: Record<string, unknown>;
  items: TranscriptItem[];
};

function hashed(text: string): string {
  let hash = 0x811c9dc5;
  let second = 0x01000193;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    hash = Math.imul(hash ^ unit, 0x01000193) >>> 0;
    second = Math.imul(second ^ unit, 0x811c9dc5) >>> 0;
  }
  return `${hash.toString(16).padStart(8, '0')}${second.toString(16).padStart(8, '0')}`;
}

/** `<computer>-<chat>.json`, so a removed computer's are found by name. */
const fileOf = (machineId: string, chatKey: string): File =>
  new File(Paths.document, FOLDER, `${hashed(machineId)}-${hashed(chatKey)}.json`);

export function readPaintedChat(machineId: string, chatKey: string, nowMs = Date.now()): PaintedChat | null {
  if (isBroadcastModeOn()) return null;
  try {
    const file = fileOf(machineId, chatKey);
    if (!file.exists) return null;
    const written = file.modificationTime;
    if (typeof written === 'number' && written > 0 && nowMs - written > MAX_AGE_MS) {
      file.delete();
      return null;
    }
    const stored = JSON.parse(file.textSync()) as Partial<Stored> | null;
    // Another chat's on a name collision, or another version's.
    if (stored?.v !== VERSION || stored.key !== chatKey) return null;
    const { items, from } = stored;
    if (!Array.isArray(items) || items.length === 0) return null;
    const places = stored.places ?? (typeof from === 'number' ? items.map((_, at) => from + at) : null);
    if (places?.length !== items.length) return null;
    const room = typeof stored.room === 'number' ? Math.min(Math.max(0, stored.room), MAX_ROOM) : 0;
    return { document: (stored.document ?? {}) as unknown as ChatDocument, items, places, room };
  } catch {
    // Damaged: the chat opens as one never seen here.
    return null;
  }
}

const MAX_ROOM = 400;
const rooms = new Map<string, number>();
/** The last one measured since the app started. */
let usualRoom: number | null = null;
/** What stands under the transcript before the core is there, as last measured. */
let bareUnder: number | null = null;

/** What stands under the transcript now (`PaintedChat.room`). */
export function notePaintedRoom(chatKey: string, under: number, coreThere: boolean): void {
  if (!coreThere) bareUnder = under;
  else if (bareUnder !== null) rooms.set(chatKey, (usualRoom = Math.max(0, under - bareUnder)));
}

/**
 * The room to keep with a chat's rows. One that was read ahead (`readAhead.ts`) was not on screen since the app started:
 * it keeps the room it had, or has the last measured one, so its text doesn't move when the core comes.
 */
function roomOf(chatKey: string, file: File): number {
  const measured = rooms.get(chatKey);
  if (measured !== undefined) return measured;
  const kept = keptRoom(file) ?? usualRoom;
  if (kept !== null) return kept;
  const newest = paintedFiles().sort((left, right) => (right.modificationTime ?? 0) - (left.modificationTime ?? 0))[0];
  return (usualRoom = newest === undefined ? null : keptRoom(newest)) ?? 0;
}

function keptRoom(file: File): number | null {
  try {
    const stored = file.exists ? (JSON.parse(file.textSync()) as Partial<Stored> | null) : null;
    return typeof stored?.room === 'number' ? stored.room : null;
  } catch {
    return null;
  }
}

let onKept: ((chatKey: string) => void) | null = null;
let onForgotten: ((machineId: string) => void) | null = null;

/** Told each time a chat's newest rows were kept, or it had none to keep (`readAhead.ts` knows from it whose are old). */
export function onPaintedChatKept(listener: (chatKey: string) => void): void {
  onKept = listener;
}

/** Told when a computer's chats have no rows kept any more. */
export function onPaintedChatsForgotten(listener: (machineId: string) => void): void {
  onForgotten = listener;
}

/**
 * The places of the rows to keep, oldest first: the newest `MAX_ROWS` that draw something. What a shut line of Quiet View
 * holds is left out, the row the line is drawn from is not.
 *
 * CDXC:SessionChat 2026-12-31 WHY: it was the newest rows of all, back to the first of the line they are in. A line of a
 * coordinator's chat can hold thousands. Those went past `MAX_CHARS`, the file was deleted, and the chat had nothing to
 * show at the tap.
 */
export function rowsToKeep(document: ChatDocument, items: readonly TranscriptItem[]): number[] {
  const lines = quietLinesOf(document)?.rows;
  const places: number[] = [];
  for (let at = items.length - 1; at >= 0 && places.length < MAX_ROWS; at -= 1) {
    const line = lines?.get(at);
    if (line === undefined || !hiddenByLine(line, at, line.open === true && line.empty !== true)) places.push(at);
  }
  return places.reverse();
}

/**
 * Keeps the chat's newest rows; its last ones went when there are none (a cleared chat). False when what is kept now is
 * not what the chat shows: none could be written.
 */
export function writePaintedChat(
  machineId: string,
  chatKey: string,
  document: ChatDocument,
  items: readonly TranscriptItem[],
): boolean {
  if (isBroadcastModeOn()) return false;
  try {
    const file = fileOf(machineId, chatKey);
    if (items.length === 0) {
      if (file.exists) file.delete();
      onKept?.(chatKey);
      return true;
    }
    const fields: Record<string, unknown> = {};
    for (const field of ROW_FIELDS) if (document[field] !== undefined) fields[field] = document[field];
    const places = rowsToKeep(document, items);
    const parts = { v: VERSION, key: chatKey, room: roomOf(chatKey, file), document: fields };
    let chars = JSON.stringify(parts).length;
    const rows: string[] = [];
    for (let at = places.length - 1; at >= 0; at -= 1) {
      const row = JSON.stringify(items[places[at]!]);
      chars += row.length;
      if (chars > MAX_CHARS) break;
      rows.unshift(row);
    }
    if (rows.length === 0) {
      // Not even the newest row fits. `onKept` is not told, or the chat would count as one with rows to show.
      if (file.exists) file.delete();
      return false;
    }
    const head = JSON.stringify({ ...parts, places: places.slice(-rows.length) } satisfies Omit<Stored, 'items'>);
    const value = `${head.slice(0, -1)},"items":[${rows.join(',')}]}`;
    if (!file.exists) file.create({ intermediates: true, overwrite: true });
    file.write(value);
    onKept?.(chatKey);
    return true;
  } catch {
    // Not kept: the chat opens as it did before.
    return false;
  }
}

/** Drops what was kept of a removed computer's chats. */
export function forgetPaintedChats(machineId: string): void {
  const prefix = `${hashed(machineId)}-`;
  for (const file of paintedFiles()) if (file.name.startsWith(prefix)) remove(file);
  onForgotten?.(machineId);
}

/** At start, away from the first drawing: old ones go, and the oldest past the limit. */
export function sweepPaintedChats(nowMs = Date.now()): void {
  const dated = paintedFiles().map((file) => ({ file, written: file.modificationTime ?? 0 }));
  dated.sort((left, right) => right.written - left.written);
  let bytes = 0;
  dated.forEach(({ file, written }, index) => {
    bytes += file.size ?? 0;
    if (index >= MAX_CHATS || bytes > MAX_BYTES || nowMs - written > MAX_AGE_MS) remove(file);
  });
}

function paintedFiles(): File[] {
  try {
    const folder = new Directory(Paths.document, FOLDER);
    return folder.exists ? folder.list().filter((entry): entry is File => entry instanceof File) : [];
  } catch {
    return [];
  }
}

function remove(file: File): void {
  try {
    file.delete();
  } catch {
    // Gone already.
  }
}
