/** Run with `bun test src/chat/rust/takenBack.test.js`. */
import { afterAll, expect, mock, test } from 'bun:test';
const real = {};
for (const [name, path] of Object.entries({ client: '../../inventory/client', commands: '../../remote/commands', link: './machine-link', native: '../../../modules/ghostex-native/src' }))
  real[name] = { ...(await import(path)) };
const dial = Promise.withResolvers();
const ran = [];
mock.module('../../../modules/ghostex-native/src', () => ({ ...real.native, GhostexNative: { addListener: () => ({ remove() {} }), isConnected: async () => true } }));
mock.module('../../inventory/client', () => ({ ...real.client, ensureConnected: () => dial.promise }));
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
