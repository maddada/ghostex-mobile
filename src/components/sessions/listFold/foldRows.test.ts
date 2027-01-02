import { FoldRows, foldStep } from './foldRows';

declare const describe: (name: string, body: () => void) => void;
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => {
  toBe(expected: unknown): void;
  toEqual(expected: unknown): void;
  toMatchObject(expected: unknown): void;
  toBeNull(): void;
  toBeGreaterThan(expected: number): void;
};

const all = (): number => 100;
const key = (row: string): string => row;
const rows = (text: string): string[] => text.split(' ');

describe('foldStep', () => {
  test('finds the one run of rows that came or went', () => {
    expect(foldStep(rows('a b c'), rows('a x y b c'))).toEqual({ opens: true, at: 1, count: 2 });
    expect(foldStep(rows('a x y b c'), rows('a b c'))).toEqual({ opens: false, at: 1, count: 2 });
    expect(foldStep(rows('a b'), rows('a b x'))).toEqual({ opens: true, at: 2, count: 1 });
  });
  test('is no fold when rows changed places, or at two spots', () => {
    expect(foldStep(rows('a b c'), rows('b a c'))).toBeNull();
    expect(foldStep(rows('a b c'), rows('a x b y c'))).toBeNull();
    expect(foldStep(rows('a b c'), rows('a b c'))).toBeNull();
  });
});

describe('FoldRows', () => {
  test('opening shows only what the screen has room for, and everything once it rests', () => {
    const list = new FoldRows(rows('a b c'), key);
    list.take(rows('a 1 2 3 4 b c'), () => 2);
    expect(list.shown).toEqual(rows('a 1 2 b c'));
    expect(list.move).toMatchObject({ opens: true, at: 1, blockKeys: ['1', '2'] });
    expect(list.rest(list.move!.turn)).toBe(true);
    expect(list.shown).toEqual(rows('a 1 2 3 4 b c'));
  });
  test('closing keeps the rows until it rests', () => {
    const list = new FoldRows(rows('a 1 2 3 b c'), key);
    list.take(rows('a b c'), () => 2);
    expect(list.shown).toEqual(rows('a 1 2 b c'));
    list.rest(list.move!.turn);
    expect(list.shown).toEqual(rows('a b c'));
  });
  test('a second tap turns the same move round, both ways', () => {
    const list = new FoldRows(rows('a b c'), key);
    list.take(rows('a 1 2 3 b c'), () => 2);
    const first = list.move!;
    list.take(rows('a b c'), all);
    expect(list.move).toMatchObject({ id: first.id, opens: false, blockKeys: ['1', '2'] });
    expect(list.shown).toEqual(rows('a 1 2 b c'));
    expect(list.rest(first.turn)).toBe(false);
    list.take(rows('a 1 2 3 b c'), all);
    expect(list.move).toMatchObject({ id: first.id, opens: true });
    list.rest(list.move!.turn);
    expect(list.shown).toEqual(rows('a 1 2 3 b c'));
  });
  test('news waits until the rows rest', () => {
    const list = new FoldRows(rows('a b c'), key);
    list.take(rows('a 1 b c'), all);
    const moving = list.shown;
    list.take(rows('n a 1 b c'), null);
    expect(list.shown).toBe(moving);
    list.rest(list.move!.turn);
    expect(list.shown).toEqual(rows('n a 1 b c'));
  });
  test('something else opened meanwhile is a move of its own', () => {
    const list = new FoldRows(rows('a b c'), key);
    list.take(rows('a 1 b c'), all);
    const first = list.move!;
    list.take(rows('a 1 b 2 c'), all);
    expect(list.move!.id).toBeGreaterThan(first.id);
    expect(list.move).toMatchObject({ opens: true, at: 3, blockKeys: ['2'] });
    expect(list.shown).toEqual(rows('a 1 b 2 c'));
  });
  test('any other change is there at once', () => {
    const list = new FoldRows(rows('a b c'), key);
    list.take(rows('c a b'), all);
    expect(list.move).toBeNull();
    expect(list.shown).toEqual(rows('c a b'));
  });
});
