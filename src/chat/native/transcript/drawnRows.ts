/**
 * The rows the transcript's list is given: all of them, without those a shut line of Quiet View holds and that never
 * showed here.
 *
 * CDXC:SessionChat 2026-12-31 WHY:
 * User, of the phone: "when I go between threads, there's some jumpiness when the thread loads". In a coordinator's chat
 * most rows are held by shut lines (33 of the 41 at the end of a test chat with 3,000 rounds), and each was a row of the
 * list that drew nothing. The list draws 12 rows at once and then 8 at a time until a screen is full, so the empty ones
 * took turns before text did. A row that showed once stays in the list when its line shuts, without height as before: the
 * list keeps the reader's place by a row that is still there (`readerPlace.ts`).
 */

import { useMemo, useRef, useSyncExternalStore } from 'react';

import { transcriptItemKey, type QuietStretch, type TranscriptItem } from '../../rust/document';
import { hiddenByLine, type QuietLines } from './quietLines';
import type { DisclosureStore } from './state';

/** A row of the list and its place in the transcript, which Quiet View's lines name. */
export type Row = { item: TranscriptItem; index: number };

/** A line's open state; one with nothing inside stays shut whatever was pressed before (`QuietStretch.empty`). */
export const lineOpen = (disclosures: DisclosureStore, line: QuietStretch): boolean =>
  line.empty !== true && disclosures.isOpen(line.key, line.open === true);

/**
 * The list's rows, newest first, out of `rows`. `places` are their places in the transcript when `rows` are not all of it
 * (`paintedChat.ts`). `shown` holds the keys of those that showed.
 */
export function drawnRows(
  rows: readonly TranscriptItem[],
  places: readonly number[] | null,
  lines: QuietLines | null,
  isOpen: (line: QuietStretch) => boolean,
  shown: Set<string>,
): Row[] {
  const drawn: Row[] = [];
  for (let at = rows.length - 1; at >= 0; at -= 1) {
    const item = rows[at]!;
    const index = places === null ? at : places[at]!;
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
  places: readonly number[] | null,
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
    return drawnRows(rows, places, lines, (line) => keys.has(line.key), shown);
  }, [lines, open, places, rows, shown]);
}
