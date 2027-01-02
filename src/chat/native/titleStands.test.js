// How long a chat's title stands in for its text (`titleStands.ts`), by what the chat screen is given one after the other.
import { afterAll, expect, mock, test } from 'bun:test';

const react = { ...(await import('react')) };
let cell;
mock.module('react', () => ({ ...react, useRef: (value) => (cell ??= { current: value }) }));
const { useTitleStands } = await import('./titleStands');
afterAll(() => mock.module('react', () => react));

/** Whether the title stands at each step of one chat screen. */
const through = (...steps) => {
  cell = undefined;
  return steps.map(([where, state, painted = null]) => useTitleStands({ state, painted }, where === 'beside'));
};
const starting = { status: 'starting', items: [], document: null };
const loading = (more) => ({
  status: 'running',
  items: [],
  document: { status: 'ready', loadingStage: 'indicator', ...more },
});
const text = { status: 'running', items: [{}], document: { status: 'ready' } };
const noText = { status: 'running', items: [], document: { status: 'ready' } };

test('the title of a chat that was swiped to stays until its text is there', () => {
  const steps = [['beside', null], ['beside', starting], ['open', starting], ['open', loading()], ['open', text]];
  expect(through(...steps)).toEqual([true, true, true, true, false]);
});

test('it goes for whatever else stands there', () => {
  const then = (state, painted) => through(['beside', starting], ['open', starting], ['open', state, painted]).at(-1);
  expect(then(starting)).toBe(true);
  // A new chat's welcome, the lines that stand for rows, the word that it takes long, an error, kept rows.
  expect(then(noText)).toBe(false);
  expect(then(loading({ transcriptSkeleton: true }))).toBe(false);
  expect(then(loading({ loadingNotice: { title: 'Still loading', action: 'Try again' } }))).toBe(false);
  expect(then({ status: 'failed', items: [], document: null })).toBe(false);
  expect(then(starting, { items: [{}] })).toBe(false);
});

test('it does not come back while the chat is open, and a chat that was not beside has none', () => {
  expect(through(['beside', starting], ['open', text], ['open', starting])).toEqual([true, false, false]);
  expect(through(['open', null], ['open', starting], ['open', text])).toEqual([false, false, false]);
  // Beside again after its computer's side ended.
  const again = through(['open', text], ['beside', text], ['beside', starting], ['open', starting]);
  expect(again).toEqual([false, false, true, true]);
});
