/** Run with `bun test src/spaces/spaceOrder.test.ts`. */
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toEqual(expected: unknown): void };

import { dropPosition, foundSpaces, movedTo, withOrder } from './spaceOrder';

test('typing finds a Space by its name, words that start with it first', () => {
  const spaces = ['Acme', 'Old clock', 'Client', 'Notes'].map((name) => ({ name }));
  const names = (typed: string) => foundSpaces(spaces, typed).map((space) => space.name);
  expect(names(' ')).toEqual(['Acme', 'Old clock', 'Client', 'Notes']);
  expect(names('cl')).toEqual(['Old clock', 'Client']);
  expect(names('C')).toEqual(['Old clock', 'Client', 'Acme']);
  expect(names('zz')).toEqual([]);
});

test('a dragged Space moves alone, and Spaces this list does not show keep their place', () => {
  const ids = ['a', 'b', 'c', 'd'];
  const rows = new Map(ids.map((id, at) => [id, { y: at * 50, height: 50 }]));
  expect(movedTo(ids, 'd', dropPosition(ids, 'd', 60, rows))).toEqual(['a', 'd', 'b', 'c']);
  expect(movedTo(ids, 'a', dropPosition(ids, 'a', 500, rows))).toEqual(['b', 'c', 'd', 'a']);
  expect(movedTo(ids, 'b', dropPosition(ids, 'b', 80, rows))).toEqual(ids);
  expect(withOrder(['a', 'x', 'b', 'c', 'y', 'd'], ['d', 'a', 'b', 'c', 'gone'])).toEqual(['d', 'x', 'a', 'b', 'y', 'c']);
});
