/**
 * The quiet lines as a source each row takes only its own part of.
 *
 * CDXC:SessionChat 2027-01-01 WHY: the lines are one object for the whole chat, new whenever one of them changes, which
 * is with every message sent. As a context value it drew every row again before the message showed: 12 rows, up to a
 * quarter of a second on a phone. A line that did not change stays the same object (`documentChanges.ts`).
 */

import { createContext, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

import type { QuietLines } from './quietLines';

export type QuietLinesSource = {
  /** The lines now; `null` when Quiet View draws nothing. */
  lines: QuietLines | null;
  subscribe(listener: () => void): () => void;
  /** Has every row look whether its part changed. */
  tell(): void;
};

export function quietLinesSource(lines: QuietLines | null): QuietLinesSource {
  const listeners = new Set<() => void>();
  return {
    lines,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    tell() {
      for (const listener of [...listeners]) listener();
    },
  };
}

/** `pick` of the lines, as the same value for as long as it is `same`. */
export function picked<T>(pick: (lines: QuietLines | null) => T, same: (was: T, is: T) => boolean, last: { value?: T }) {
  return (lines: QuietLines | null): T => {
    const next = pick(lines);
    if (!('value' in last) || !same(last.value as T, next)) last.value = next;
    return last.value as T;
  };
}

/** Two lists of the same things in the same order. */
export const sameItems = (was: readonly unknown[], is: readonly unknown[]): boolean =>
  was.length === is.length && was.every((item, at) => Object.is(item, is[at]));

/** The main transcript's lines; `null` outside Quiet View and in the subagent viewer. */
export const QuietLinesContext = createContext<QuietLinesSource | null>(null);

/** In the transcript: what the rows follow. Rows drawn with it read the new lines at once, the others before the picture. */
export function useQuietLinesSource(lines: QuietLines | null): QuietLinesSource {
  const [source] = useState(() => quietLinesSource(lines));
  source.lines = lines;
  useLayoutEffect(() => source.tell(), [source, lines]);
  return source;
}

const nothing = (): (() => void) => () => undefined;

/** In a row: its own part of the lines. It is drawn again only when that changes. */
export function useQuietLines<T>(
  pick: (lines: QuietLines | null) => T,
  same: (was: T, is: T) => boolean = Object.is,
): T {
  const source = useContext(QuietLinesContext);
  const last = useRef<{ value?: T }>({});
  const read = picked(pick, same, last.current);
  return useSyncExternalStore(source?.subscribe ?? nothing, () => read(source?.lines ?? null));
}
