/**
 * Which transcript rows are on screen, for what moves inside a row (a running call's light, `RunningText.tsx`): the list
 * keeps rows drawn several screens past its edges, and those cost no frames.
 */

import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';

/** Longer than the list takes to say that a new row is on screen (its `minimumViewTime`, 250ms). */
const FIRST_WORD_MS = 600;

export interface RowsOnScreen {
  /** The keys of the rows now on screen, as the list says them. */
  set(keys: readonly string[]): void;
  has(key: string): boolean;
  subscribe(listener: () => void): () => void;
}

export function createRowsOnScreen(): RowsOnScreen {
  let keys: ReadonlySet<string> = new Set();
  const listeners = new Set<() => void>();
  return {
    set(next) {
      keys = new Set(next);
      for (const listener of listeners) listener();
    },
    // A list that has said nothing yet hides nothing.
    has: (key) => keys.size === 0 || keys.has(key),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The row the views below belong to; null outside the transcript's list, where every row counts as on screen. */
export const RowOnScreenContext = createContext<{ rows: RowsOnScreen; key: string } | null>(null);

const nothing = () => () => undefined;

/** Whether the row these views are in is on screen. A row just drawn counts as on screen until the list has had its say. */
export function useRowOnScreen(): boolean {
  const row = useContext(RowOnScreenContext);
  const [fresh, setFresh] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setFresh(false), FIRST_WORD_MS);
    return () => clearTimeout(timer);
  }, []);
  const onScreen = useSyncExternalStore(
    row === null ? nothing : row.rows.subscribe,
    () => row === null || row.rows.has(row.key),
  );
  return onScreen || fresh;
}
