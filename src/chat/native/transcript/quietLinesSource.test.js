import { expect, test } from 'bun:test';

import { picked, quietLinesSource, sameItems } from './quietLinesSource';

const lines = (stretches) => ({ rows: new Map(stretches.flatMap((line) => line.at.map((row) => [row, line]))) });

test('a message sent changes only the row of the line that changed', () => {
  const old = { key: 'a', at: [0, 1] };
  const source = quietLinesSource(lines([old, { key: 'b', at: [2] }]));
  const drawn = [0, 0, 0];
  const reads = drawn.map((_, row) => picked((now) => now?.rows.get(row) ?? null, Object.is, {}));
  const seen = reads.map((read) => read(source.lines));
  reads.forEach((read, row) =>
    source.subscribe(() => {
      if (read(source.lines) !== seen[row]) drawn[row] += 1;
    }),
  );
  source.lines = lines([old, { key: 'b', at: [2], end: true }]);
  source.tell();
  expect(drawn).toEqual([0, 0, 1]);
});

test('the same cards in a new list are the same list', () => {
  const [one, two] = [{ key: 1 }, { key: 2 }];
  const read = picked((now) => now.cards, sameItems, {});
  const first = read({ cards: [one, two] });
  expect(read({ cards: [one, two] })).toBe(first);
  expect(read({ cards: [one] })).toEqual([one]);
  expect(read({ cards: [] })).toEqual([]);
});

test('who left is not told any more', () => {
  const source = quietLinesSource(null);
  let told = 0;
  const leave = source.subscribe(() => (told += 1));
  source.tell();
  leave();
  source.tell();
  expect(told).toBe(1);
});
