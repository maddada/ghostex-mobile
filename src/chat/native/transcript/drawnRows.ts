/**
 * The rows the transcript's list is given: all of them, without those a shut line of Quiet View holds and that never
 * showed here.
 *
 * CDXC:SessionChat 2026-12-31 WHY:
 * User, of the phone: "when I go between threads, there's some jumpiness when the thread loads", "the chat is not showing
 * for me when I open a chat". In a coordinator's chat a shut line holds hundreds of rows, and each was a row of the list
 * that drew nothing. The list draws 12 rows at once and then 8 at a time until a screen is full, so it went through all
 * of the empty ones first: the chat stayed blank, then its text came in jumps, and because they have no height the list
 * kept every one of them mounted. A row that showed once stays in the list when its line shuts, without height as before:
 * the list keeps the reader's place by a row that is still there (`readerPlace.ts`).
 */

import { useMemo, useRef, useSyncExternalStore } from 'react';

import { transcriptItemKey, type QuietStretch, type TranscriptItem } from '../../rust/document';
import type { QuietLines } from './quietLines';
import type { DisclosureStore } from './state';

/** A row of the list and its place in the transcript, which Quiet View's lines name. */
export type Row = { item: TranscriptItem; index: number };

/** Whether `line` draws nothing for row `index` (`useQuietRow`). */
export function hiddenByLine(line: QuietStretch, index: number, open: boolean): boolean {
  return !open && (index !== line.start || line.hidden === true) && line.tail?.row !== index;
}

/** A line's open state; one with nothing inside stays shut whatever was pressed before (`QuietStretch.empty`). */
export const lineOpen = (disclosures: DisclosureStore, line: QuietStretch): boolean =>
  line.empty !== true && disclosures.isOpen(line.key, line.open === true);

/** The list's rows, newest first, out of `rows`, whose first is the transcript's row `firstRow`. `shown` holds the keys of those that showed. */
export function drawnRows(
  rows: readonly TranscriptItem[],
  firstRow: number,
  lines: QuietLines | null,
  isOpen: (line: QuietStretch) => boolean,
  shown: Set<string>,
): Row[] {
  const drawn: Row[] = [];
  for (let at = rows.length - 1; at >= 0; at -= 1) {
    const item = rows[at]!;
    const index = firstRow + at;
    const line = lines?.rows.get(index);
    const key = transcriptItemKey(item);
    const hidden = line !== undefined && hiddenByLine(line, index, isOpen(line));
    if (hidden && !shown.has(key)) continue;
    if (!hidden) shown.add(key);
    drawn.push({ item, index });
  }
  return drawn;
}

/** Where the list has the transcript's row `index`, or the first row of the shut line that holds it; -1 when it has neither. */
export function placeInList(drawn: readonly Row[], lines: QuietLines | null, index: number): number {
  const at = drawn.findIndex((row) => row.index === index);
  if (at >= 0) return at;
  const start = lines?.rows.get(index)?.start;
  return start === undefined ? -1 : drawn.findIndex((row) => row.index === start);
}

export function useDrawnRows(
  rows: readonly TranscriptItem[],
  firstRow: number,
  lines: QuietLines | null,
  disclosures: DisclosureStore,
): Row[] {
  const [subscribe, openKeys] = useMemo(() => {
    const all = lines === null ? [] : [...new Set(lines.rows.values())];
    return [
      (listener: () => void) => disclosures.subscribeAll(listener),
      () => all.filter((line) => lineOpen(disclosures, line)).map((line) => line.key).join('\n'),
    ] as const;
  }, [disclosures, lines]);
  const open = useSyncExternalStore(subscribe, openKeys);
  const shown = useRef(new Set<string>()).current;
  return useMemo(() => {
    const keys = new Set(open.length === 0 ? [] : open.split('\n'));
    return drawnRows(rows, firstRow, lines, (line) => keys.has(line.key), shown);
  }, [firstRow, lines, open, rows, shown]);
}
