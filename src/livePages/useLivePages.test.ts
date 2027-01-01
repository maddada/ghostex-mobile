import { expect, test } from 'bun:test';

import { withAnswer } from './useLivePages';

type Computer = Parameters<typeof withAnswer>[1];
const computer = (machineId: string, ...pages: string[]): Computer => ({
  machineId,
  pages: pages.map((id) => ({ id })) as unknown as Computer['pages'],
  answer: null,
  missing: null,
});
const shown = (computers: readonly Computer[]) =>
  computers.map(({ machineId, pages }) => [machineId, ...pages.map((page) => page.id)]);

test('the first answer shows without the computers that still sleep', () => {
  expect(shown(withAnswer(['a', 'b', 'c'], computer('b', 'b1'), []))).toEqual([['b', 'b1']]);
});

test('an answer keeps the order of the computers and what the others show', () => {
  const before = [computer('a', 'a1'), computer('c', 'c1', 'c2')];
  expect(shown(withAnswer(['a', 'b', 'c'], computer('b', 'b1'), before))).toEqual([
    ['a', 'a1'],
    ['b', 'b1'],
    ['c', 'c1', 'c2'],
  ]);
  expect(shown(withAnswer(['a', 'c'], computer('c', 'c3'), before))).toEqual([
    ['a', 'a1'],
    ['c', 'c3'],
  ]);
});

test('a computer that is no longer asked goes', () => {
  expect(shown(withAnswer(['a'], computer('a', 'a2'), [computer('a', 'a1'), computer('b', 'b1')]))).toEqual([
    ['a', 'a2'],
  ]);
});
