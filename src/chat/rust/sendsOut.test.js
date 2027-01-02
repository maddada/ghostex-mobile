import { afterAll, beforeEach, expect, mock, test } from 'bun:test';

const listeners = new Set();
let connected = false;
const realNative = { ...(await import('../../../modules/ghostex-native/src')) };
mock.module('../../../modules/ghostex-native/src', () => ({
  ...realNative,
  GhostexNative: {
    addListener: (_, listener) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
    isConnected: async () => connected,
  },
}));
afterAll(() => {
  mock.module('../../../modules/ghostex-native/src', () => realNative);
});
const { giveUpSend, noteDelivery, untilConnected, whileOut } = await import('./sendsOut');

const SEND = 'sendSessionChatMessage';
const message = { text: 'Hello', sendRequestId: 'id-1' };
const say = (machineId, state) => listeners.forEach((listener) => listener({ machineId, state }));
/** Whether `going` is over after everything that can happen now has happened. */
const over = (going) => Promise.race([going.then(() => true), Bun.sleep(5).then(() => false)]);
beforeEach(() => {
  connected = false;
  giveUpSend('pc', null);
});

test('a message the core took back goes no further, and the same message sent again does', async () => {
  const lost = Promise.withResolvers();
  let first = null;
  const sending = whileOut(message, async (out) => {
    first = out;
    await lost.promise;
    return out.givenUp ? 'stopped' : 'sent';
  });
  giveUpSend('pc', { sendRequestId: 'another' });
  expect(first.givenUp).toBe(false);
  giveUpSend('pc', message);
  lost.resolve();
  expect(await sending).toBe('stopped');
  // Pressed again, the same text goes under the same id.
  expect(await whileOut(message, async (out) => out.givenUp)).toBe(false);
});

test('a request stops once it is for another pairing, and goes on under its own', async () => {
  let pairing = 'first';
  const goes = () => pairing === 'first';
  const send = (params) => whileOut(params, async (out) => (await Bun.sleep(1), out.givenUp ? 'stopped' : 'sent'), goes);
  expect(await send(message)).toBe('sent');
  const going = [send(message), send({ title: 'no message' })];
  pairing = 'second';
  expect(await Promise.all(going)).toEqual(['stopped', 'stopped']);
});

test('a request that is no message is never stopped', async () => {
  expect(await whileOut({ content: 'Hello' }, async (out) => (giveUpSend('pc', {}), out.givenUp))).toBe(false);
});

test('a message goes at once the first time, and after a try without a connection waits for the next one', async () => {
  const out = { givenUp: false };
  expect(await over(untilConnected('pc', SEND, message, out, 1_000))).toBe(true);
  noteDelivery('pc', SEND, message, false);
  const again = untilConnected('pc', SEND, message, out, 1_000);
  expect(await over(again)).toBe(false);
  say('another', 'connected');
  say('pc', 'connecting');
  expect(await over(again)).toBe(false);
  say('pc', 'connected');
  expect(await over(again)).toBe(true);
  expect(listeners.size).toBe(0);
  // Another message, and any other request, is a first try.
  expect(await over(untilConnected('pc', SEND, { sendRequestId: 'id-2' }, out, 1_000))).toBe(true);
  expect(await over(untilConnected('pc', 'readSessionChat', message, out, 1_000))).toBe(true);
});

test('a connection that came up before the repeat is not waited for', async () => {
  noteDelivery('pc', SEND, message, false);
  connected = true;
  expect(await over(untilConnected('pc', SEND, message, { givenUp: false }, 1_000))).toBe(true);
  expect(listeners.size).toBe(0);
});

test('the save of its text waits the same way, by its version', async () => {
  const save = { content: 'Hello', draftVersion: { draftId: 'd', revision: 3 } };
  noteDelivery('pc', 'setSessionChatDraft', save, false);
  const again = untilConnected('pc', 'setSessionChatDraft', save, { givenUp: false }, 20);
  expect(await over(again)).toBe(false);
  const newer = { ...save, draftVersion: { draftId: 'd', revision: 4 } };
  expect(await over(untilConnected('pc', 'setSessionChatDraft', newer, { givenUp: false }, 1_000))).toBe(true);
  // Nobody connects: it is over when its time is, and tries once more.
  await again;
  expect(listeners.size).toBe(0);
});

test('a message taken back stops waiting at once', async () => {
  noteDelivery('pc', SEND, message, false);
  const waiting = whileOut(message, async (out) => {
    await untilConnected('pc', SEND, message, out, 60_000);
    return out.givenUp;
  });
  expect(await over(waiting)).toBe(false);
  giveUpSend('pc', message);
  expect(await waiting).toBe(true);
  // Pressed again by the person, it is a first try once more.
  expect(await over(untilConnected('pc', SEND, message, { givenUp: false }, 1_000))).toBe(true);
});

test('the save of a message that was taken back is given up with it', async () => {
  const draftVersion = { draftId: 'draft-1', revision: 3 };
  await whileOut({ content: 'Hello', draftVersion }, async (out) => {
    giveUpSend('pc', { sendRequestId: 'id-1', draftVersion: { draftId: 'draft-1', revision: 2 } });
    expect(out.givenUp).toBe(false);
    giveUpSend('pc', { sendRequestId: 'id-1', draftVersion });
    expect(out.givenUp).toBe(true);
  });
});
