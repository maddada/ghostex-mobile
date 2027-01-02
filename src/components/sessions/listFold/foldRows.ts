/**
 * Which rows the project list shows while something in it opens or closes (`useListFolds.ts` moves them). Free of React
 * Native, so it loads in a plain `bun test`.
 *
 * Opening and closing are the same list with one run of rows more or less, the `block`. While it moves, the list has
 * the block's first rows, as many as the screen can show of it: a section of 100 rows is moved like one of 15. What
 * the computers send meanwhile waits until the rows rest, so nothing else moves between them.
 */

export type FoldStep = {
  opens: boolean;
  /** Where the block starts, in both lists. */
  at: number;
  count: number;
};

/** The one run of rows that came or went between two lists; null for any other change. */
export function foldStep(before: readonly string[], after: readonly string[]): FoldStep | null {
  const count = Math.abs(after.length - before.length);
  if (count === 0) return null;
  const opens = after.length > before.length;
  const [long, short] = opens ? [after, before] : [before, after];
  let at = 0;
  while (at < short.length && short[at] === long[at]) at++;
  for (let index = at; index < short.length; index++) if (short[index] !== long[index + count]) return null;
  return { opens, at, count };
}

export type FoldMove<Row> = {
  /** Counts up with every move. */
  id: number;
  /** Counts up with every start and turn, so that each is run once. */
  turn: number;
  opens: boolean;
  at: number;
  /** The rows that come or go and are shown meanwhile. */
  block: readonly Row[];
  blockKeys: readonly string[];
};

/** How many of a block's rows the screen can show. */
export type RoomFor = (step: FoldStep, aboveKey: string | null, blockKeys: readonly string[]) => number;

export class FoldRows<Row> {
  /** What the list draws. */
  shown: readonly Row[];
  move: FoldMove<Row> | null = null;
  /** What it draws once everything rests. */
  private target: readonly Row[];
  private ids = 0;
  private turns = 0;
  private readonly keyOf: (row: Row) => string;

  constructor(rows: readonly Row[], keyOf: (row: Row) => string) {
    this.shown = rows;
    this.target = rows;
    this.keyOf = keyOf;
  }

  /** `roomFor`: the rows changed because the user opened or closed something, and it may move; null: they changed by themselves. */
  take(rows: readonly Row[], roomFor: RoomFor | null): void {
    if (rows === this.target) return;
    const before = this.target;
    this.target = rows;
    if (roomFor === null) {
      if (this.move === null) this.shown = rows;
      return;
    }
    const keys = rows.map(this.keyOf);
    if (this.move !== null && this.turned(this.move, rows, keys)) return;
    this.move = null;
    this.shown = rows;
    const step = foldStep(before.map(this.keyOf), keys);
    if (step === null) return;
    const all = (step.opens ? rows : before).slice(step.at, step.at + step.count);
    const allKeys = all.map(this.keyOf);
    const above = step.at === 0 ? null : keys[step.at - 1]!;
    const room = Math.max(1, Math.min(step.count, roomFor(step, above, allKeys)));
    const move: FoldMove<Row> = {
      id: ++this.ids,
      turn: ++this.turns,
      opens: step.opens,
      at: step.at,
      block: all.slice(0, room),
      blockKeys: allKeys.slice(0, room),
    };
    this.move = move;
    this.shown = withBlock(step.opens ? without(rows, step) : rows, move);
  }

  /** It rests (or can't move): the list is what it was asked for. False when another move or turn came since. */
  rest(turn: number): boolean {
    if (this.move === null || this.move.turn !== turn) return false;
    this.move = null;
    this.shown = this.target;
    return true;
  }

  /** The same thing was tapped again before it rested: the same block goes back. */
  private turned(move: FoldMove<Row>, rows: readonly Row[], keys: readonly string[]): boolean {
    const opens = !move.opens;
    const now = new Set(keys);
    if (move.blockKeys.some((key) => now.has(key) !== opens)) return false;
    const shown = this.shown.map(this.keyOf);
    const rest = [...shown.slice(0, move.at), ...shown.slice(move.at + move.block.length)];
    const count = keys.length - rest.length;
    if (opens ? count < move.block.length : count !== 0) return false;
    const step = { opens, at: move.at, count };
    const others = opens ? without(rows, step) : rows;
    if (others.some((row, index) => this.keyOf(row) !== rest[index])) return false;
    this.move = { ...move, opens, turn: ++this.turns };
    this.shown = withBlock(others, this.move);
    return true;
  }
}

function without<Row>(rows: readonly Row[], step: FoldStep): Row[] {
  return [...rows.slice(0, step.at), ...rows.slice(step.at + step.count)];
}

function withBlock<Row>(others: readonly Row[], move: FoldMove<Row>): Row[] {
  return [...others.slice(0, move.at), ...move.block, ...others.slice(move.at)];
}
