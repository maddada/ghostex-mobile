/** Run with `bun test src/chat/native/workPanel/SeenRows.test.ts`: a long panel draws what is seen and moves nothing. */
type Matchers = {
  toBe(expected: unknown): void;
  toEqual(expected: unknown): void;
  toBeLessThan(expected: number): void;
};
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => Matchers;

import { SeenRows } from './SeenRows';

const ROW = 33;
const SCREEN = 700;

/** 150 rows of one line, laid out as the list lays them out. */
function list(count = 150) {
  const rows = new SeenRows();
  const drawn = new Set<number>();
  for (let index = 0; index < count; index++) {
    const seen = rows.startsSeen();
    if (seen) drawn.add(index);
    const show = (now: boolean) => void (now ? drawn.add(index) : drawn.delete(index));
    rows.add(`row:${index}`, { top: null, height: ROW, seen, show });
  }
  for (let index = 0; index < count; index++) rows.placed(`row:${index}`, index * ROW, ROW);
  rows.resized(SCREEN);
  return { rows, drawn };
}
const inView = (y: number) =>
  Array.from({ length: 150 }, (_, index) => index).filter((i) => i * ROW < y + SCREEN && (i + 1) * ROW > y);

test('only the rows in and near view are drawn, wherever the list is', () => {
  const { rows, drawn } = list();
  for (let y = 0; y <= 150 * ROW - SCREEN; y += 45) {
    rows.scrolled(y);
    expect(inView(y).every((index) => drawn.has(index))).toBe(true);
    expect(drawn.size).toBeLessThan(80);
  }
  rows.scrolled(0);
  expect(inView(0).every((index) => drawn.has(index))).toBe(true);
});

test('closed far down and opened again, the panel draws its first rows', () => {
  const { rows } = list();
  rows.scrolled(3000);
  rows.reset();
  const drawn = new Set<number>();
  for (let index = 0; index < 150; index++) {
    const seen = rows.startsSeen();
    if (seen) drawn.add(index);
    const show = (now: boolean) => void (now ? drawn.add(index) : drawn.delete(index));
    rows.add(`row:${index}`, { top: null, height: ROW, seen, show });
  }
  for (let index = 0; index < 150; index++) rows.placed(`row:${index}`, index * ROW, ROW);
  rows.resized(SCREEN);
  expect(inView(0).every((index) => drawn.has(index))).toBe(true);
});

test('a jump finds a row now, or once it has a place', () => {
  const { rows } = list();
  const at: number[] = [];
  rows.find('row:100', (top) => at.push(top));
  rows.find('row:new', (top) => at.push(top));
  rows.add('row:new', { top: null, height: ROW, seen: true, show: () => undefined });
  rows.placed('row:new', 12, ROW);
  rows.placed('row:new', 40, ROW);
  // One whose row never came is forgotten with its blink.
  rows.find('row:later', (top) => at.push(top));
  rows.forget();
  rows.add('row:later', { top: null, height: ROW, seen: true, show: () => undefined });
  rows.placed('row:later', 80, ROW);
  expect(at).toEqual([100 * ROW, 12]);
});
