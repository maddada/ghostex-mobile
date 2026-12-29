import { roomAfter } from './steadyEnd';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void };

const room = (before: string, after: string, inView: string) =>
  roomAfter(before.split(' '), after.split(' '), new Set(inView.split(' ')));

test('Closing something in view keeps the rows where they are', () => {
  expect(room('a b b1 b2 c', 'a b c', 'b b1 b2 c')).toBe('hold');
  // The last project of the list.
  expect(room('a b c c1 c2', 'a b c', 'c c1')).toBe('hold');
});

test('Opening something, or a list read again, changes nothing', () => {
  expect(room('a b c', 'a b b1 b2 c', 'a b c')).toBe('keep');
  expect(room('a b c', 'a b c', 'b c')).toBe('keep');
  // Two busy chats change places after something was closed.
  expect(room('a a1 a2 b c', 'a a2 a1 b c', 'b c')).toBe('keep');
  expect(room('a a1 a2 b c', 'a a2 a3 b c', 'b c')).toBe('release');
});

test('A list that shrinks otherwise never leaves the screen empty', () => {
  // A search or a filter that leaves rows here and there, none, or only rows above what the screen shows.
  expect(room('a b c d e f', 'b e', 'd e f')).toBe('release');
  expect(room('a b c d e f', 'none', 'd e f')).toBe('release');
  expect(room('a b c d e f', 'a b', 'e f')).toBe('release');
  // Collapse All with two open projects.
  expect(room('a a1 a2 b b1 c', 'a b c', 'a2 b b1 c')).toBe('release');
});
