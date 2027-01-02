/**
 * Run with `bun test src/chat/native/composer/boxRoom.test.ts`. The chat box always stands whole over the keyboard, and
 * what opens over it gets the room that is left (`boxRoom.ts`).
 */

import { boxPlan, KEPT_OVER_BOX, listHeight, roomOverKeyboard, type BoxParts } from './boxRoom';
import { fieldMaxHeight } from './composerRows';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => {
  toBe(expected: unknown): void;
  toBeLessThanOrEqual(expected: number): void;
  toBeGreaterThanOrEqual(expected: number): void;
};

/** The box as it is on the phone: 6 over it, its paddings, the row with Send, 8 to the keyboard. */
const BOX: BoxParts = { fixed: 72, above: 0, status: 0, strip: 36, head: 4 };
const PICTURE = { head: 64 };

/** The chat's column over the keyboard, from the top of the text down. */
const SPACES = { 'large phone': 345, 'small phone': 230, 'taller keyboard': 290, 'on its side': 110 } as const;
const OVER = { nothing: 0, 'a long list': 280, 'dictated words': 152, 'one line': 48 } as const;

const at = (space: number, over: number, dockBar: number, parts: BoxParts, fontScale = 1, wantedLines = 10) => {
  const { room, most, dockFits } = roomOverKeyboard({ space, over, dockBar });
  const cap = Math.min(fieldMaxHeight(space - 48), wantedLines * 21 + 4);
  const plan = boxPlan(parts, { room, most, cap, fills: false, fontScale });
  const box =
    parts.fixed + plan.above + (plan.status ? parts.status : 0) + (plan.strip ? parts.strip : 0) + plan.head + plan.field;
  return { plan, box, left: space - box - (dockFits ? dockBar : 0), dockFits };
};

for (const [phone, space] of Object.entries(SPACES))
  for (const [what, over] of Object.entries(OVER))
    for (const dockBar of [0, 47])
      for (const picture of [false, true])
        for (const fontScale of [1, 1.3])
          test(`${phone}, ${what}, ${dockBar > 0 ? 'Inbox' : 'no Inbox'}, ${picture ? 'picture' : 'no picture'}, text ${fontScale}`, () => {
            const parts = { ...BOX, ...(picture ? PICTURE : {}) };
            const { plan, box, left } = at(space, over, dockBar, parts, fontScale);
            expect(box).toBeLessThanOrEqual(space);
            expect(left).toBeGreaterThanOrEqual(0);
            // The line with the caret.
            expect(plan.field).toBeGreaterThanOrEqual(25);
          });

test('the list shrinks before the box loses anything of its own', () => {
  const { plan, left } = at(SPACES['large phone'], 280, 47, { ...BOX, ...PICTURE });
  expect(plan.strip).toBe(true);
  expect(plan.head).toBe(64);
  expect(plan.field).toBeGreaterThanOrEqual(46);
  expect(left).toBeGreaterThanOrEqual(KEPT_OVER_BOX - 47);
});

test('on its side the pills go and the line with the caret stays', () => {
  const { plan, dockFits } = at(SPACES['on its side'], 0, 47, { ...BOX, ...PICTURE });
  expect(dockFits).toBe(false);
  expect(plan.strip).toBe(false);
  expect(plan.field).toBeGreaterThanOrEqual(25);
});

test('with the room there is, nothing is taken from the box', () => {
  const { plan } = at(700, 280, 47, { ...BOX, ...PICTURE, status: 20, above: 50 });
  expect(plan.above).toBe(50);
  expect(plan.status).toBe(true);
  expect(plan.field).toBe(fieldMaxHeight(652));
});

test('what it gives does not change with what it gave before', () => {
  const parts = { ...BOX, ...PICTURE };
  const first = at(230, 280, 47, parts);
  const second = at(230, 280, 47, parts);
  expect(JSON.stringify(second)).toBe(JSON.stringify(first));
});

test('the list scrolls inside the room it has, and always shows a row', () => {
  expect(listHeight(264, null)).toBe(264);
  expect(listHeight(264, 600)).toBe(264);
  // The user's phone with the keyboard up and the Inbox.
  expect(listHeight(264, 170)).toBe(160);
  expect(listHeight(264, 20)).toBe(KEPT_OVER_BOX - 10);
});

test('the Inbox gives up its bar on a short Android screen with the keyboard and dictation', () => {
  // 1080 × 1840 at 420 dpi. The keyboard starts at 968 px, the chat at about 232 px.
  const space = 613;
  const keyboardHeight = 332;
  const rows = { over: 152, dockBar: 47 };
  const full = roomOverKeyboard({ ...rows, space, keyboardHeight });
  const resized = roomOverKeyboard({ ...rows, space: space - keyboardHeight });
  expect(full.dockFits).toBe(false);
  expect(full.room - keyboardHeight).toBe(resized.room);
  expect(full.most - keyboardHeight).toBe(resized.most);
});
