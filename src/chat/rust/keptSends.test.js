// Messages kept on the phone go when their computer is back, also with their chat closed.
import { expect, test } from 'bun:test';

import { chatOfKey, createKeptSends } from './keptSends';

const kept = (id, waits = true) => ({ id, text: id, unsent: { waits, mode: 'send', error: 'Not sent.' } });

/** The phone: its records, the chats that were opened, and what an opened chat does with its messages. */
function phone(records, deliver = (record) => record.filter((message) => !message.unsent?.waits)) {
  const store = new Map(Object.entries(records).map(([key, value]) => [key, JSON.stringify(value)]));
  const it = { store, opened: [], closed: 0, there: true, open: new Set(), time: 0, most: 0 };
  let now = 0;
  const sends = createKeptSends({
    scan: async (prefix) => [...store].filter(([key]) => key.startsWith(prefix)),
    read: async (key) => store.get(key) ?? null,
    write: async (key, record) => void store.set(key, record),
    isOpen: (_machine, { sessionId }) => it.open.has(sessionId),
    open: (machineId, chat) => {
      it.opened.push(chat.sessionId);
      it.most = Math.max(it.most, it.opened.length - it.closed);
      const key = `remote-${machineId}:${chat.projectId}:${chat.sessionId}`;
      const left = deliver(JSON.parse(store.get(key)));
      if (left.length > 0) store.set(key, JSON.stringify(left));
      else store.delete(key);
      return () => void (it.closed += 1);
    },
    isThere: () => it.there,
    pause: async (ms) => void (now += ms),
    now: () => (it.time = now),
  });
  return Object.assign(it, sends);
}

test('only the chats with a kept message are opened, one after the other, and closed again', async () => {
  const it = phone({
    'remote-pc:P1:S1': [kept('a'), kept('b')],
    'remote-pc:P1:S2': [kept('c', false)],
    'remote-pc:P2:S3': [kept('d')],
    'remote-pc2:P1:S4': [kept('e')],
  });
  await it.send('pc');
  expect(it.opened).toEqual(['S1', 'S3']);
  expect([it.closed, it.most]).toEqual([2, 1]);
  await it.send('pc');
  expect(it.opened).toEqual(['S1', 'S3']);
});

test('a chat that is open sends its own', async () => {
  const it = phone({ 'remote-pc:P1:S1': [kept('a')] });
  it.open.add('S1');
  await it.send('pc');
  expect(it.opened).toEqual([]);
});

test('a chat stays open until its message is delivered, not only until it left', async () => {
  const it = phone({ 'remote-pc:P1:S1': [kept('a')] }, () => [{ id: 'a', text: 'a' }]);
  const done = it.send('pc');
  for (let i = 0; i < 40; i += 1) await Promise.resolve();
  expect(it.closed).toBe(0);
  it.store.delete('remote-pc:P1:S1');
  await done;
  expect(it.closed).toBe(1);
});

test('it is closed when the message is refused, when the computer is away again, and after two minutes', async () => {
  const refused = phone({ 'remote-pc:P1:S1': [kept('a')] }, () => [kept('a', false)]);
  await refused.send('pc');
  expect(refused.closed).toBe(1);
  expect(refused.time).toBeLessThan(5_000);
  const stuck = phone({ 'remote-pc:P1:S1': [kept('a')] }, (record) => record);
  await stuck.send('pc');
  expect([stuck.closed, stuck.time]).toEqual([1, 120_000]);
  const away = phone({ 'remote-pc:P1:S1': [kept('a')], 'remote-pc:P1:S2': [kept('b')] }, (record) => {
    away.there = false;
    return record;
  });
  await away.send('pc');
  expect([away.opened, away.closed]).toEqual([['S1'], 1]);
});

test('a message that was on its way when the app closed goes too, and not to another computer', async () => {
  const onItsWay = { id: 'a', text: 'a', goes: { mode: 'send', waits: true } };
  const it = phone({ 'remote-pc:P1:S1': [onItsWay] }, (record) => record.filter((message) => !message.goes));
  await it.send('pc');
  expect([it.opened, it.closed]).toEqual([['S1'], 1]);
  const other = phone({ 'remote-pc:P1:S1': [onItsWay] });
  await other.leaveToPerson('pc');
  await other.send('pc');
  expect(other.opened).toEqual([]);
  expect(JSON.parse(other.store.get('remote-pc:P1:S1'))).toEqual([{ id: 'a', text: 'a' }]);
});

test('a second sign meanwhile opens nothing twice, and looks once more afterwards', async () => {
  const it = phone({ 'remote-pc:P1:S1': [kept('a')] });
  const first = it.send('pc');
  it.store.set('remote-pc:P1:S9', JSON.stringify([kept('z')]));
  await Promise.all([first, it.send('pc')]);
  expect(it.opened.toSorted()).toEqual(['S1', 'S9']);
});

test('an entry that is another computer now gets nothing by itself', async () => {
  const it = phone({ 'remote-pc:P1:S1': [kept('a')] });
  await it.leaveToPerson('pc');
  await it.send('pc');
  expect(it.opened).toEqual([]);
  expect(JSON.parse(it.store.get('remote-pc:P1:S1'))[0].unsent.error).toBe('Not sent.');
});

test('the chat is read from its key', () => {
  expect(chatOfKey('remote-pc:', 'remote-pc:P1:S1')).toEqual({ projectId: 'P1', sessionId: 'S1' });
  expect(chatOfKey('remote-pc:', 'remote-pc:P1:S1~page')).toEqual({ projectId: 'P1', sessionId: 'S1', pageBox: 'page' });
  expect(chatOfKey('remote-pc:', 'remote-pc:P1')).toBeNull();
  expect(chatOfKey('remote-pc:', 'remote-pc:P1:S1:x')).toBeNull();
});
