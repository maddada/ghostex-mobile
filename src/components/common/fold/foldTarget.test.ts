import { firstRows, foldTarget } from './foldTarget';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void; toEqual(expected: unknown): void };

test('a part that stands whole under its title closes to nothing, or to its own line', () => {
  expect(foldTarget({ hidden: 0, seen: 300, spare: 40, top: 0 }, 0)).toBe(0);
  expect(foldTarget({ hidden: 0, seen: 300, spare: 40, top: 0 }, 32)).toBe(32);
});
test('scrolled deep into it, it closes to the title that stands over it', () => {
  expect(foldTarget({ hidden: 1500, seen: 1750, spare: -20, top: 46 }, 0)).toBe(1500);
});
test('with too little after it the list comes down by what is missing', () => {
  expect(foldTarget({ hidden: 1500, seen: 1750, spare: 100, top: 46 }, 0)).toBe(1400);
  expect(foldTarget({ hidden: 60, seen: 310, spare: 100, top: 46 }, 0)).toBe(0);
});
test('while it opens only the rows the screen has room for are drawn', () => {
  const rows = Array.from({ length: 40 }, (_, index) => index);
  expect(firstRows(rows, false).length).toBe(14);
  expect(firstRows(rows, true)).toBe(rows);
  expect(firstRows([1, 2], false)).toEqual([1, 2]);
});
