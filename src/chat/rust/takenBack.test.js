/** Run with `bun test src/chat/rust/takenBack.test.js`. */
import { afterAll, expect, mock, test } from 'bun:test';
const real = {};
for (const [name, path] of Object.entries({ client: '../../inventory/client', commands: '../../remote/commands', link: './machine-link', native: '../../../modules/ghostex-native/src' }))
  real[name] = { ...(await import(path)) };
let dial = Promise.withResolvers();
const dialled = [];
const ran = [];
mock.module('../../../modules/ghostex-native/src', () => ({ ...real.native, GhostexNative: { addListener: () => ({ remove() {} }), isConnected: async () => true } }));
mock.module('../../inventory/client', () => ({ ...real.client, ensureConnected: ({ host }) => (dialled.push(host), dial.promise) }));
mock.module('../../remote/commands', () => ({
  ...real.commands,
  execRemoteCommand: async (_, command) => (ran.push(command), { stdout: '{"ok":true,"result":{}}', stderr: '', exitCode: 0 }),
}));
mock.module('./machine-link', () => ({ ...real.link, chatMachineLink: () => ({ route: async () => 'exec' }) }));
afterAll(() => {
  mock.module('../../../modules/ghostex-native/src', () => real.native);
  mock.module('../../inventory/client', () => real.client);
  mock.module('../../remote/commands', () => real.commands);
  mock.module('./machine-link', () => real.link);
});
const { sessionChatRpc } = await import('./transport');
const { giveUpSend } = await import('./sendsOut');
const { useMachinesStore } = await import('../../machines/store');
const before = useMachinesStore.getState();
afterAll(() => useMachinesStore.setState(before, true));

test('a message taken back while SSH connects does not go out', async () => {
  const message = { text: 'Hello', sendRequestId: 'id-taken', projectId: 'P', sessionId: 'S' };
  const going = sessionChatRpc({ id: 'pc', transport: 'ssh' }, 'sendSessionChatMessage', message);
  await Bun.sleep(20);
  expect(ran.length).toBe(0);
  giveUpSend('pc', message);
  dial.resolve();
  await going;
  expect(ran.length).toBe(0);
});

test('a new pairing while SSH connects: the message stays, a read goes on at the address that is saved now', async () => {
  const entry = { id: 'pc', name: 'pc', transport: 'ssh', host: 'before', pairingMark: 'first' };
  useMachinesStore.setState({ machines: [entry] });
  dial = Promise.withResolvers();
  const ids = { projectId: 'P', sessionId: 'S' };
  const sending = sessionChatRpc(entry, 'sendSessionChatMessage', { ...ids, text: 'Hello', sendRequestId: 'id-1' });
  const renaming = sessionChatRpc(entry, 'setSessionTitle', { ...ids, title: 'New' });
  await Bun.sleep(20);
  useMachinesStore.setState({ machines: [{ ...entry, host: 'after', pairingMark: 'second' }] });
  dial.resolve();
  expect((await sending).error.code).toBe('unreachable');
  expect((await renaming).error.code).toBe('unreachable');
  expect(ran.length).toBe(0);
  // The chat that is open still knows the entry from before.
  dialled.length = 0;
  expect((await sessionChatRpc(entry, 'readSessionChat', ids)).error).toBeNull();
  expect(dialled).toEqual(['after']);
});
