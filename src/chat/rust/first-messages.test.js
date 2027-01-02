// The chat subscribes travel with the socket's own request where the computer reads them there (`firstMessages`).
import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { reactNative } from '../../../test/setup';

const appListeners = [];
const app = { currentState: 'active', addEventListener: (_, listener) => appListeners.push(listener) };
const realMachinesStore = { ...(await import('../../machines/store')) };
mock.module('react-native', () => ({
  ...reactNative,
  AppState: app,
  Platform: { ...reactNative.Platform, OS: 'ios' },
}));
mock.module('../../../modules/ghostex-native/src', () => ({
  GhostexNative: { addListener() {}, startPortForward: async () => ({ localPort: 1234 }) },
}));
mock.module('../../inventory/client', () => ({ ensureConnected: async () => {} }));
mock.module('../../machines/store', () => ({ ...realMachinesStore, machineNameById: String }));
mock.module('../../app/appLog', () => ({ logAppEvent: () => {} }));
mock.module('../../remote/connectionTrace', () => ({
  noteGxserverVersion() {},
  readGxserverVersion() {},
  routeLabel: () => 'SSH',
}));
mock.module('../../remote/inflate', () => ({ FrameInflater: class {} }));
mock.module('../../cloudBoxes/boxLink', () => ({ boxForward() {}, boxHandshake() {}, closeBoxForward() {} }));
mock.module('../../cloudBoxes/store', () => ({ cloudBoxEntryOfMachine: () => null, homeMachineOf: () => null }));
mock.module('../../cloudBoxes/types', () => ({ isCloudBoxMachineId: () => false, isReachable: () => true }));
mock.module('../../demo/identity', () => ({ isDemoMachine: () => false }));
let capabilities = [];
mock.module('./serverEndpoint', () => ({
  ENDPOINT_TIMEOUT_MS: 20000,
  forgetCachedServerEndpoint() {},
  GXSERVER_FORWARD_HOST: '',
  knownCapabilities: () => [],
  noteServerEndpointIdentity() {},
  probeServerHealth() {},
  readServerEndpoint() {},
  tryFastPathServerEndpoint: async () => ({ capabilities, port: 1234, authToken: 't', confirmed: Promise.resolve(true) }),
}));
afterAll(() => {
  mock.module('react-native', () => reactNative);
  mock.module('../../machines/store', () => realMachinesStore);
});

const { chatMachineLink } = await import('./machine-link');
const original = globalThis.WebSocket;
let sockets = [];
beforeEach(() => {
  sockets = [];
  globalThis.WebSocket = class {
    sent = [];
    constructor(url) {
      this.url = new URL(url);
      sockets.push(this);
    }
    send(text) {
      this.sent.push(JSON.parse(text));
    }
    close() {
      this.closed = true;
    }
  };
});
const links = [];
afterEach(() => {
  // A link that still follows a chat goes on connecting, and would throw inside another file's test.
  for (const chats of links.splice(0)) {
    for (const { projectId, sessionId } of [...chats.followers.values()]) chats.unfollow(projectId, sessionId);
  }
  globalThis.WebSocket = original;
});
async function socket(count) {
  for (let turn = 0; turn < 200 && sockets.length < count; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  return sockets[count - 1];
}
const first = (opened) => JSON.parse(opened.url.searchParams.get('first') ?? '[]');
let machines = 0;
const link = (offers) => {
  capabilities = offers;
  machines += 1;
  const chats = chatMachineLink({ id: `first-${machines}`, transport: 'ssh' });
  links.push(chats);
  return chats;
};

test('the subscribe rides the request and is not sent again', async () => {
  const chats = link(['firstMessages', 'chatResume']);
  chats.follow('P', 'S', 300, () => {});
  const opened = await socket(1);
  expect(first(opened)).toEqual([
    { type: 'subscribeSessionChat', projectId: 'P', sessionId: 'S', limit: 300, coordinatorThreadsPatch: true },
  ]);
  opened.onopen();
  expect(opened.sent).toEqual([]);
});

test('what changed while the socket opened is put right once it is open', async () => {
  const chats = link(['firstMessages']);
  chats.follow('P', 'stays', 300, () => {});
  chats.follow('P', 'left', 300, () => {});
  const opened = await socket(1);
  expect(first(opened).map((message) => message.sessionId)).toEqual(['stays', 'left']);
  chats.unfollow('P', 'left');
  chats.follow('P', 'stays', 500, () => {});
  chats.follow('P', 'new', 300, () => {});
  opened.onopen();
  expect(opened.sent.map((message) => [message.type, message.sessionId, message.limit])).toEqual([
    ['subscribeSessionChat', 'stays', 500],
    ['subscribeSessionChat', 'new', 300],
    ['unsubscribeSessionChat', 'left', undefined],
  ]);
});

test('a computer that does not read them gets them once the socket is open, as before', async () => {
  const chats = link(['chatResume']);
  chats.follow('P', 'S', 300, () => {});
  const opened = await socket(1);
  expect(opened.url.searchParams.has('first')).toBe(false);
  opened.onopen();
  expect(opened.sent.map((message) => message.type)).toEqual(['subscribeSessionChat']);
});

test('more chats than the request takes: the rest follow once it is open, none twice', async () => {
  const chats = link(['firstMessages']);
  for (let index = 0; index < 20; index += 1) chats.follow('P', `S${index}`, 300, () => {});
  const opened = await socket(1);
  opened.onopen();
  const asked = [...first(opened), ...opened.sent].map((message) => message.sessionId);
  expect(first(opened).length).toBe(16);
  expect(new Set(asked).size).toBe(20);
  expect(asked.length).toBe(20);
});

const snapshot = JSON.stringify({
  type: 'sessionChatSnapshot',
  protocolVersion: 1,
  serverId: 'S',
  projectId: 'P',
  sessionId: 'S',
  epoch: 1,
  seq: 1,
});
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** An open chat whose app goes to the background and comes back. */
async function returned(offers) {
  const frames = [];
  const chats = link(offers);
  chats.follow('P', 'S', 300, (frame) => frames.push(frame));
  const old = await socket(1);
  old.onopen();
  old.onmessage({ data: snapshot });
  const change = appListeners.at(-1);
  app.currentState = 'background';
  change(app.currentState);
  app.currentState = 'active';
  change(app.currentState);
  return { chats, frames, old };
}

test('back in the app on a dead socket: a second one takes over at its first frame', async () => {
  const { chats, frames, old } = await returned(['firstMessages']);
  const second = await socket(2);
  // The old one is kept until the new one speaks.
  expect(old.closed).toBeUndefined();
  second.onmessage({ data: snapshot });
  expect(old.closed).toBe(true);
  expect(chats.socketUp()).toBe(true);
  expect(frames.length).toBe(2);
  expect(first(second).length + second.sent.length).toBe(1);
  // Nothing the old one still says counts.
  old.onmessage({ data: snapshot });
  expect(frames.length).toBe(2);
});

test('back in the app on a slow socket: its answer keeps it, and the second one is dropped', async () => {
  const { frames, old } = await returned(['firstMessages']);
  const second = await socket(2);
  old.onmessage({ data: snapshot });
  expect(second.closed).toBe(true);
  expect(old.closed).toBeUndefined();
  second.onmessage?.({ data: snapshot });
  expect(frames.length).toBe(2);
});

test('back in the app on a socket that answers at once: no second one', async () => {
  const { old } = await returned(['firstMessages']);
  old.onmessage({ data: snapshot });
  await pause(600);
  expect(sockets.length).toBe(1);
});

test('a computer that reads no first messages gets no second socket beside the first', async () => {
  await returned(['chatResume']);
  await pause(600);
  expect(sockets.length).toBe(1);
});
