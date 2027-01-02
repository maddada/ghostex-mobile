// The phone put a new SSH connection in the place of a slow one, which runs on for what it still owes.
import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { reactNative } from '../../../test/setup';
import { currentSlot, setCurrentSlot } from '../../../modules/ghostex-native/src/connectionSlots';

const heard = [];
const native = {
  addListener: (name, listener) => void (name === 'onConnectionState' && heard.push(listener)),
  // Each connection has its own forwards: the port says which one a request or a socket goes over.
  startPortForward: async (id) => ({ localPort: portOf(currentSlot(id)) }),
  stopPortForward: async () => undefined,
  // The old connection says nothing to what is asked beside the chat; the new one is fast.
  exec: async (id) =>
    id.includes('#') ? { exitCode: 0, stdout: 'x'.repeat(128 * 1024), stderr: '' } : new Promise(() => undefined),
};
const portOf = (slot) => 1000 + Number(/#(\d)$/.exec(slot)?.[1] ?? 1);
const real = {
  store: { ...(await import('../../machines/store')) },
  native: { ...(await import('../../../modules/ghostex-native/src')) },
};
const replacedAt = new Map();
mock.module('react-native', () => ({
  ...reactNative,
  AppState: { currentState: 'active', addEventListener: () => ({}) },
  Platform: { ...reactNative.Platform, OS: 'ios' },
}));
mock.module('../../../modules/ghostex-native/src', () => ({ GhostexNative: native }));
mock.module('../../inventory/client', () => ({ ensureConnected: async () => {} }));
// Loaded after the stand-ins above: it brings the chat link with it.
real.connection = { ...(await import('../../remote/connection')) };
mock.module('../../remote/connection', () => ({
  ...real.connection,
  replacedByPhoneSince: (id, since) => (replacedAt.get(id) ?? -1) >= since,
}));
mock.module('../../machines/store', () => ({ ...real.store, machineNameById: String }));
mock.module('../../app/appLog', () => ({ logAppEvent: () => {} }));
mock.module('../../remote/connectionTrace', () => ({
  noteGxserverVersion() {},
  readGxserverVersion() {},
  routeLabel: () => 'SSH',
}));
// A compressed frame is its text's bytes here.
mock.module('../../remote/inflate', () => ({
  FrameInflater: class {
    frame(data) {
      return new TextDecoder().decode(data);
    }
  },
}));
mock.module('../../cloudBoxes/boxLink', () => ({ boxForward() {}, boxHandshake() {}, closeBoxForward() {} }));
mock.module('../../cloudBoxes/store', () => ({
  cloudBoxEntryOfMachine: (id) => (id.startsWith('box-') ? { homeMachineId: 'home' } : null),
  homeMachineOf: () => null,
}));
mock.module('../../cloudBoxes/types', () => ({ isCloudBoxMachineId: () => false, isReachable: () => true }));
mock.module('../../demo/identity', () => ({ isDemoMachine: () => false }));
let capabilities = [];
/** What asking for the way to gxserver waits for. */
let wayKnown = Promise.resolve();
mock.module('./serverEndpoint', () => ({
  ENDPOINT_TIMEOUT_MS: 20000,
  forgetCachedServerEndpoint() {},
  GXSERVER_FORWARD_HOST: '',
  knownCapabilities: () => [],
  noteServerEndpointIdentity() {},
  probeServerHealth() {},
  readServerEndpoint() {},
  tryFastPathServerEndpoint: async () => {
    await wayKnown;
    return { capabilities, port: 1234, authToken: 't', confirmed: Promise.resolve(true) };
  },
}));
afterAll(() => {
  mock.module('react-native', () => reactNative);
  mock.module('../../machines/store', () => real.store);
  mock.module('../../remote/connection', () => real.connection);
  mock.module('../../../modules/ghostex-native/src', () => real.native);
});

const { chatMachineLink, chatWritesEnd, onChatLinkSuspect } = await import('./machine-link');
const { SessionChatStream, sessionChatRpc } = await import('./transport');
const { readComputerChat } = await import('../../notifications/answerDirect');
const { letOldFinish, oldConnectionRuns } = await import('../../remote/oldConnection');
const { lineBroughtAt, linkProgressAt, transferDefers } = await import('../../remote/linkActivity');
const original = { WebSocket: globalThis.WebSocket, fetch: globalThis.fetch };
let sockets = [];
/** Requests by the port they went over, each with how to answer it. */
let requests = [];
beforeEach(() => {
  sockets = [];
  requests = [];
  globalThis.WebSocket = class {
    constructor(url) {
      this.url = new URL(url);
      this.port = Number(this.url.port);
      this.sent = [];
      sockets.push(this);
    }
    send(text) {
      this.sent.push(JSON.parse(text));
    }
    close() {
      this.closed = true;
    }
  };
  globalThis.fetch = (url, { body, signal }) =>
    new Promise((resolve, reject) => {
      const request = { port: Number(new URL(url).port), method: url.split('/api/')[1], params: JSON.parse(body).params };
      request.answer = (result) =>
        resolve({ ok: true, status: 200, text: async () => JSON.stringify({ ok: true, result }) });
      request.lose = () => reject(new Error('the connection was lost'));
      signal.addEventListener('abort', () => {
        request.off = true;
        reject(new Error('aborted'));
      });
      requests.push(request);
    });
});
const links = [];
afterEach(() => {
  for (const chats of links.splice(0)) {
    for (const { projectId, sessionId } of [...chats.followers.values()]) chats.unfollow(projectId, sessionId);
  }
  Object.assign(globalThis, original);
});
const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(there) {
  for (let turn = 0; turn < 400 && !there(); turn += 1) await settle(5);
  expect(there()).toBeTruthy();
}

let machines = 0;
/** An open chat over the first connection; `loaded` says whether its snapshot has come. */
async function openChat(offers, loaded) {
  capabilities = offers;
  machines += 1;
  const id = `moves-${machines}`;
  const chats = chatMachineLink({ id, transport: 'ssh' });
  links.push(chats);
  const frames = [];
  chats.follow('P', 'S', 300, (frame) => frames.push(frame.seq));
  await until(() => sockets.length === 1);
  sockets[0].onopen();
  if (loaded) sockets[0].onmessage(chat(1));
  return { id, chats, frames };
}
const chat = (seq) => ({
  data: JSON.stringify({
    type: 'sessionChatSnapshot',
    protocolVersion: 1,
    serverId: 'S',
    projectId: 'P',
    sessionId: 'S',
    epoch: 1,
    seq,
  }),
});

/** Puts a new connection in the place of the one in use, as `putInUse` does. Returns what became of the old one. */
function change(id, nth) {
  const from = currentSlot(id);
  const old = { closed: false };
  // It may end only after this test, and then has nothing to do with the next one's.
  const [ownSockets, ownRequests] = [sockets, requests];
  replacedAt.set(id, Date.now());
  setCurrentSlot(id, `${id}#${nth}`);
  const told = letOldFinish(
    id,
    from,
    () => {
      old.closed = true;
      // Everything on it ends with it.
      for (const socket of ownSockets) {
        if (socket.port !== portOf(from) || socket.closed) continue;
        socket.closed = true;
        socket.onclose?.();
      }
      for (const request of ownRequests) if (request.port === portOf(from)) request.lose();
    },
    () => (old.answered = true),
  );
  for (const state of ['disconnected', 'connected']) for (const listener of heard) listener({ machineId: id, state });
  told();
  return old;
}

test('a message on its way goes out once more over the new connection, under the same id', async () => {
  const { id, chats } = await openChat(['firstMessages', 'sendRequestLedger'], true);
  const message = { text: 'Hello', sendRequestId: 'id-1' };
  const sent = chats.rpc('sendSessionChatMessage', message, 20_000);
  await until(() => requests.length === 1);
  const old = change(id, 2);
  await until(() => requests.length === 2);
  expect(requests.map(({ port, params }) => [port, params])).toEqual([
    [1001, message],
    [1002, message],
  ]);
  requests[1].answer({ queued: true });
  expect((await sent).error).toBeNull();
  await until(() => old.closed);
  expect(requests.length).toBe(2);
});

test('what must not go out twice stays on the old connection, and its answer still arrives', async () => {
  const { id, chats } = await openChat(['firstMessages', 'sendRequestLedger'], true);
  const answered = chats.rpc('answerSessionChatApproval', { allow: true }, 20_000);
  await until(() => requests.length === 1);
  const old = change(id, 2);
  await settle(50);
  expect(old.closed).toBe(false);
  requests[0].answer({ allowed: true });
  expect(await answered).toEqual({ result: { allowed: true }, error: null });
  await until(() => old.closed);
  expect(old.answered).toBe(true);
  expect(requests.length).toBe(1);
});

/** The chat's socket is gone, and the next one is not due yet: as after a connection that died. */
const losesSocket = async () => {
  const socket = sockets.at(-1);
  socket.closed = true;
  socket.onclose();
  await settle(0);
};

test('without a socket too, what was asked before goes out over the new connection and frees its place', async () => {
  const { id, chats } = await openChat(['firstMessages', 'sendRequestLedger'], true);
  const message = { text: 'Hello', sendRequestId: 'id-2' };
  const skills = chats.rpc('readSessionChatSkills', { projectId: 'P' }, 20_000);
  const sent = chats.rpc('sendSessionChatMessage', message, 20_000);
  await until(() => requests.length === 2);
  await losesSocket();
  change(id, 2);
  await until(() => requests.length === 4);
  // The phone lets five requests to a computer run at a time: none of the old ones may hold a place.
  expect(requests.map(({ port, method, off }) => [port, method, off === true])).toEqual([
    [1001, 'readSessionChatSkills', true],
    [1001, 'sendSessionChatMessage', true],
    [1002, 'readSessionChatSkills', false],
    [1002, 'sendSessionChatMessage', false],
  ]);
  expect(requests[3].params).toEqual(message);
  requests[2].answer({ skills: [] });
  requests[3].answer({ queued: true });
  expect((await skills).error).toBeNull();
  expect((await sent).error).toBeNull();
  expect(requests.length).toBe(4);
});

test('without a socket too, what must not go out twice stays on the old connection', async () => {
  const { id, chats } = await openChat(['firstMessages'], true);
  // This computer keeps no ledger of what was sent, so the message could arrive twice.
  const sent = chats.rpc('sendSessionChatMessage', { text: 'Hello', sendRequestId: 'id-3' }, 20_000);
  await until(() => requests.length === 1);
  await losesSocket();
  change(id, 2);
  await settle(60);
  expect(requests.map(({ port, off }) => [port, off === true])).toEqual([[1001, false]]);
  requests[0].answer({ queued: true });
  expect((await sent).error).toBeNull();
  expect(requests.length).toBe(1);
});

test('two changes without a socket: each connection had the message once, and it is handed back at once', async () => {
  const { id, chats } = await openChat(['firstMessages', 'sendRequestLedger'], true);
  const message = { text: 'Hello', sendRequestId: 'id-4' };
  const sent = chats.request('sendSessionChatMessage', message, 20_000);
  await until(() => requests.length === 1);
  await losesSocket();
  change(id, 2);
  await until(() => requests.length === 2 && sockets.length === 2);
  await losesSocket();
  change(id, 3);
  // The caller sends it as a command over the newest connection then, under the same id (transport.ts).
  expect(await sent).toEqual({ kind: 'fallBack' });
  expect(requests.map(({ port, params, off }) => [port, params, off === true])).toEqual([
    [1001, message, true],
    [1002, message, true],
  ]);
});

test('a picture nearly here over the old connection counts, and a dead one does not hold it up', async () => {
  const slow = await openChat(['firstMessages'], true);
  const picture = slow.chats.rpc('readSessionChatImage', { id: 1 }, 60_000);
  await until(() => requests.length === 1);
  const old = change(slow.id, 2);
  await until(() => requests.length === 2);
  requests[0].answer('old');
  expect((await picture).result).toBe('old');
  await until(() => old.closed);

  requests.length = 0;
  const dead = await openChatAgain();
  const other = dead.chats.rpc('readSessionChatImage', { id: 1 }, 60_000);
  await until(() => requests.length === 1);
  change(dead.id, 2);
  await until(() => requests.length === 2);
  requests[1].answer('new');
  expect((await other).result).toBe('new');
});
const openChatAgain = async () => {
  sockets.length = 0;
  return openChat(['firstMessages'], true);
};

test('a snapshot nearly here over the old connection wins, and the chat then moves', async () => {
  const { id, frames } = await openChat(['firstMessages', 'chatResume'], false);
  const old = change(id, 2);
  await until(() => sockets.length === 2);
  expect(sockets.map(({ port }) => port)).toEqual([1001, 1002]);
  expect(sockets[0].closed).toBeUndefined();
  sockets[0].onmessage(chat(7));
  expect(frames).toEqual([7]);
  // It goes on from there over the new connection.
  await until(() => sockets.length === 3);
  expect(sockets[2].port).toBe(1002);
  expect(JSON.parse(sockets[2].url.searchParams.get('first'))[0].resume).toBeTruthy();
  expect(sockets[1].closed).toBe(true);
  await until(() => old.closed);
});

test('the chat moves right after its snapshot, also while the old connection still owes something else', async () => {
  const { id, chats } = await openChat(['firstMessages', 'sendRequestLedger'], false);
  const approval = chats.rpc('answerSessionChatApproval', { allow: true }, 20_000);
  await until(() => requests.length === 1);
  const old = change(id, 2);
  await until(() => sockets.length === 2);
  sockets[0].onmessage(chat(7));
  await until(() => sockets.length === 3);
  expect(sockets[2].port).toBe(1002);
  expect(old.closed).toBe(false);
  requests[0].answer({ allowed: true });
  expect((await approval).error).toBeNull();
  await until(() => old.closed);
});

test('over a dead old connection the new one brings the chat, and no smaller message takes its place', async () => {
  const { id, frames, chats } = await openChat(['firstMessages'], false);
  const old = change(id, 2);
  await until(() => sockets.length === 2);
  sockets[1].onmessage({ data: '{"type":"eventStreamReady"}' });
  sockets[1].onmessage({ data: '{"type":"agentModelCatalogChanged","catalog":{"a":1}}' });
  expect(sockets[0].closed).toBeUndefined();
  sockets[1].onmessage(chat(3));
  expect(frames).toEqual([3]);
  expect(sockets[0].closed).toBe(true);
  expect(chats.socketUp()).toBe(true);
  await until(() => old.closed);
  // The catalog that came before the chat counts as well.
  expect(chats.modelCatalog).toEqual({ a: 1 });
});

test('the old connection ends in the middle: the chat opens over the new one at once', async () => {
  const { id, frames } = await openChat(['firstMessages'], false);
  change(id, 2);
  await until(() => sockets.length === 2);
  sockets[0].onclose();
  await until(() => sockets.length === 3);
  expect(sockets[2].port).toBe(1002);
  sockets[2].onopen();
  sockets[2].onmessage(chat(4));
  expect(frames).toEqual([4]);
});

test('two changes shortly after each other: the chat ends up on the newest connection, with one socket', async () => {
  const { id, frames } = await openChat(['firstMessages'], false);
  const first = change(id, 2);
  await until(() => sockets.length === 2);
  const second = change(id, 3);
  // It still owes the chat, and may bring it.
  expect(first.closed).toBe(false);
  await until(() => sockets.some(({ port }) => port === 1003));
  const newest = sockets.filter(({ port }) => port === 1003).at(-1);
  newest.onopen?.();
  newest.onmessage(chat(5));
  expect(frames).toEqual([5]);
  await until(() => first.closed && second.closed);
  await settle(50);
  expect(sockets.filter(({ closed, port }) => closed !== true && port !== 1001).map(({ port }) => port)).toEqual([1003]);
  expect(oldConnectionRuns(id)).toBe(false);
});

test('two changes: the chat nearly here over the middle connection counts, and then moves to the newest', async () => {
  const { id, frames } = await openChat(['firstMessages'], false);
  change(id, 2);
  await until(() => sockets.length === 2);
  const middle = change(id, 3);
  await until(() => sockets.length === 3);
  expect(sockets.map(({ port, closed }) => [port, closed])).toEqual([[1001, undefined], [1002, undefined], [1003, undefined]]);
  expect(middle.closed).toBe(false);
  sockets[1].onmessage(chat(6));
  expect(frames).toEqual([6]);
  await until(() => sockets.length === 4);
  expect(sockets.map(({ port, closed }) => [port, closed === true])).toEqual([[1001, true], [1002, true], [1003, true], [1003, false]]);
  await until(() => middle.closed);
});

test('what still comes over the old connection is no sign that the new one lives', async () => {
  const { id, frames } = await openChat(['firstMessages'], false);
  change(id, 2);
  await until(() => sockets.length === 2);
  const before = linkProgressAt(id);
  await settle(20);
  sockets[0].onmessage({ data: JSON.stringify({ type: 'eventStreamReady' }) });
  expect(linkProgressAt(id)).toBe(before);
  sockets[1].onmessage(chat(3));
  expect(frames).toEqual([3]);
  expect(linkProgressAt(id)).toBeGreaterThan(before);
});

test('nor is its chat, not even after the move, but the 15 s for a slow line begin anew with it', async () => {
  const { id, frames } = await openChat(['firstMessages'], false);
  change(id, 2);
  await until(() => sockets.length === 2);
  const before = linkProgressAt(id);
  await settle(60);
  sockets[0].onmessage({ data: JSON.stringify({ type: 'eventStreamReady' }) });
  const brought = lineBroughtAt(id);
  expect(brought).toBeGreaterThan(before);
  // The chat was asked for over the new one 60 ms before.
  expect(transferDefers(id, brought + 14_990)).toBe(true);
  expect(transferDefers(id, brought + 15_010)).toBe(false);
  sockets[0].onmessage(chat(4));
  expect(frames).toEqual([4]);
  await until(() => sockets.length === 3);
  expect(linkProgressAt(id)).toBe(before);
});

test('after two changes the chat of the middle connection is no sign that the newest one lives', async () => {
  const { id, frames } = await openChat(['firstMessages'], false);
  change(id, 2);
  await until(() => sockets.length === 2);
  change(id, 3);
  await until(() => sockets.length === 3);
  const before = linkProgressAt(id);
  await settle(20);
  sockets[1].onmessage(chat(6));
  expect(frames).toEqual([6]);
  await until(() => sockets.length === 4);
  expect(linkProgressAt(id)).toBe(before);
});

test('a question from before the change does not make the new connection suspect, one from after it does', async () => {
  native.linkStats = async () => ({ bytesIn: 5_000 });
  const { id, chats } = await openChat(['firstMessages', 'sendRequestLedger'], false);
  const suspected = [];
  const stop = onChatLinkSuspect((machineId) => void (machineId === id && suspected.push(Date.now())));
  // What must not go out twice stays on the old connection.
  void chats.rpc('answerSessionChatApproval', { allow: true }, 20_000);
  await until(() => requests.length === 1);
  await settle(100);
  change(id, 2);
  await settle(1_400);
  expect(suspected).toEqual([]);

  const askedAt = Date.now();
  void chats.rpc('answerSessionChatApproval', { allow: true }, 20_000);
  await settle(300);
  // On a slow line its answer may wait behind this one. So the look comes a second later, but it does come.
  sockets[0].onmessage({ data: JSON.stringify({ type: 'eventStreamReady' }) });
  await settle(1_500);
  stop();
  delete native.linkStats;
  for (const request of requests) request.answer({ allowed: true });
  expect(suspected.length).toBe(1);
  expect(suspected[0] - askedAt).toBeGreaterThanOrEqual(1_290);
});

test('a picture whose pieces keep coming may take longer than its limit, one that brings nothing may not', async () => {
  const { chats } = await openChat(['firstMessages'], true);
  const text = JSON.stringify({ ok: true, result: { base64: 'x'.repeat(1_000), name: '€'.repeat(23_000) } });
  const bytes = new TextEncoder().encode(text);
  const reply = (piecesEvery) => (_url, { signal }) => {
    const body = new ReadableStream({
      async start(controller) {
        signal.addEventListener('abort', () => controller.error(new Error('aborted')));
        // Three bytes a character, so most pieces end inside one.
        const size = 10_000;
        for (let at = 0; at < bytes.length && !signal.aborted; at += size) {
          await settle(piecesEvery);
          if (!signal.aborted) controller.enqueue(bytes.slice(at, at + size));
        }
        if (!signal.aborted) controller.close();
      },
    });
    return Promise.resolve(new Response(body));
  };
  globalThis.fetch = reply(30);
  const slow = await chats.rpc('readSessionChatImage', { path: '/a.png' }, 60);
  expect(slow.error).toBeNull();
  expect(slow.result).toEqual(JSON.parse(text).result);
  globalThis.fetch = reply(500);
  expect((await chats.rpc('readSessionChatImage', { path: '/a.png' }, 60)).error).not.toBeNull();
});

test('the second socket of a return to the app, opened before the change, may bring the chat compressed', async () => {
  const { id, chats, frames } = await openChat(['firstMessages', 'linkCompression'], false);
  chats.checkResumedSocket();
  await until(() => sockets.length === 2);
  change(id, 2);
  await until(() => sockets.length === 3);
  expect(sockets.map(({ port }) => port)).toEqual([1001, 1001, 1002]);
  sockets[1].onmessage({ data: new TextEncoder().encode(chat(5).data).buffer });
  expect(frames).toEqual([5]);
  // And the chat moves on to the new connection.
  await until(() => sockets.length === 4);
  expect(sockets.map(({ port, closed }) => [port, closed === true])).toEqual([[1001, true], [1001, true], [1002, true], [1002, false]]);
});

test('a computer that takes no first messages has its socket replaced at once, as before', async () => {
  const { id } = await openChat(['chatResume'], false);
  change(id, 2);
  await until(() => sockets.length === 2);
  expect(sockets[0].closed).toBe(true);
  expect(sockets[1].port).toBe(1002);
});

/** Whether something the person sent is on its way to this computer. */
const onItsWay = (id) => chatWritesEnd(id) !== null;

test('a message is on its way from the first moment until it is answered, and a read never is', async () => {
  const way = Promise.withResolvers();
  wayKnown = way.promise;
  const machine = { id: 'writes', transport: 'ssh' };
  const read = sessionChatRpc(machine, 'readSessionChatSkills', {});
  expect(onItsWay('writes')).toBe(false);
  const sent = sessionChatRpc(machine, 'sendSessionChatMessage', { text: 'Hello', sendRequestId: 'id-9' });
  // Still waiting to hear where gxserver is: no request is out yet.
  expect([onItsWay('writes'), requests.length]).toEqual([true, 0]);
  let over = 0;
  void chatWritesEnd('writes').then(() => (over += 1));
  void chatWritesEnd('writes').then(() => (over += 1));
  way.resolve();
  await until(() => requests.length === 2);
  expect([onItsWay('writes'), over]).toEqual([true, 0]);
  requests.find(({ method }) => method === 'sendSessionChatMessage').answer({ queued: true });
  expect((await sent).error).toBe(null);
  await settle(5);
  // Everyone who waits hears of it.
  expect([onItsWay('writes'), over]).toEqual([false, 2]);
  requests.find(({ method }) => method === 'readSessionChatSkills').answer({});
  await read;
});

test("a Cloud Box's message counts for the computer whose connection carries it, also when it fails", async () => {
  const { chats } = await openChat(['firstMessages', 'sendRequestLedger'], true);
  const box = chatMachineLink({ id: 'box-1', transport: 'ssh' });
  await box.route();
  const sent = box.rpc('sendSessionChatMessage', { text: 'Hello', sendRequestId: 'id-10' }, 50);
  await until(() => requests.length === 1);
  expect([onItsWay('box-1'), onItsWay('home'), onItsWay(chats.machine.id)]).toEqual([true, true, false]);
  expect((await sent).error.code).toBe('unreachable');
  expect([onItsWay('box-1'), onItsWay('home')]).toEqual([false, false]);
});

test('an answer given from a notification counts until its word is there', async () => {
  const link = {
    gxserverLink: async () => ({ localPort: 1001, authToken: 't' }),
    rpc: async () => ({ error: null, result: {} }),
  };
  const wait = { machine: { id: 'asks' }, projectId: 'P', sessionId: 'S' };
  const { send } = await readComputerChat(link, wait, 1_000);
  const answered = send({ kind: 'approve' }, 40);
  expect([requests.length, onItsWay('asks')]).toEqual([1, true]);
  // Nobody answers it in time.
  expect(await answered).toBe('noReply');
  expect(onItsWay('asks')).toBe(false);
});

test('what the app asks on its own is never something of the person on its way', async () => {
  await openChat(['firstMessages', 'sendRequestLedger'], true);
  const link = chatMachineLink({ id: 'own', transport: 'ssh' });
  await link.route();
  const own = [
    ['pairedDevices', {}],
    ['holdSessionChatGrid', { release: true }],
    ['readInbox', {}],
    ['listApprovalRequests', {}],
    ['cloudBoxes', { action: 'list' }],
  ];
  const asked = own.map(([method, params]) => link.rpc(method, params, 1_000));
  await until(() => requests.length === own.length);
  expect(onItsWay('own')).toBe(false);
  const stopped = link.rpc('cloudBoxes', { action: 'stop' }, 1_000);
  await until(() => requests.length === own.length + 1);
  expect(onItsWay('own')).toBe(true);
  for (const request of requests) request.answer({});
  await Promise.all([...asked, stopped]);
});

/** A chat whose socket opens while its first read is still out, and what it asked that socket for. */
async function readsFirst(offers) {
  capabilities = offers;
  machines += 1;
  const machine = { id: `moves-${machines}`, transport: 'ssh' };
  links.push(chatMachineLink(machine));
  const stream = new SessionChatStream(machine, 'P', 'S', { onFrame: () => {}, onConnection: () => {} });
  stream.start(40, true);
  await until(() => sockets.length === 1);
  sockets[0].onopen();
  const ready = () => sockets[0].onmessage({ data: '{"type":"eventStreamReady","serverId":"S","protocolVersion":1}' });
  return { stream, ready, asked: () => sockets[0].sent.map(({ type, limit, resume }) => [type, limit, resume]) };
}
const PLACE = { epoch: 7, seq: 3 };
const FROM_PLACE = [['subscribeSessionChat', 40, { serverId: 'S', ...PLACE }]];
const WHOLE = [['subscribeSessionChat', 40, undefined]];

test('the live stream goes on from where the first read ends', async () => {
  const { stream, ready, asked } = await readsFirst(['chatResume', 'firstMessages']);
  expect(sockets[0].url.searchParams.get('first')).toBeNull();
  ready();
  expect(asked()).toEqual([]);
  stream.goOn(PLACE);
  expect(asked()).toEqual(FROM_PLACE);
  stream.goOn();
  expect(asked().length).toBe(1);
  stream.stop();
});

test('a place waits for the socket to say whose it is', async () => {
  const { stream, ready, asked } = await readsFirst(['chatResume']);
  stream.goOn(PLACE);
  expect(asked()).toEqual([]);
  ready();
  expect(asked()).toEqual(FROM_PLACE);
  stream.stop();
});

test('without a place, or with a computer that knows none, the stream brings the chat itself at once', async () => {
  const none = await readsFirst(['chatResume']);
  none.stream.goOn();
  expect(none.asked()).toEqual(WHOLE);
  none.stream.stop();
  sockets = [];
  const older = await readsFirst([]);
  older.stream.goOn(PLACE);
  expect(older.asked()).toEqual(WHOLE);
  older.stream.stop();
});

test('a first read that nobody answers does not keep the chat from being live', async () => {
  const timers = [];
  const { setTimeout: real } = globalThis;
  globalThis.setTimeout = (run, ms, ...rest) => (ms === 8_000 ? (timers.push(run), 0) : real(run, ms, ...rest));
  try {
    const { stream, asked } = await readsFirst(['chatResume']);
    expect(timers.length).toBe(1);
    expect(asked()).toEqual([]);
    timers[0]();
    expect(asked()).toEqual(WHOLE);
    stream.stop();
  } finally {
    globalThis.setTimeout = real;
  }
});

test('a first read that is still coming in is not asked for a second time', async () => {
  const timers = [];
  const { setTimeout: real } = globalThis;
  const { now } = Date;
  globalThis.setTimeout = (run, ms, ...rest) =>
    ms > 7_000 && ms <= 8_000 ? (timers.push(run), timers.length) : real(run, ms, ...rest);
  let piece;
  let end;
  try {
    const { stream, asked } = await readsFirst(['chatResume']);
    const text = JSON.stringify({ ok: true, result: { messages: [], title: 'x'.repeat(100_000) } });
    const body = new ReadableStream({
      start(controller) {
        piece = (from, to) => controller.enqueue(new TextEncoder().encode(text.slice(from, to)));
        end = () => controller.close();
      },
    });
    globalThis.fetch = async () => new Response(body);
    const answer = links.at(-1).rpc('readSessionChat', { projectId: 'P', sessionId: 'S', limit: 40 }, 60_000);
    await settle(20);
    // Every eight seconds a little of it came.
    for (const [count, seconds] of [[1, 7], [2, 14], [3, 21]]) {
      Date.now = () => now() + seconds * 1_000;
      piece(count * 1_000 - 1_000, count * 1_000);
      await settle(20);
      expect(timers.length).toBe(count);
      timers[count - 1]();
      expect(asked()).toEqual([]);
    }
    // Then nothing more.
    Date.now = () => now() + 30_000;
    timers[3]();
    expect(asked()).toEqual(WHOLE);
    piece(3_000);
    end();
    await answer;
    stream.stop();
  } finally {
    globalThis.setTimeout = real;
    Date.now = now;
  }
});
