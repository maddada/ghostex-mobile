import type { ChatDocument } from './document';
import { patchDocument } from './document';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(value: unknown): void; toEqual(value: unknown): void };

test('a change goes down to single rows, and what did not change stays the same object', () => {
  const rows = [{ key: 'a', age: '8m' }, { key: 'b', age: '8m' }, { key: 'c', age: '8m' }];
  const was = { status: 'ready', leaves: 1, queue: { rows: [1] }, dock: { recent: [1], rows } };
  const text = JSON.stringify(was);
  const next = patchDocument(was as unknown as ChatDocument, {
    base: 1,
    keys: {
      status: { to: 'working' },
      dock: { keys: { done: { to: [] }, rows: { list: [[{ key: 'd' }], [2, 1], [0, 1], [1, { keys: { age: { to: '9m' } }, gone: [] }]] } }, gone: [] },
    },
    gone: ['leaves'],
  }) as unknown as typeof was;
  expect(next as unknown).toEqual({
    status: 'working',
    queue: { rows: [1] },
    dock: { recent: [1], done: [], rows: [{ key: 'd' }, rows[2], rows[0], { key: 'b', age: '9m' }] },
  });
  expect(next.queue).toBe(was.queue);
  expect(next.dock.recent).toBe(was.dock.recent);
  expect(next.dock.rows[2]).toBe(rows[0]!);
  expect(JSON.stringify(was)).toBe(text);
});
