import type { ChatDocument } from './document';
import { patchDocument } from './document';
import { keeping } from './documentChanges';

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

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

test('a whole document keeps every part that is the same', () => {
  const was = { status: 'ready', queue: { rows: [1, { a: null }] }, dock: { rows: [{ key: 'a', age: '8m' }, { key: 'b' }] } };
  expect(keeping(was, copy(was))).toBe(was);
  const sent = copy(was);
  sent.status = 'working';
  sent.dock.rows[0]!.age = '9m';
  const text = JSON.stringify(sent);
  const next = keeping(was, sent);
  expect(JSON.stringify(next)).toBe(text);
  expect(next.queue).toBe(was.queue);
  expect(next.dock === was.dock).toBe(false);
  expect(next.dock.rows[0] === was.dock.rows[0]).toBe(false);
  expect(next.dock.rows[1]).toBe(was.dock.rows[1]);
  expect(was.dock.rows[0]!.age).toBe('8m');
});

test('rows that came or went leave the others the same', () => {
  const was = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
  const more = keeping(was, copy([{ key: 'n' }, ...was]));
  expect(more.slice(1).every((row, at) => row === was[at])).toBe(true);
  const fewer = keeping(was, copy(was.slice(1)));
  expect(fewer.every((row, at) => row === was[at + 1])).toBe(true);
  expect(fewer.length).toBe(2);
});

test('a part that came, went, or is of another kind is never taken for the same', () => {
  const pairs: [unknown, unknown][] = [
    [{ a: 1 }, { a: 1, b: null }],
    [{ a: 1, b: 2 }, { a: 1 }],
    [{ a: undefined, c: 1 }, { b: undefined, c: 1 }],
    [[1, 2], [1, 2, 3]],
    [[], {}],
    [null, {}],
    [{ a: [] }, { a: {} }],
    [[1, 2], [2, 1]],
  ];
  for (const [was, is] of pairs) {
    const text = JSON.stringify(is);
    const next = keeping(was, is);
    expect(next === was).toBe(false);
    expect(JSON.stringify(next)).toBe(text);
  }
});

