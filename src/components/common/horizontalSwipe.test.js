// Which sideways rows of a chat leave the finger to the swipe between chats: those that show all they have.
import { expect, test } from 'bun:test';

const { fitsSideways } = await import('./HorizontalSwipe');

test('a row that fits its room does not scroll, one that is not measured yet or is wider does', () => {
  expect(fitsSideways(240, 360)).toBe(true);
  // Widths come in fractions of a point.
  expect(fitsSideways(360.3, 360)).toBe(true);
  expect(fitsSideways(420, 360)).toBe(false);
  expect(fitsSideways(null, 360)).toBe(false);
  expect(fitsSideways(240, null)).toBe(false);
});
