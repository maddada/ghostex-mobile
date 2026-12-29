import type { LivePagesAnswer } from '../livePages/search';
import { searchGroups, type SearchComputer, type SearchInput } from './groups';
import { nameOf } from './match';

declare const describe: (name: string, body: () => void) => void;
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toEqual(expected: unknown): void };

const FILM = { id: 'p1', title: nameOf('The phone film'), at: 5 };

/** The Live pages found for "film" on one computer, which knows one page by name. */
function pagesFor(answer: LivePagesAnswer | null) {
  const computer = {
    machineId: 'a',
    label: '',
    summary: { projects: [] },
    names: { pages: [FILM], visualBase: 'http://127.0.0.1:1/visual/' },
    pages: { query: 'film', value: { answer, why: answer === null ? 'old' : null } },
  } as unknown as SearchComputer;
  const input = { kind: 'pages', query: 'film', computers: [computer], settings: [], opened: new Set() };
  return searchGroups(input as unknown as SearchInput)
    .flatMap((group) => group.found.map(({ row }) => row()))
    .map(({ target }) => (target.kind === 'page' ? [target.url, target.pageId] : target.kind));
}

describe('Live pages in the search', () => {
  test('found by title only have no small picture: an older Ghostex sends it in full size', () => {
    expect(pagesFor(null)).toEqual([['http://127.0.0.1:1/visual/p1', null]]);
  });

  test('of a computer with the page search have one', () => {
    const found = {
      id: 'p1',
      title: 'The phone film',
      at: 5,
      project: 'shop',
      answered: false,
      waiting: false,
      starred: false,
      video: true,
      score: 1,
      snippet: '',
      fromAnswers: false,
    };
    const answer = {
      pages: [found],
      total: 1,
      projects: [],
      terms: ['film'],
      building: null,
      partial: false,
      visualBase: 'http://127.0.0.1:1/visual/',
    };
    expect(pagesFor(answer)).toEqual([['http://127.0.0.1:1/visual/p1', 'p1']]);
  });
});
