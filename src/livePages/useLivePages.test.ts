import type { LivePage, LivePagesAnswer } from './search';
import { inOneOrder, projectChoices, withAnswer, withPart } from './useLivePages';

declare const describe: (name: string, body: () => void) => void;
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void; toEqual(expected: unknown): void };

const page = (id: string, at: number, score = 0): LivePage => ({
  id,
  title: id,
  at,
  project: '',
  answered: false,
  waiting: false,
  starred: false,
  video: false,
  score,
  snippet: '',
  fromAnswers: false,
});

const answer = (total: number, projects: LivePagesAnswer['projects'] = []): LivePagesAnswer => ({
  pages: [],
  total,
  projects,
  terms: [],
  building: null,
  partial: false,
  visualBase: 'http://127.0.0.1:1/visual/',
});

const computer = (machineId: string, pages: LivePage[], total = pages.length) => ({
  machineId,
  pages,
  answer: answer(total),
  missing: null,
});

describe('Live pages of several computers', () => {
  test('mix by match, then by age', () => {
    const listed = inOneOrder([computer('a', [page('a1', 5), page('a2', 1)]), computer('b', [page('b1', 3, 2)])]);
    expect(listed.map(({ id }) => id)).toEqual(['b1', 'a1', 'a2']);
  });

  test('stop where a computer with more to send stops, so nothing appears above later', () => {
    const listed = inOneOrder([
      computer('a', [page('a1', 9), page('a2', 6)], 40),
      computer('b', [page('b1', 7), page('b2', 2)]),
    ]);
    expect(listed.map(({ id }) => id)).toEqual(['a1', 'b1', 'a2']);
  });

  test('keep their count when a computer goes silent halfway, and the others go on', () => {
    const silent = withPart(computer('a', [page('a1', 9), page('a2', 6)], 40), 'silent');
    expect([silent.pages.length, silent.answer?.total, silent.missing]).toEqual([2, 40, 'silent']);
    const listed = inOneOrder([silent, computer('b', [page('b1', 7), page('b2', 2)])]);
    expect(listed.map(({ id }) => id)).toEqual(['a1', 'b1', 'a2', 'b2']);
  });

  test('share one row per project name, but two projects of one computer stay two', () => {
    const shop = { id: 'P1', name: 'Shop', count: 2 };
    const choices = projectChoices([
      { machineId: 'a', answer: answer(3, [shop, { id: 'P2', name: 'Shop', count: 1 }]) },
      { machineId: 'b', answer: answer(4, [{ id: 'P9', name: 'shop', count: 4 }]) },
    ]);
    expect(choices.map(({ ids, count }) => [ids, count])).toEqual([
      [{ a: 'P1', b: 'P9' }, 6],
      [{ a: 'P2' }, 1],
    ]);
  });
});

type Shown = Parameters<typeof withAnswer>[1];
const answered = (machineId: string, ...pages: string[]): Shown => ({
  machineId,
  pages: pages.map((id) => ({ id })) as unknown as Shown['pages'],
  answer: null,
  missing: null,
});
const shown = (computers: readonly Shown[]) =>
  computers.map(({ machineId, pages }) => [machineId, ...pages.map((page) => page.id)]);

test('the first answer shows without the computers that still sleep', () => {
  expect(shown(withAnswer(['a', 'b', 'c'], answered('b', 'b1'), []))).toEqual([['b', 'b1']]);
});

test('an answer keeps the order of the computers and what the others show', () => {
  const before = [answered('a', 'a1'), answered('c', 'c1', 'c2')];
  expect(shown(withAnswer(['a', 'b', 'c'], answered('b', 'b1'), before))).toEqual([
    ['a', 'a1'],
    ['b', 'b1'],
    ['c', 'c1', 'c2'],
  ]);
  expect(shown(withAnswer(['a', 'c'], answered('c', 'c3'), before))).toEqual([
    ['a', 'a1'],
    ['c', 'c3'],
  ]);
});

test('a computer that is no longer asked goes', () => {
  expect(shown(withAnswer(['a'], answered('a', 'a2'), [answered('a', 'a1'), answered('b', 'b1')]))).toEqual([
    ['a', 'a2'],
  ]);
});
