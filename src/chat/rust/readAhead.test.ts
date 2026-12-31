import { expect, test } from 'bun:test';

import { nextToRead } from './readAhead';

const chat = (key: string, activity: string, working = false) => ({ key, activity, working });
const MINUTE = 60_000;

test('the three newest chats are read once, one after the other', () => {
  const chats = ['a', 'b', 'c', 'd'].map((key) => chat(key, '1'));
  const read = new Map<string, { activity: string; at: number }>();
  const order: string[] = [];
  for (let next = nextToRead(chats, read, 0); next !== null; next = nextToRead(chats, read, 0)) {
    order.push(next.key);
    read.set(next.key, { activity: next.activity, at: 0 });
  }
  expect(order).toEqual(['a', 'b', 'c']);
});

test('a chat is read again once it has something new, and one that keeps working only now and then', () => {
  const read = new Map([['a', { activity: '1', at: 0 }]]);
  expect(nextToRead([chat('a', '1')], read, 60 * MINUTE)).toBeNull();
  expect(nextToRead([chat('a', '2')], read, 1)?.key).toBe('a');
  expect(nextToRead([chat('a', '2', true)], read, MINUTE)).toBeNull();
  expect(nextToRead([chat('a', '2', true)], read, 3 * MINUTE)?.key).toBe('a');
});
