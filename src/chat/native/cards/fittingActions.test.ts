/** Run with `bun test src/chat/native/cards/fittingActions.test.ts`: which of a card's buttons its row shows. */

// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types).
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toEqual(expected: unknown): void };

import { fittingActions } from './fittingActions';

const order = ['reply', 'doIt', 'discard', 'later', 'comment', 'pause'];
// An open suggestion's, as an Android phone 360 wide draws them.
const widths = { reply: 126, doIt: 30, discard: 60, later: 77, comment: 30, pause: 30 };
const fit = (room: number, scale = 1) =>
  fittingActions(
    order,
    Object.fromEntries(Object.entries(widths).map(([key, width]) => [key, width * scale])),
    room,
    6,
    30,
  );

test('with room for all of them every button shows', () => {
  expect(fit(353 + 30)).toEqual(order);
  // One point less: the dots are as wide as the last icon, so the one before it goes too.
  expect(fit(353 + 29)).toEqual(['reply', 'doIt', 'discard', 'later']);
});

test('on a phone the ones used least go behind the dots, which have their own room', () => {
  expect(fit(292)).toEqual(['reply', 'doIt', 'discard']);
  // To the point: 126 + 6 + 30 (dots) + 6 + 30 + 6 + 60.
  expect(fit(264)).toEqual(['reply', 'doIt', 'discard']);
  expect(fit(263)).toEqual(['reply', 'doIt']);
});

test('a narrower button never passes one that is used more', () => {
  const wide = { main: 50, second: 200, third: 10 };
  expect(fittingActions(['main', 'second', 'third'], wide, 150, 6, 30)).toEqual(['main']);
});

test('the main button always shows, however narrow the row', () => {
  expect(fit(232, 2)).toEqual(['reply']);
  expect(fittingActions(['only'], { only: 500 }, 200, 6, 30)).toEqual(['only']);
  expect(fittingActions([], {}, 200, 6, 30)).toEqual([]);
});
