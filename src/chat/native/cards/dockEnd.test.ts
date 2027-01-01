/** Run with `bun test src/chat/native/cards/dockEnd.test.ts`: the Inbox never ends with a sticky title half cut. */

import { restAtEnd, roomAtEnd, type StickyTitle } from './dockEnd';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void };

/** Sections one after the other: each its title's height and its rows' (0: folded). */
function list(title: number, rows: readonly number[], padding = 4) {
  const titles: StickyTitle[] = [];
  let y = padding;
  for (const height of rows) {
    titles.push({ top: y, height: title });
    y += title + height;
  }
  return { titles, content: y + padding };
}

/** How much of the title that is stuck at the end is pushed out of the list. */
function cut(viewport: number, content: number, titles: readonly StickyTitle[]): number {
  const end = Math.max(0, content - viewport);
  let at = -1;
  titles.forEach((title, index) => {
    if (title.top <= end) at = index;
  });
  const next = titles[at + 1];
  return at < 0 || next === undefined ? 0 : Math.max(0, end - (next.top - titles[at]!.height));
}

test("the user's Inbox: Review open, the four titles below folded", () => {
  const { titles, content } = list(38, [0, 1600, 0, 0, 0, 0]);
  // Suggestions is 18 under the top edge, so Review shows half.
  const viewport = content - (titles[2]!.top - 18);
  expect(cut(viewport, content, titles)).toBe(20);
  const room = roomAtEnd(viewport, content, titles);
  expect(room).toBe(18);
  expect(cut(viewport, content + room, titles)).toBe(0);
});

test('no title is half cut with any group open, few or many rows, large text, a small or a full-screen list', () => {
  let worst = 0;
  let most = 0;
  for (const title of [30, 38, 57, 76]) {
    for (const open of [[0], [1], [2], [5], [0, 3], [1, 2, 4], [0, 1, 2, 3, 4, 5]]) {
      for (const rows of [0, 20, 44, 130, 900, 4400]) {
        const { titles, content } = list(title, [0, 1, 2, 3, 4, 5].map((index) => (open.includes(index) ? rows : 0)));
        for (let viewport = 44; viewport <= 900; viewport += 7) {
          const room = roomAtEnd(viewport, content, titles);
          worst = Math.max(worst, cut(viewport, content + room, titles));
          most = Math.max(most, room / title);
        }
      }
    }
  }
  expect(worst <= 0.5).toBe(true);
  // Never more than the title it lets go.
  expect(most < 1).toBe(true);
});

test('a list that fits, or that ends with its title whole, gets no room', () => {
  const { titles, content } = list(38, [100, 0, 0]);
  expect(roomAtEnd(content, content, titles)).toBe(0);
  expect(roomAtEnd(content + 50, content, titles)).toBe(0);
  expect(roomAtEnd(content - 40, content, titles)).toBe(0);
  expect(roomAtEnd(50, content, [])).toBe(0);
});

test('folding the long group at the very end: the list goes on until the next title is whole', () => {
  // Pings with one row, Review folded, Finished with three rows.
  const { titles, content } = list(38, [34, 0, 100]);
  const viewport = content - (titles[1]!.top - 12);
  const end = content - viewport;
  expect(cut(viewport, content, titles)).toBe(26);
  expect(restAtEnd(viewport, content, titles, end)).toBe(titles[1]!.top);
  // The place it had before it became shorter, if the phone hasn't told the new one yet.
  expect(restAtEnd(viewport, content, titles, end + 400)).toBe(titles[1]!.top);
  // Someone reading further up stays there.
  expect(restAtEnd(viewport, content, titles, end - 5)).toBe(null);
  // Nothing half cut at the end: nothing moves.
  expect(restAtEnd(content - titles[1]!.top, content, titles, titles[1]!.top)).toBe(null);
  expect(restAtEnd(content + 10, content, titles, 0)).toBe(null);
});
