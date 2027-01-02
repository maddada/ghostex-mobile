import { KEYBOARD_CLOSED, KEYBOARD_OPENING, KEYBOARD_UNKNOWN, keyboardCover, roomUnder } from './keyboardCover';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void };

const OPEN = 2;
const CLOSING = 3;
const KEYBOARD = 336;
const GAP = 8;
const REST = 24;

test('the chat box stands over the keyboard in every frame, both ways', () => {
  for (let height = 0; height <= KEYBOARD; height += 1) {
    // Coming: React Native hasn't reported it yet. Going: it still reports it.
    for (const [state, reported] of [[KEYBOARD_OPENING, 0], [CLOSING, KEYBOARD]] as const) {
      const room = roomUnder(keyboardCover(state, height, true, reported), GAP, REST, 0);
      expect(room >= Math.max(REST, height > 0 ? height + GAP : 0)).toBe(true);
      expect(room <= Math.max(REST, height + GAP)).toBe(true);
    }
  }
  expect(keyboardCover(OPEN, KEYBOARD, true, 0)).toBe(KEYBOARD);
});

test('gone, it is gone at once, though it is reported a moment longer', () => {
  expect(keyboardCover(KEYBOARD_CLOSED, 0, true, KEYBOARD)).toBe(0);
});

test('a keyboard whose movement nobody saw counts as reported', () => {
  expect(keyboardCover(KEYBOARD_UNKNOWN, 0, false, KEYBOARD)).toBe(KEYBOARD);
  expect(keyboardCover(KEYBOARD_CLOSED, 0, false, KEYBOARD)).toBe(KEYBOARD);
});

test("with the queue's list in its place the keyboard goes and comes and the box holds still", () => {
  for (let height = KEYBOARD; height >= 0; height -= 1)
    expect(roomUnder(height, GAP, REST, KEYBOARD)).toBe(KEYBOARD + GAP);
});
