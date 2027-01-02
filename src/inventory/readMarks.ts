/**
 * The finished turns read on this phone that their computers may not know of yet. A mark names one attention event of
 * one chat. While it stands the chat is drawn without its dot, whatever an older list still says (`withReadMarks`), and
 * it is kept across restarts until the computer's own list no longer shows that event (terminal/attention.ts sends it).
 * A later finish is another event, so its dot shows.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import { readStartupKey } from '../app/startupStorage';
import type { GhostexMobileSummary, GhostexSession } from '../contract/mobileSummary';
import { normalizeStatusToken } from '../contract/mobileSummary/status';

export const READ_MARKS_STORAGE_KEY = 'sessions.readMarks.v1';
/** More than anybody reads offline; the oldest go first. */
const MARKS_KEPT = 200;

export type ReadMark = { machineId: string; sessionId: string; event: string };

let marks: readonly ReadMark[] = [];
const listeners = new Set<() => void>();

export function readMarks(): readonly ReadMark[] {
  return marks;
}

export function onReadMarksChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether the computer says this chat holds something unseen, asleep or not: what its row draws the dot from. */
export function inAttention(session: GhostexSession): boolean {
  return normalizeStatusToken(session.activity) === 'attention' || normalizeStatusToken(session.status) === 'attention';
}

/** Names the chat's present attention event; a computer that predates event ids gives the time it began. */
export function attentionEvent(session: GhostexSession): string {
  return session.attentionEventId || session.attentionEnteredAt;
}

const isMarkOf = (mark: ReadMark, machineId: string, sessionId: string): boolean =>
  mark.machineId === machineId && mark.sessionId === sessionId;

function replace(next: readonly ReadMark[]): void {
  marks = next.slice(-MARKS_KEPT);
  const stored =
    marks.length === 0
      ? AsyncStorage.removeItem(READ_MARKS_STORAGE_KEY)
      : AsyncStorage.setItem(READ_MARKS_STORAGE_KEY, JSON.stringify(marks));
  void Promise.resolve(stored).catch(() => undefined);
  for (const listener of [...listeners]) listener();
}

/** Keeps that this event was read; false when it was known already. */
export function addReadMark(mark: ReadMark): boolean {
  const others = marks.filter((entry) => !isMarkOf(entry, mark.machineId, mark.sessionId));
  if (marks.some((entry) => isMarkOf(entry, mark.machineId, mark.sessionId) && entry.event === mark.event)) return false;
  replace([...others, mark]);
  return true;
}

export function dropReadMarks(settled: readonly ReadMark[]): void {
  if (settled.length > 0) replace(marks.filter((mark) => !settled.includes(mark)));
}

function parseMarks(stored: string | null): ReadMark[] {
  if (stored === null) return [];
  const parsed: unknown = JSON.parse(stored);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (entry: Partial<ReadMark> | null): entry is ReadMark =>
      typeof entry?.machineId === 'string' && typeof entry.sessionId === 'string' && typeof entry.event === 'string',
  );
}

/** Reads what was kept before the restart; a chat read since then keeps its newer mark. */
export async function loadReadMarks(): Promise<void> {
  const stored = await readStartupKey(READ_MARKS_STORAGE_KEY)
    .then(parseMarks)
    .catch(() => []);
  const older = stored.filter((mark) => !marks.some((entry) => isMarkOf(entry, mark.machineId, mark.sessionId)));
  if (older.length > 0) replace([...older, ...marks]);
}

/** The computer's list with the events read on this phone drawn as seen. */
export function withReadMarks(machineId: string, summary: GhostexMobileSummary): GhostexMobileSummary {
  const read = new Map(marks.filter((mark) => mark.machineId === machineId).map((mark) => [mark.sessionId, mark.event]));
  if (read.size === 0) return summary;
  let changed = false;
  const sessions = summary.sessions.map((session) => {
    if (!inAttention(session) || read.get(session.sessionId) !== attentionEvent(session)) return session;
    changed = true;
    return seen(session);
  });
  return changed ? { ...summary, sessions } : summary;
}

/** The chat as its computer will say it is once it knows the attention was seen. */
export function seen(session: GhostexSession): GhostexSession {
  return {
    ...session,
    activity: 'idle',
    status: normalizeStatusToken(session.status) === 'attention' ? 'idle' : session.status,
    attentionAcknowledged: true,
  };
}
