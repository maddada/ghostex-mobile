/**
 * A long list that draws only the rows in or near view: the others are empty places of the same height, so nothing
 * moves as they come and go. Outside a `SeenRowsArea` a `SeenRow` is just its row.
 */
import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';

/** The rows drawn before the list knows where they are: more than fit the tallest phone. */
const FIRST_ROWS = 36;

type Row = { top: number | null; height: number; seen: boolean; show: (seen: boolean) => void };

export class SeenRows {
  private readonly rows = new Map<string, Row>();
  private y = 0;
  private height = 0;
  /** Where the rows were last gone through. */
  private at = 0;
  private started = 0;
  private wanted: { id: string; go: (top: number) => void } | null = null;

  /** Whether a new row is drawn at once: the first ones, until the list knows its size. */
  startsSeen(): boolean {
    this.started += 1;
    return this.height === 0 ? this.started <= FIRST_ROWS : false;
  }
  add(id: string, row: Row): () => void {
    this.rows.set(id, row);
    return () => {
      if (this.rows.get(id) === row) this.rows.delete(id);
    };
  }
  placed(id: string, top: number, height: number) {
    const row = this.rows.get(id);
    if (row === undefined) return;
    row.top = top;
    row.height = height;
    this.look(row);
    if (this.wanted?.id === id) {
      const { go } = this.wanted;
      this.wanted = null;
      go(top);
    }
  }
  resized(height: number) {
    this.height = height;
    this.lookAll();
  }
  scrolled(y: number) {
    this.y = y;
    if (Math.abs(y - this.at) >= this.height / 4) this.lookAll();
  }
  /** The list went away: its next opening begins at its top, or where `scrolled` says. */
  reset() {
    this.y = 0;
    this.at = 0;
    this.height = 0;
    this.started = 0;
    this.wanted = null;
  }
  /** Calls `go` with the row's place, now or once it has one, until `forget`. */
  find(id: string, go: (top: number) => void) {
    const top = this.rows.get(id)?.top ?? null;
    this.wanted = top === null ? { id, go } : null;
    if (top !== null) go(top);
  }
  forget() {
    this.wanted = null;
  }
  private lookAll() {
    this.at = this.y;
    for (const row of this.rows.values()) this.look(row);
  }
  /** In view, or within a screen of it. */
  private look(row: Row) {
    if (row.top === null || this.height === 0) return;
    const seen = row.top + row.height >= this.at - this.height && row.top <= this.at + 2 * this.height;
    if (seen === row.seen) return;
    row.seen = seen;
    row.show(seen);
  }
}

const SeenRowsContext = createContext<SeenRows | null>(null);
export const SeenRowsArea = SeenRowsContext.Provider;

export function SeenRow({
  id,
  height: guess,
  keep = false,
  children,
}: {
  /** Its own among the list's rows. */
  id: string;
  /** About how tall it is, until it was drawn once. */
  height: number;
  /** Stays drawn out of view, for a row that is open. */
  keep?: boolean;
  children: () => ReactNode;
}) {
  const rows = useContext(SeenRowsContext);
  const [seen, setSeen] = useState(() => rows === null || rows.startsSeen());
  const [row] = useState<Row>(() => ({ top: null, height: guess, seen, show: setSeen }));
  useLayoutEffect(() => rows?.add(id, row), [rows, id, row]);
  if (rows === null) return children();
  const drawn = seen || keep;
  return (
    <View
      style={drawn ? null : { height: row.height }}
      onLayout={({ nativeEvent: { layout } }) => rows.placed(id, layout.y, layout.height)}
    >
      {drawn ? children() : null}
    </View>
  );
}

/** A place in the list to scroll to (`SeenRows.find`) that draws nothing. */
export function SeenMark({ id }: { id: string }) {
  return (
    <SeenRow id={id} height={0} keep>
      {() => null}
    </SeenRow>
  );
}

/** The list's rows, for as long as the list is there. */
export function useSeenRows(): SeenRows {
  const [rows] = useState(() => new SeenRows());
  return rows;
}
