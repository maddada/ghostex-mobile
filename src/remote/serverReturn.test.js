// Run with bun test src/remote/serverReturn.test.js. gxserver restarts while SSH stays up: the real sessions list stream and
// chat link over a made-up port, socket and server.
import { afterAll, afterEach, beforeEach, expect, jest, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';

const PORT = 58744;
let up = true;
/** It holds its port already, and answers everything with 503. */
let starting = false;
/** Set while the computer's answer about its server takes its time. */
let slowly = null;
/** What the phone asked and opened, in order. */
let asked = [];
let sockets = [];
const refused = () => Object.assign(new Error('Connection refused'), { code: 'E_PORT_NOT_LISTENING' });
const native = {
  addListener: () => ({ remove: () => undefined }),
  isConnected: async () => true,
  listPortForwards: async () => [],
  stopPortForward: async () => undefined,
  startPortForward: async () => {
    if (!up) throw refused();
    return { localPort: 41000 };
  },
  disconnect: async () => undefined,
  // SSH and the computer's shell go on while gxserver is away.
  exec: async (_id, command) => {
    const says = (stdout, exitCode = 0) => ({ exitCode, stdout, stderr: '' });
    if (command.includes('__GHOSTEX_CONNECTED__')) return says('__GHOSTEX_CONNECTED__');
    if (command.includes('__GHOSTEX_POSIX__')) return says('__GHOSTEX_POSIX__Linux');
    if (!up) {
      await slowly;
      return says('', 1);
    }
    asked.push({ what: 'where', at: Date.now() });
    return says(JSON.stringify({ port: PORT, protocolVersion: 1, authToken: 't', capabilities: ['sessionsListStream'] }));
  },
};
const answer = (body, status = 200) => ({ status, ok: status === 200, json: async () => body, text: async () => JSON.stringify(body) });
class Socket {
  constructor(url, _protocols, options) {
    asked.push({ what: /stream=(\w+)/.exec(url)?.[1], at: Date.now() });
    this.url = url;
    sockets.push(this);
    setTimeout(() => {
      if (!up || starting) return this.close();
      this.onopen?.();
      if (url.includes('sessionsList')) this.onmessage?.({ data: JSON.stringify({ type: 'sessionsListSummary', seq: 1, summary: { sessions: [] } }) });
    }, 20);
  }
  send() {}
  close() {
    if (this.closed) return;
    this.closed = true;
    setTimeout(() => this.onclose?.(), 0);
  }
}
const before = { fetch: globalThis.fetch, WebSocket: globalThis.WebSocket };
const realNative = { ...(await import('../../modules/ghostex-native/src')) };
const machine = { id: 'pc', name: 'pc', host: '10.0.0.5', username: 'me', port: 22 };
mock.module('react-native', () => ({ ...reactNative, AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } }));
mock.module('../../modules/ghostex-native/src', () => ({ ...realNative, GhostexNative: native }));
globalThis.WebSocket = Socket;
globalThis.fetch = async (url, options) => {
  asked.push({ what: String(url).split('/api/')[1], at: Date.now() });
  if (!up) throw new Error('ECONNRESET');
  if (starting) return answer({ error: { code: 'serverStarting' } }, 503);
  return answer({ ok: true, product: 'gxserver', port: PORT, protocolVersion: 1, version: '15.2.0' });
};
afterAll(() => {
  mock.module('react-native', () => reactNative);
  mock.module('../../modules/ghostex-native/src', () => realNative);
  Object.assign(globalThis, before);
});

const { useMachinesStore } = await import('../machines/store');
await import('../inventory/store');
const { chatMachineLink } = await import('../chat/rust/machine-link');
const { pushedSummary, pushedSummaryOrWait, closePushedLists } = await import('../inventory/summaryStream');
const flush = globalThis.setImmediate;
async function advance(ms) {
  for (let passed = 0; passed < ms; passed += 20) {
    jest.advanceTimersByTime(20);
    for (let i = 0; i < 3; i += 1) await new Promise((resolve) => flush(() => resolve()));
  }
}

/** Each test begins long after the one before: what the phone tried there is over. */
let clock = Date.now();
beforeEach(() => {
  jest.useFakeTimers({ now: (clock += 60 * 60_000) });
  up = true;
  starting = false;
  slowly = null;
  asked = [];
  useMachinesStore.setState({ machines: [machine], selectedMachineId: 'pc' });
});
afterEach(() => {
  chatMachineLink(machine).unfollow('p', 's');
  closePushedLists();
  jest.useRealTimers();
});

/** Connected with its list, and with one chat on screen. */
async function open(forMs) {
  const chat = chatMachineLink(machine);
  void pushedSummaryOrWait(machine);
  await advance(100);
  chat.follow('p', 's', 300, () => undefined);
  await advance(forMs);
  expect(pushedSummary(machine)).not.toBe(null);
  expect(chat.socketUp()).toBe(true);
  return chat;
}
const since = (from, ...kinds) => asked.filter(({ at, what }) => at >= from && kinds.includes(what)).map(({ what }) => what);

for (const says of [true, false]) {
  test(`list and chat are back within a second of a restarted server (${says ? 'it said so' : 'it was killed'}), each opened once`, async () => {
    const chat = await open(6_000);
    const list = sockets.find(({ url }) => url.includes('sessionsList'));
    const from = Date.now();
    // A server that is stopping answers a little longer.
    if (says) list.onmessage({ data: JSON.stringify({ type: 'serverStopping' }) });
    if (says) await advance(700);
    up = false;
    for (const socket of sockets) socket.close();
    await advance(4_000);
    up = true;
    starting = true;
    await advance(600);
    expect(since(from, 'sessionsList')).toEqual([]);
    starting = false;
    const ready = Date.now();
    await advance(1_000);
    expect(pushedSummary(machine)).not.toBe(null);
    expect(chat.socketUp()).toBe(true);
    // The phone asks where the server is before it opens the list again.
    expect(since(ready, 'where', 'sessionsList')).toEqual(['where', 'sessionsList']);
  });
}

test('a chat whose handshake asked before the server was back, and hears no only after, opens at once all the same', async () => {
  const chat = await open(6_000);
  let answers;
  slowly = new Promise((resolve) => (answers = resolve));
  up = false;
  for (const socket of sockets) socket.close();
  // Long enough for its tries to end in a new handshake, which now waits.
  await advance(4_000);
  up = true;
  await advance(800);
  expect(chat.socketUp()).toBe(false);
  answers();
  await advance(1_000);
  expect(chat.socketUp()).toBe(true);
});

for (const how of ['away already', 'away for longer', 'going away just then', 'starting']) {
  test(`opening the app while the server is ${how}: list and chat are there within a second of its return`, async () => {
    const chat = await open(6_000);
    chat.unfollow('p', 's');
    closePushedLists();
    await advance(40_000);
    const end = () => {
      up = false;
      for (const socket of sockets) socket.close();
    };
    if (how.startsWith('away')) end();
    if (how === 'away for longer') {
      // The chat looked for it meanwhile, and found nothing.
      chat.follow('p', 's', 300, () => undefined);
      await advance(12_000);
    }
    starting = how === 'starting';
    void pushedSummaryOrWait(machine);
    chat.follow('p', 's', 300, () => undefined);
    await advance(400);
    if (how === 'going away just then') end();
    await advance(1_500);
    expect(pushedSummary(machine)).toBe(null);
    up = true;
    starting = false;
    await advance(1_000);
    expect(pushedSummary(machine)).not.toBe(null);
    expect(chat.socketUp()).toBe(true);
  });
}

test('a server that is away twice shortly after the app opened gets one early try, then the usual pause', async () => {
  await open(6_000);
  closePushedLists();
  await advance(40_000);
  void pushedSummaryOrWait(machine);
  await advance(400);
  const restart = async () => {
    up = false;
    for (const socket of sockets) socket.close();
    await advance(1_000);
    up = true;
    await advance(1_000);
  };
  await restart();
  expect(pushedSummary(machine)).not.toBe(null);
  await restart();
  expect(pushedSummary(machine)).toBe(null);
  await advance(3_500);
  void pushedSummary(machine);
  await advance(500);
  expect(pushedSummary(machine)).not.toBe(null);
});

test('a list that ends while its server is there opens again at once after a long life, and after the usual pause otherwise', async () => {
  await open(40_000);
  const end = () => sockets.filter(({ url, closed }) => url.includes('sessionsList') && !closed).forEach((socket) => socket.close());
  end();
  await advance(300);
  expect(pushedSummary(machine)).not.toBe(null);
  await advance(6_000);
  const from = Date.now();
  end();
  await advance(4_800);
  expect(since(from, 'sessionsList')).toEqual([]);
});
