import { afterEach, beforeEach, expect, jest, test } from 'bun:test';

import { AwayFromBottom, GLIDE_MS } from './awayFromBottom';

let said;
let list;
beforeEach(() => {
  jest.useFakeTimers();
  said = [];
  list = new AwayFromBottom(10, (away) => said.push(away));
});
afterEach(() => void jest.useRealTimers());

test('a new message that pushes the list up does not count, the list glides back', () => {
  for (const offset of [90, 60, 20, 0]) {
    list.scrolled(offset);
    jest.advanceTimersByTime(80);
  }
  jest.advanceTimersByTime(GLIDE_MS * 2);
  expect(said).toEqual([]);
});

test('a list that stays away counts after the glide', () => {
  list.scrolled(90);
  jest.advanceTimersByTime(GLIDE_MS - 1);
  expect(said).toEqual([]);
  jest.advanceTimersByTime(1);
  expect(said).toEqual([true]);
  list.scrolled(4);
  expect(said).toEqual([true, false]);
});

test('a reader who moves the list sees it at once, also when a flick carries it on', () => {
  list.held(true);
  list.scrolled(30);
  expect(said).toEqual([true]);
  list.scrolled(0);
  list.held(false);
  list.scrolled(200);
  expect(said).toEqual([true, false, true]);
});

test('a place the list was put to counts at once, and nothing is said after the end', () => {
  list.placed(400);
  expect(said).toEqual([true]);
  list.placed(0);
  list.scrolled(90);
  list.stop();
  jest.advanceTimersByTime(GLIDE_MS * 2);
  expect(said).toEqual([true, false]);
});
