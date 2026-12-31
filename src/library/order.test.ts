import type { LibraryAnswer, LibraryItem } from './api';
import { hasMore, projectsOf, sectionsOf, withFirst, withPart } from './order';

declare const describe: (name: string, body: () => void) => void;
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void; toEqual(expected: unknown): void };

const file = (id: number, at: number): LibraryItem => ({
  id,
  path: `/home/a/Agents/${id}.png`,
  place: 'folder',
  kind: 'pictures',
  name: `${id}.png`,
  project: 'Shop',
  projectId: null,
  bytes: id,
  at,
  origin: null,
  sessionId: null,
  chatTitle: '',
  pageId: null,
  mediaId: null,
  gone: false,
  removed: false,
});

const answer = (groups: readonly [string, number][], items: LibraryItem[]): LibraryAnswer => ({
  groups: groups.map(([key, count]) => ({ key, count, newest: 0 })),
  projects: [{ key: 'Shop', count: items.length, newest: items[0]?.at ?? 0 }],
  removed: 0,
  items,
  visualBase: '',
  left: 0,
  waiting: 0,
});

const shown = (computers: Parameters<typeof sectionsOf>[0]) =>
  sectionsOf(computers, 'day', 'newest').map(({ key, items }) => [key, items.map((item) => item.id)]);

describe('the Library of several computers', () => {
  test('one order over the computers, and nothing after a group that is not whole', () => {
    const mac = withFirst('mac', answer([['2026-12-30', 3], ['2026-12-28', 1]], [file(1, 90), file(2, 50)]));
    const pc = withFirst('pc', answer([['2026-12-30', 2], ['2026-12-29', 1]], [file(3, 70), file(4, 40), file(5, 20)]));
    // The Mac's third file could still come before the PC's last one.
    expect(shown([mac, pc])).toEqual([['2026-12-30', [1, 3, 2]]]);

    const more = withPart(mac, '2026-12-30', [file(6, 45)]);
    expect(shown([more, pc])).toEqual([
      ['2026-12-30', [1, 3, 2, 6, 4]],
      ['2026-12-29', [5]],
      ['2026-12-28', []],
    ]);
    expect(hasMore(more, '2026-12-28')).toBe(true);
    // Gone silent, it holds the others' files back no longer.
    expect(shown([withPart(mac, '2026-12-30', null), pc])[1]).toEqual(['2026-12-29', [5]]);
  });

  test('a group ends when nothing new comes', () => {
    const mac = withFirst('mac', answer([['2026-12-30', 3]], [file(1, 90), file(2, 50)]));
    expect(hasMore(withPart(mac, '2026-12-30', [file(2, 50)]), '2026-12-30')).toBe(false);
  });

  test('the same project on two computers is one, the one worked in last first', () => {
    const mac = withFirst('mac', answer([['d', 1]], [file(1, 90)]));
    const pc = withFirst('pc', { ...answer([['d', 1]], [file(2, 10)]), projects: [{ key: 'Garden', count: 1, newest: 95 }, { key: 'Shop', count: 1, newest: 10 }] });
    expect(projectsOf([mac, pc])).toEqual([
      { key: 'Garden', count: 1, newest: 95 },
      { key: 'Shop', count: 2, newest: 90 },
    ]);
  });
});
