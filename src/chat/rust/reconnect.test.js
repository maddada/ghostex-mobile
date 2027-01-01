// Run with bun test src/chat/rust/reconnect.test.js. Keep the real chat, command budget and stall timers.
import { afterAll, afterEach, expect, jest, mock, test } from 'bun:test';
import { reactNative } from '../../../test/setup';

const events = [];
const app = { currentState: 'active', addEventListener: (_, listener) => events.push(listener) };
const connections = [];
const native = {
  addListener: (_, listener) => connections.push(listener),
  startPortForward: async () => ({ localPort: 1234 }),
};
let handshake;
const realMachinesStore = { ...(await import('../../machines/store')) };
mock.module('react-native', () => ({ ...reactNative, AppState: app, Platform: { ...reactNative.Platform, OS: 'ios' } }));
mock.module('../../../modules/ghostex-native/src', () => ({ GhostexNative: native }));
mock.module('../../inventory/client', () => ({ ensureConnected: async () => {} }));
const realConnection = { ...(await import('../../remote/connection')) };
let replacedByPhone = false;
mock.module('../../remote/connection', () => ({ ...realConnection, replacedByPhoneSince: () => replacedByPhone }));
mock.module('../../machines/store', () => ({ ...realMachinesStore, machineNameById: String }));
afterAll(() => {
  mock.module('react-native', () => reactNative);
  mock.module('../../machines/store', () => realMachinesStore);
  mock.module('../../remote/connection', () => realConnection);
});
mock.module('../../app/appLog', () => ({ logAppEvent: () => {} }));
mock.module('../../remote/connectionTrace', () => ({
  noteGxserverVersion() {},
  readGxserverVersion() {},
  routeLabel: () => 'Easy Connect',
}));
mock.module('../../remote/inflate', () => ({ FrameInflater: class {} }));
mock.module('../../cloudBoxes/boxLink', () => ({ boxForward() {}, boxHandshake() {}, closeBoxForward() {} }));
mock.module('../../cloudBoxes/store', () => ({ cloudBoxEntryOfMachine: () => null, homeMachineOf: () => null }));
mock.module('../../cloudBoxes/types', () => ({ isCloudBoxMachineId: () => false, isReachable: () => true }));
mock.module('../../demo/identity', () => ({ isDemoMachine: () => false }));
mock.module('./serverEndpoint', () => ({
  ENDPOINT_TIMEOUT_MS: 20000,
  forgetCachedServerEndpoint() {},
  GXSERVER_FORWARD_HOST: '',
  knownCapabilities: () => [],
  noteServerEndpointIdentity() {},
  probeServerHealth() {},
  readServerEndpoint() {},
  tryFastPathServerEndpoint: () => handshake.promise,
}));

const { chatMachineLink, noteChatAttention, onChatLinkStuck, onChatLinkSuspect } = await import('./machine-link');
const { withCommandChannel, commandsWaiting } = await import('../../remote/channelBudget');
const { installStallWatch } = await import('../../remote/stallWatch');
const { linkTransferring, noteLinkProgress } = await import('../../remote/linkActivity');
const original = globalThis.WebSocket;
const flush = globalThis.setImmediate;
const sockets = [];
let stop;
afterEach(() => {
  stop?.();
  globalThis.WebSocket = original;
  sockets.length = 0;
  jest.useRealTimers();
});
async function advance(ms) {
  jest.advanceTimersByTime(ms);
  await new Promise(flush);
}

async function resume(id, connected = true) {
  jest.useFakeTimers();
  handshake = Promise.withResolvers();
  globalThis.WebSocket = class {
    constructor() {
      sockets.push(this);
    }
    send() {}
    close() {}
  };
  const replacements = [];
  stop = onChatLinkStuck((machine) => replacements.push(machine));
  const link = chatMachineLink({ id, transport: 'tailcat' });
  link.watchSilence(() => {});
  link.follow('project', 'session', 10, () => {});
  const change = events.at(-1);
  app.currentState = 'background';
  change(app.currentState);
  await advance(69000);
  app.currentState = 'active';
  change(app.currentState);
  await advance(5000);
  if (connected) for (const emit of connections) emit({ machineId: id, state: 'connected' });
  return { replacements, link };
}

test('a fresh link gets its handshake even when the dial used five seconds', async () => {
  const { replacements, link } = await resume('slow');
  await advance(12000);
  handshake.resolve({ capabilities: [], port: 1234, confirmed: Promise.resolve(true) });
  await advance(0);
  sockets[0].onopen();
  expect(link.silentSince()).toBeNull();
  expect(replacements).toEqual([]);
});

test('a silent fresh link still escalates, even with a hung handshake', async () => {
  const { replacements } = await resume('dead');
  await advance(21000);
  expect(replacements).toEqual(['dead']);
});

test('a slow first list and another read can finish before the stall watch replaces the link', async () => {
  const id = 'large';
  const { replacements } = await resume(id);
  installStallWatch({
    mayRecover: () => true,
    plainShells: () => 0,
    suspect: () => {},
    check: async () => {
      await new Promise((resolve) => setTimeout(resolve, 8000));
      return 'stalled';
    },
    replace: async () => {
      replacements.push('stall');
    },
  });
  const list = Promise.withResolvers();
  const reads = [withCommandChannel(id, 20000, () => list.promise), withCommandChannel(id, 20000, () => list.promise)];
  await advance(1000);
  reads.push(withCommandChannel(id, 20000, async () => 'other'));
  reads.push(
    withCommandChannel(
      id,
      20000,
      async () => {
        handshake.resolve({ capabilities: [], port: 1234, confirmed: Promise.resolve(true) });
        return 'endpoint';
      },
      'handshake',
    ),
  );
  await advance(7000);
  expect(commandsWaiting(id)).toBe(2);
  await advance(8100);
  list.resolve('x'.repeat(418 * 1024));
  const [summary] = await Promise.all(reads);
  expect(summary.length).toBe(418 * 1024);
  await advance(0);
  sockets[0].onopen();
  await advance(10000);
  expect(replacements).toEqual([]);
});

test('the next free command slot goes to endpoint discovery ahead of queued reads', async () => {
  jest.useFakeTimers();
  const order = [];
  const held = Promise.withResolvers();
  const run = (name) =>
    withCommandChannel(
      'queue',
      20000,
      async () => {
        order.push(name);
        if (name === 'busy') await held.promise;
      },
      name === 'endpoint' ? 'handshake' : 'normal',
    );
  const reads = [run('busy'), run('busy')];
  await advance(1000);
  reads.push(run('list'), run('endpoint'));
  held.resolve();
  await Promise.all(reads);
  expect(order).toEqual(['busy', 'busy', 'endpoint', 'list']);
});

test('an answering connection keeps the list and retries just the unopened socket', async () => {
  const { replacements } = await resume('alive');
  handshake.resolve({ capabilities: [], port: 1234, confirmed: Promise.resolve(true) });
  await advance(0);
  await advance(9000);
  noteLinkProgress('alive');
  await advance(11500);
  expect(replacements).toEqual([]);
  expect(sockets.length).toBe(2);
});

test('no new connection still triggers the original foreground recovery at 15 seconds', async () => {
  const { replacements } = await resume('offline', false);
  await advance(9999);
  expect(replacements).toEqual([]);
  await advance(1);
  expect(replacements).toEqual(['offline']);
});

test('a confirmed outage during the first list read still replaces the connection immediately', async () => {
  const id = 'lost';
  const { replacements } = await resume(id);
  installStallWatch({
    mayRecover: () => true,
    plainShells: () => 0,
    suspect: () => {},
    check: async () => 'lost',
    replace: async () => {
      replacements.push('closed');
    },
  });
  const list = Promise.withResolvers();
  const read = withCommandChannel(id, 20000, () => list.promise);
  await advance(8000);
  expect(replacements).toEqual(['closed']);
  list.resolve();
  await read;
});

/** An open chat on `id` whose computer answers an HTTP request after `answersAfterMs`, or never. */
async function openChat(id, answersAfterMs = null, capabilities = []) {
  jest.useFakeTimers();
  // A test may open a second chat: that one's own socket is waited for below.
  sockets.length = 0;
  handshake = Promise.withResolvers();
  handshake.resolve({ capabilities, port: 1234, confirmed: Promise.resolve(true) });
  globalThis.WebSocket = class {
    constructor() {
      sockets.push(this);
    }
    send() {}
    close() {}
  };
  const asked = { count: 0 };
  globalThis.fetch = (_, { signal }) =>
    new Promise((resolve, reject) => {
      asked.count += 1;
      const answer = { ok: true, status: 200, text: async () => '{"ok":true,"result":1}' };
      if (answersAfterMs !== null) setTimeout(() => resolve(answer), answersAfterMs);
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
  const suspected = [];
  const heard = onChatLinkSuspect((machine, reason) => suspected.push([machine, reason]));
  const link = chatMachineLink({ id, transport: 'ssh' });
  const unwatch = link.watchSilence(() => {});
  link.follow('project', 'session', 10, () => {});
  for (let turn = 0; turn < 5 && sockets.length === 0; turn += 1) await advance(0);
  expect(link.current()).toBe('socket');
  const frame = { protocolVersion: 1, serverId: 's', projectId: 'project', sessionId: 'session', epoch: 1, seq: 1 };
  sockets[0].onopen();
  sockets[0].onmessage({ data: JSON.stringify({ type: 'sessionChatSnapshot', ...frame }) });
  stop = () => {
    heard();
    unwatch();
    link.unfollow('project', 'session');
    globalThis.fetch = realFetch;
  };
  return { link, suspected, asked };
}
const realFetch = globalThis.fetch;
async function pass(ms) {
  for (let gone = 0; gone < ms; gone += 50) await advance(50);
}

test('a chat whose connection died has it checked after three seconds, not ten', async () => {
  const { suspected } = await openChat('quiet-dead');
  await pass(2900);
  expect(suspected).toEqual([]);
  await pass(400);
  expect(suspected).toEqual([['quiet-dead', 'a quiet chat got no answer']]);
});

test('a quiet chat whose computer answers is left alone', async () => {
  const { suspected } = await openChat('quiet-fine', 800);
  await pass(15000);
  expect(suspected).toEqual([]);
});

/** Whether the link counts as loading a chat opened after a sleeping one, which never gets a frame, had its time. */
async function loadingAfterSleeping(id, answers) {
  const { link, suspected } = await openChat(id, answers ? 100 : null);
  await pass(100);
  link.follow('project', 'asleep', 10, () => {});
  const asleep = linkTransferring(id);
  await pass(1000);
  if (answers) noteLinkProgress(id);
  await pass(27000);
  const between = linkTransferring(id);
  link.follow('project', 'large', 10, () => {});
  const large = linkTransferring(id);
  // `stop` leaves only the chat of `openChat`.
  link.unfollow('project', 'asleep');
  link.unfollow('project', 'large');
  return { asleep, between, large, suspected };
}

test('a chat opened after a sleeping one counts as loading', async () => {
  const { asleep, between, large } = await loadingAfterSleeping('after-sleeping', true);
  expect({ asleep, between, large }).toEqual({ asleep: true, between: false, large: true });
});

test('a chat opened on a link that brought nothing does not hold off its check', async () => {
  const { asleep, between, large, suspected } = await loadingAfterSleeping('after-sleeping-dead', false);
  expect({ asleep, between, large }).toEqual({ asleep: true, between: false, large: false });
  expect(suspected.length).toBeGreaterThan(0);
});

test('a chat request without an answer has the connection checked, unless anything else came back', async () => {
  const { link, suspected } = await openChat('request');
  await pass(100);
  void link.rpc('setSessionTitle', {}, 20000).catch(() => {});
  await pass(600);
  noteLinkProgress('request');
  await pass(700);
  expect(suspected).toEqual([]);
  void link.rpc('setSessionTitle', {}, 20000).catch(() => {});
  await pass(1100);
  expect(suspected).toEqual([['request', 'a chat request got no answer']]);
});

test('a chat left alone is asked every ten seconds after the first half minute, and at once on a touch', async () => {
  const { asked, suspected } = await openChat('calm', 100);
  await pass(35000);
  const first = asked.count;
  expect(first).toBeGreaterThan(10);
  await pass(60000);
  expect(asked.count - first).toBeLessThanOrEqual(6);
  expect(asked.count - first).toBeGreaterThanOrEqual(5);
  // Halfway between two questions.
  const last = asked.count;
  while (asked.count === last) await pass(50);
  await pass(5000);
  const before = asked.count;
  expect(before).toBe(last + 1);
  noteChatAttention();
  await pass(400);
  expect(asked.count).toBe(before + 1);
  expect(suspected).toEqual([]);
});

/** Calls `method` on a connection that is lost under it; the next one answers. What was asked, and the answer. */
async function lostUnder(id, method, params) {
  const { link } = await openChat(id, 100, ['sendRequestLedger']);
  let closedForwards = 0;
  native.stopPortForward = async () => void (closedForwards += 1);
  const sent = [];
  globalThis.fetch = async (url, { body }) => {
    if (!String(url).endsWith(`/api/${method}`)) return { ok: true, status: 200, text: async () => '{"ok":true}' };
    sent.push(JSON.parse(body));
    if (sent.length === 1) throw new Error('the connection was lost');
    return { ok: true, status: 200, text: async () => '{"ok":true,"result":{"saved":true}}' };
  };
  let answer = null;
  void link.rpc(method, params, 20000).then((settled) => (answer = settled));
  for (let gone = 0; gone < 5000 && answer === null; gone += 50) await advance(50);
  return { sent, answer, closedForwards };
}

test('the save of a message that loses its connection goes again on the new one, as the same version', async () => {
  const draft = { content: 'Hello', draftVersion: { draftId: 'd', revision: 3 } };
  const { sent, answer } = await lostUnder('save', 'setSessionChatDraft', draft);
  expect(answer.error).toBeNull();
  expect(sent.length).toBe(2);
  expect(sent[1]).toEqual(sent[0]);
});

test('a save without a version and any other change are not sent twice', async () => {
  for (const [id, method, params] of [
    ['old-save', 'setSessionChatDraft', { content: 'Hello' }],
    ['title', 'setSessionTitle', { title: 'New' }],
  ]) {
    const { sent, answer } = await lostUnder(id, method, params);
    expect(answer.error.code).toBe('unreachable');
    expect(sent.length).toBe(1);
    stop();
  }
});

test('the request to hold a message goes again under the same id when its answer is lost', async () => {
  const held = { text: 'Hello', sendRequestId: 'id-held' };
  const { sent, answer } = await lostUnder('holder', 'holdSessionChatSend', held);
  expect(sent.map(({ params }) => params)).toEqual([held, held]);
  expect(answer.error).toBeNull();
});

test('a request cut off by the phone moving to a new connection goes again there and leaves its forward open', async () => {
  const message = { text: 'Hello', sendRequestId: 'id-1' };
  replacedByPhone = true;
  const moved = await lostUnder('moved', 'sendSessionChatMessage', message);
  replacedByPhone = false;
  expect(moved.answer.error).toBeNull();
  expect(moved.sent).toEqual([moved.sent[0], moved.sent[0]]);
  expect(moved.closedForwards).toBe(0);
  stop();
  // Lost on the connection still in use, that one is repaired first, as before.
  const lost = await lostUnder('repaired', 'sendSessionChatMessage', message);
  expect(lost.answer.error).toBeNull();
  expect(lost.closedForwards).toBe(1);
});

test('a message taken back while its connection is being made does not go out', async () => {
  const { giveUpSend, whileOut } = await import('./sendsOut');
  const { link } = await openChat('taken', 100, ['sendRequestLedger']);
  const message = { text: 'Hello', sendRequestId: 'id-back' };
  const dial = Promise.withResolvers();
  const before = native.startPortForward;
  native.startPortForward = () => dial.promise;
  const sent = [];
  globalThis.fetch = async (url, { body }) => {
    if (String(url).endsWith('/api/sendSessionChatMessage')) sent.push(JSON.parse(body));
    return { ok: true, status: 200, text: async () => '{"ok":true,"result":{}}' };
  };
  const going = whileOut(message, (out) => link.request('sendSessionChatMessage', message, 20000, out));
  await pass(200);
  expect(sent.length).toBe(0);
  giveUpSend('taken', message);
  dial.resolve({ localPort: 1234 });
  await pass(500);
  await going;
  native.startPortForward = before;
  expect(sent.length).toBe(0);
});

/** A computer that is out of reach for 70 s, with a chat running ahead or none, before somebody opens a chat of it. */
async function openedLate(id, ranAhead) {
  jest.useFakeTimers();
  app.currentState = 'active';
  handshake = Promise.withResolvers();
  const replacements = [];
  // The computers of the tests above are still silent too.
  const unheard = onChatLinkStuck((machine) => machine === id && replacements.push(machine));
  const link = chatMachineLink({ id, transport: 'tailcat' });
  if (ranAhead) link.follow('project', 'ahead', 10, () => {}, true);
  await advance(70_000);
  let unwatch = link.watchSilence(() => {});
  link.follow('project', 'opened', 10, () => {});
  const look = () => (unwatch = link.watchSilence(() => {}));
  stop = () => {
    unheard();
    unwatch();
    link.unfollow('project', 'opened');
    link.unfollow('project', 'ahead');
  };
  return { link, replacements, look, leave: () => unwatch() };
}

test('a computer that was silent while nobody looked is given up as late as any other', async () => {
  for (const [id, ranAhead] of [
    ['late', false],
    ['late-ahead', true],
  ]) {
    const { link, replacements } = await openedLate(id, ranAhead);
    // The card that says so counts from the same moment.
    expect(Date.now() - link.silentSince()).toBeLessThan(100);
    await pass(14_000);
    expect(replacements).toEqual([]);
    await pass(2_000);
    expect(replacements).toEqual([id]);
    await pass(28_000);
    expect(replacements).toEqual([id]);
    await pass(2_000);
    expect(replacements).toEqual([id, id]);
    stop();
  }
});

test('going from one silent chat to the next only stops the count, a longer break starts it over', async () => {
  const { link, replacements, look, leave } = await openedLate('hop', true);
  await pass(10_000);
  leave();
  await pass(4_000);
  look();
  expect(Date.now() - link.silentSince()).toBeGreaterThan(9_500);
  await pass(4_000);
  expect(replacements).toEqual([]);
  await pass(2_000);
  expect(replacements).toEqual(['hop']);
  leave();
  await pass(60_000);
  expect(replacements).toEqual(['hop']);
  look();
  await pass(14_000);
  expect(replacements).toEqual(['hop']);
  await pass(2_000);
  expect(replacements).toEqual(['hop', 'hop']);
});

test("a chat's read is one thing asked on the connection, and timing the way there is none", async () => {
  // Otherwise no line would ever prove fast (`lineSpeed.ts`).
  const { linkAsked, linkOwes } = await import('../../remote/linkActivity');
  const { roundTrip } = await import('../../machines/connectionHealth');
  const { link } = await resume('asked');
  handshake.resolve({ capabilities: [], port: 1234, authToken: 't', confirmed: Promise.resolve(true) });
  await advance(0);
  const fetched = globalThis.fetch;
  const answers = [];
  native.isConnected = async () => true;
  globalThis.fetch = (url) =>
    new Promise((resolve) => {
      const text = async () => '{"ok":true,"result":{"messages":[]}}';
      answers.push([String(url), () => resolve({ ok: true, status: 200, headers: new Headers(), text })]);
    });
  const settles = async (work) => {
    let value;
    void work.then((result) => (value = result));
    await advance(10);
    await advance(10);
    return [() => value, answers.splice(0)];
  };
  try {
    const before = linkAsked('asked');
    const [way, health] = await settles(roundTrip({ id: 'asked', transport: 'tailcat' }));
    expect(health.map(([url]) => url)).toEqual(['http://127.0.0.1:1234/api/health']);
    health[0][1]();
    await advance(10);
    expect(way()).toBeGreaterThan(0);
    expect(linkAsked('asked')).toBe(before);
    const params = { projectId: 'p', sessionId: 's', limit: 40 };
    const [read, asked] = await settles(link.request('readSessionChat', params, 30_000));
    expect(asked.map(([url]) => url)).toEqual(['http://127.0.0.1:1234/api/readSessionChat']);
    expect([linkAsked('asked'), linkOwes('asked')]).toEqual([before + 1, true]);
    asked[0][1]();
    await advance(10);
    expect(read().kind).toBe('answered');
    expect([linkAsked('asked'), linkOwes('asked')]).toEqual([before + 1, false]);
  } finally {
    globalThis.fetch = fetched;
    delete native.isConnected;
  }
});

test('a read that is called off ends there: nothing is repaired and nothing asked again', async () => {
  const { link } = await resume('called');
  handshake.resolve({ capabilities: [], port: 1234, localPort: 1234, confirmed: Promise.resolve(true) });
  await advance(0);
  sockets[0].onopen();
  const fetched = globalThis.fetch;
  const asked = [];
  globalThis.fetch = (url, { signal }) =>
    new Promise((_, no) => {
      asked.push(String(url));
      signal.addEventListener('abort', () => no(new Error('Aborted')));
    });
  const params = { projectId: 'p', sessionId: 's', limit: 300 };
  try {
    const off = new AbortController();
    let answer;
    void link.request('readSessionChat', params, 30_000, undefined, off.signal).then((got) => (answer = got));
    await advance(10);
    await advance(10);
    expect(asked.length).toBe(1);
    off.abort();
    await advance(10);
    await advance(10);
    expect(answer.answer.error.code).toBe('unreachable');
    // Before it was on its way, the same.
    answer = undefined;
    void link.request('readSessionChat', params, 30_000, undefined, off.signal).then((got) => (answer = got));
    await advance(10);
    await advance(10);
    expect(answer.answer.error.code).toBe('unreachable');
    await advance(1_000);
    expect([asked.length, sockets.length, link.current(), link.socketUp()]).toEqual([1, 1, 'socket', true]);
  } finally {
    globalThis.fetch = fetched;
  }
});

/**
 * A chat's rows asked for while the way there takes `waits` ms and the connection is replaced after `replaced` ms, of which
 * whoever reads hears `told` ms later. Each connection has its own port, which says where a read went out.
 */
async function readDuringDial(id, waits, replaced, told = 0) {
  const { endConnectionBudget } = await import('../../remote/channelBudget');
  const { letOldFinish } = await import('../../remote/oldConnection');
  const { currentSlot, setCurrentSlot } = await import('../../../modules/ghostex-native/src/connectionSlots');
  const { link } = await openChat(id, 100);
  const sent = [];
  globalThis.fetch = (url, { signal }) =>
    new Promise((resolve, no) => {
      if (!String(url).endsWith('/api/readSessionChat')) return;
      const over = String(url).includes(':1235/') ? 'new' : 'old';
      sent.push(over);
      signal.addEventListener('abort', () => no(new Error('aborted')));
      // Nothing comes over the one that was replaced.
      const text = async () => `{"ok":true,"result":"${over}"}`;
      if (over === 'new') setTimeout(() => resolve({ ok: true, status: 200, headers: new Headers(), text }), 300);
    });
  const before = native.startPortForward;
  const ready = Date.now() + waits;
  native.startPortForward = () => {
    const localPort = currentSlot(id) === 'new' ? 1235 : 1234;
    return new Promise((resolve) => setTimeout(() => resolve({ localPort }), Math.max(0, ready - Date.now())));
  };
  setCurrentSlot(id, 'old');
  setTimeout(() => {
    const from = currentSlot(id);
    endConnectionBudget(id);
    setCurrentSlot(id, 'new');
    const tell = letOldFinish(id, from, () => undefined, () => undefined);
    setTimeout(tell, told);
  }, replaced);
  let answer = null;
  try {
    void link.rpc('readSessionChat', { projectId: 'p', sessionId: 's', limit: 300 }, 20_000).then((got) => (answer = got));
    for (let gone = 0; gone < 4_000; gone += 10) await advance(10);
  } finally {
    native.startPortForward = before;
  }
  return { sent, answer };
}

test('rows asked for during a dial go out once over the new connection, and those already out are asked again there', async () => {
  const late = { error: null, result: 'new' };
  expect(await readDuringDial('dial-first', 900, 900)).toEqual({ sent: ['new'], answer: late });
  stop();
  expect(await readDuringDial('dial-over', 950, 900)).toEqual({ sent: ['new'], answer: late });
  stop();
  // It went out over the new one before anybody heard that the old one is replaced.
  expect(await readDuringDial('told-late', 950, 900, 200)).toEqual({ sent: ['new'], answer: late });
  stop();
  expect(await readDuringDial('sent-before', 0, 900)).toEqual({ sent: ['old', 'new'], answer: late });
});

test('a sleeping chat, whose snapshot never comes, counts as unanswered for five seconds only', async () => {
  const { beginLinkTransfer, linkOwes } = await import('../../remote/linkActivity');
  const { link } = await resume('asleep');
  handshake.resolve({ capabilities: [], port: 1234, confirmed: Promise.resolve(true) });
  await advance(0);
  sockets[0].onopen();
  expect(linkOwes('asleep')).toBe(true);
  await advance(5_000);
  expect([linkOwes('asleep'), linkTransferring('asleep')]).toEqual([false, true]);
  // A long answer that comes in pieces counts until the last one, and so does a picture on its way out.
  const read = beginLinkTransfer('asleep', 30_000);
  await advance(4_000);
  read.came(10_000);
  await advance(4_000);
  expect(linkOwes('asleep')).toBe(true);
  read(true);
  expect(linkOwes('asleep')).toBe(false);
  const sent = beginLinkTransfer('asleep', 60_000, 'nothing');
  await advance(20_000);
  expect(linkOwes('asleep')).toBe(true);
  sent(true);
  expect(link.silentSince()).toBeNull();
});
