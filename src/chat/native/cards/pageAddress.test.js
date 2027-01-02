// Run with bun test src/chat/native/cards/pageAddress.test.js. A page is open while the phone changes its connection: the sheet's
// real script in the page, the real page address, forwards and connection slots, over a made-up native SSH and gxserver.
import { afterAll, beforeEach, expect, mock, test } from 'bun:test';
import {
  announceConnection,
  currentSlot,
  setCurrentSlot,
  takeOwnPorts,
  withConnectionSlots,
} from '../../../../modules/ghostex-native/src/connectionSlots';

const GXSERVER = 58744;
const PAGE = 'a'.repeat(32);
const ROUTE = `/visual/${PAGE}`;
/** Phone port -> whether something answers there. */
let ports = new Map();
/** By connection slot, the phone port its forward to gxserver has. */
let forwards = new Map();
/** By connection slot, the phone port straight through its tunnel. */
let tunnels = new Map();
/** The next request arrives, and its answer is lost with the connection. */
let losesAnswer = false;
let nextPort = 41000;
let connected = true;
/** What gxserver was asked, and over which phone port. */
let asked = [];
let answers = { status: 200, body: '{"kept":true}' };
let dials = 0;

const native = {
  addListener: () => ({ remove: () => undefined }),
  isConnected: async () => connected,
  connect: async () => void (dials += 1),
  listPortForwards: async (slot) =>
    forwards.has(slot) ? [{ remotePort: GXSERVER, localPort: forwards.get(slot) }] : [],
  startPortForward: async (slot) => {
    if (!connected) throw Object.assign(new Error('gone'), { code: 'E_NOT_CONNECTED' });
    if (!forwards.has(slot)) {
      forwards.set(slot, (nextPort += 1));
      ports.set(nextPort, true);
    }
    return { localPort: forwards.get(slot) };
  },
  /** A port straight through the Easy Connect tunnel, a new one for every tunnel. */
  openTailcatPort: async (slot) => {
    if (!tunnels.has(slot)) {
      tunnels.set(slot, (nextPort += 1));
      ports.set(nextPort, true);
    }
    return { localPort: tunnels.get(slot) };
  },
  exec: async (_slot, command) => {
    const stdout = command.includes('__GHOSTEX_POSIX__')
      ? '__GHOSTEX_POSIX__Linux'
      : JSON.stringify({ port: GXSERVER, protocolVersion: 1, authToken: 't', capabilities: [] });
    return { exitCode: 0, stdout, stderr: '' };
  },
};
const realNative = { ...(await import('../../../../modules/ghostex-native/src')) };
const realConnection = { ...(await import('../../../remote/connection')) };
const realFetch = globalThis.fetch;
mock.module('../../../../modules/ghostex-native/src', () => ({ ...realNative, GhostexNative: withConnectionSlots(native) }));
mock.module('../../../remote/connection', () => ({
  ...realConnection,
  ensureConnected: async () => {
    if (!connected) throw new Error('not connected');
  },
}));
const gxserver = async (url, init = {}) => {
  const { port, pathname, search } = new URL(url);
  if (ports.get(Number(port)) !== true) throw new TypeError('Failed to fetch');
  if (pathname === '/api/health') return new Response('{}');
  asked.push({ port: Number(port), method: init.method ?? 'GET', path: pathname + search, body: init.body ?? null });
  if (losesAnswer) {
    losesAnswer = false;
    throw new TypeError('Failed to fetch');
  }
  return new Response(answers.body, { status: answers.status });
};
globalThis.fetch = gxserver;
afterAll(() => {
  mock.module('../../../../modules/ghostex-native/src', () => realNative);
  mock.module('../../../remote/connection', () => realConnection);
  globalThis.fetch = realFetch;
});
const { PageAddress, carriesAsk } = await import('./pageAddress');
const { PAGE_SCRIPT, carriedScript, readPageMessage } = await import('./pageSheetScript');
const { currentPageForward, gxserverComputerPort, openComputerForward, passiveVisualPageForward } = await import('../../../webPreview/machineLinks');
const { chatMachineLink } = await import('../../rust/machine-link');
const { gxserverPort } = await import('../../../remote/gxserverPort');

let nth = 0;
/** A page open in the sheet: its window, what the app loaded, and what became of each change. */
async function open({ easyConnect = false, ahead = false } = {}) {
  const machine = { id: `page${(nth += 1)}`, host: '10.0.0.5', username: 'me', port: 22 };
  if (easyConnect) {
    machine.transport = 'tailcat';
    // The chat's link goes straight through the tunnel, whichever there is.
    chatMachineLink(machine).passiveGxserverLocalPort = async () => gxserverPort(machine, GXSERVER);
    // As after its first request: gxserver's port there is known, and the tunnel's way to it is open.
    await gxserverComputerPort(machine);
    await gxserverPort(machine, GXSERVER);
  }
  const page = { scheme: 'http', host: 'localhost', remotePort: GXSERVER, path: ROUTE };
  const loads = [];
  const heard = {};
  const told = [];
  const address = new PageAddress(() => machine, page, PAGE, async (port, stillWanted) => {
    if (stillWanted()) loads.push(port);
  });
  // Loaded ahead by the Inbox, it opens nothing of its own.
  const { localPort, lastingPort } = await (ahead ? passiveVisualPageForward : openComputerForward)(machine, page);
  const port = lastingPort ?? localPort;
  address.opened(port);
  address.loaded(true);
  const listen = (name, listener) => (heard[name] = [...(heard[name] ?? []), listener]);
  const window = { addEventListener: listen, dispatchEvent: () => true, fetch: gxserver };
  window.top = window;
  window.ReactNativeWebView = {
    postMessage: (raw) => {
      const message = readPageMessage(raw);
      if (message === null) return;
      told.push(message.type);
      if (message.type === 'unreached') void address.move();
      if (message.type === 'carry')
        void address.carry(message).then((answer) => new Function('window', carriedScript(message.key, answer))(window));
    },
  };
  const location = { protocol: 'http:', host: `127.0.0.1:${port}`, pathname: '/' };
  const document = { readyState: 'loading', baseURI: `http://127.0.0.1:${port}${ROUTE}`, addEventListener: listen, documentElement: {} };
  new Function('window', 'document', 'history', 'location', 'MutationObserver', 'Event', PAGE_SCRIPT)(
    window,
    document,
    {},
    location,
    class {
      observe() {}
    },
    class {},
  );
  const ask = (route, init) => window.fetch(`${ROUTE}${route}`, init && { method: 'POST', body: JSON.stringify(init) });
  // The page names its routes without the address.
  const own = window.fetch;
  window.fetch = (path, init) => own(new URL(path, document.baseURI).href, init);
  return { machine, address, port, loads, told, heard, document, location, window, ask };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Another network, today's app builds: the connection goes on in another slot, whose forward has a port of its own. */
async function changesSlot({ machine, address }) {
  const old = currentSlot(machine.id);
  setCurrentSlot(machine.id, old === machine.id ? `${machine.id}#2` : machine.id);
  ports.set(forwards.get(old), false);
  forwards.delete(old);
  if (tunnels.has(old)) ports.set(tunnels.get(old), false);
  tunnels.delete(old);
  announceConnection(machine.id, { state: 'disconnected' });
  announceConnection(machine.id, { state: 'connected' });
  await address.connected();
  await settled();
}
/** The same on 15.2: native's first port goes on with the new connection, which also has one of its own. */
async function switches({ machine, address }) {
  ports.set((nextPort += 1), true);
  takeOwnPorts(machine.id, [{ remotePort: GXSERVER, host: '127.0.0.1', localPort: nextPort }]);
  await address.connected();
  await settled();
}

beforeEach(() => {
  ports = new Map();
  forwards = new Map();
  tunnels = new Map();
  losesAnswer = false;
  connected = true;
  asked = [];
  answers = { status: 200, body: '{"kept":true}' };
});

for (const [build, change] of [
  ["today's app build", changesSlot],
  ['15.2', switches],
]) {
  test(`${build}: a page open over two changes of network is never loaded anew, and what it saves arrives`, async () => {
    const page = await open();
    for (const text of ['one', 'two']) {
      await change(page);
      asked = [];
      const response = await page.ask('/draft', { draft: { text } });
      expect(response.ok).toBe(true);
      expect(await response.json()).toEqual({ kept: true });
      // Once, and in the page's own words.
      expect(asked.map(({ method, path, body }) => ({ method, path, body }))).toEqual([
        { method: 'POST', path: `${ROUTE}/draft`, body: JSON.stringify({ draft: { text } }) },
      ]);
      expect((await page.ask('/people?after=7')).status).toBe(200);
    }
    expect(page.loads).toEqual([]);
    expect(page.told).not.toContain('unreached');
  });
}

test('while its first address answers, the page uses it', async () => {
  const page = await open();
  forwards.set(`${page.machine.id}#2`, (nextPort += 1));
  ports.set(nextPort, true);
  setCurrentSlot(page.machine.id, `${page.machine.id}#2`);
  await page.address.connected();
  asked = [];
  await page.ask('/draft', { draft: {} });
  expect(asked.map(({ port }) => port)).toEqual([page.port]);
  expect(page.told).not.toContain('carry');
  expect(page.loads).toEqual([]);
});

test('without a connection the page hears that nothing answered, and nobody dials for it', async () => {
  const page = await open();
  ports.set(page.port, false);
  connected = false;
  dials = 0;
  await expect(page.ask('/draft', { draft: {} })).rejects.toThrow('Failed to fetch');
  expect(dials).toBe(0);
  expect(page.loads).toEqual([]);
});

test('an answer that says no reaches the page as it is', async () => {
  const page = await open();
  await changesSlot(page);
  answers = { status: 409, body: '{"answered":true}' };
  const response = await page.ask('/answers', { answers: {} });
  expect([response.status, response.ok]).toEqual([409, false]);
});

test('a picture the page cannot load moves it once, but not while the reader writes', async () => {
  const page = await open();
  await changesSlot(page);
  const failed = { target: { tagName: 'IMG', src: `http://127.0.0.1:${page.port}${ROUTE}/asset/${'b'.repeat(32)}` } };
  page.document.activeElement = { tagName: 'TEXTAREA' };
  for (const listener of page.heard.error) listener(failed);
  await settled();
  expect(page.loads).toEqual([]);
  page.document.activeElement = null;
  for (const listener of page.heard.focusout) listener({});
  await settled();
  expect(page.loads).toEqual([forwards.get(`${page.machine.id}#2`)]);
  for (const listener of page.heard.error) listener(failed);
  await settled();
  expect(page.loads.length).toBe(1);
  // Somebody else's picture says nothing about the address.
  page.told.length = 0;
  for (const listener of page.heard.error) listener({ target: { tagName: 'IMG', src: 'https://example.com/a.png' } });
  expect(page.told).toEqual([]);
});

/** A picture of the page's own could not be loaded, for whatever reason. */
async function pictureFails(page) {
  const failed = { target: { tagName: 'IMG', src: `http://127.0.0.1:${page.port}${ROUTE}/asset/${'b'.repeat(32)}` } };
  for (const listener of page.heard.error) listener(failed);
  await settled();
}

for (const ahead of [false, true]) {
  test(`Easy Connect: a broken picture alone never loads a page anew (${ahead ? 'loaded ahead by the Inbox' : 'opened'})`, async () => {
    const page = await open({ easyConnect: true, ahead });
    expect(page.port === tunnels.get(page.machine.id)).toBe(ahead);
    await pictureFails(page);
    expect(page.told).toContain('unreached');
    expect(page.loads).toEqual([]);
    // Over a new connection it is loaded once, from the port that lasts, not from the tunnel's.
    await changesSlot(page);
    expect(page.loads).toEqual([]);
    expect((await page.ask('/draft', { draft: {} })).ok).toBe(true);
    await pictureFails(page);
    expect(page.loads).toEqual([forwards.get(currentSlot(page.machine.id))]);
    expect(page.loads).not.toContain(tunnels.get(currentSlot(page.machine.id)));
  });
}

test('Easy Connect: a page loaded ahead takes the port that lasts when it is open, and never moves to the one of a tunnel', async () => {
  const first = await open({ easyConnect: true });
  const page = { scheme: 'http', host: 'localhost', remotePort: GXSERVER, path: ROUTE };
  const ahead = await passiveVisualPageForward(first.machine, page);
  expect([ahead.localPort, ahead.lastingPort]).toEqual([tunnels.get(first.machine.id), first.port]);
  // Another connection, on which nothing has opened SSH's port yet.
  first.address.connected = async () => undefined;
  await changesSlot(first);
  const slot = currentSlot(first.machine.id);
  expect(forwards.has(slot)).toBe(false);
  await pictureFails(first);
  expect(first.loads).toEqual([forwards.get(slot)]);
  expect(tunnels.has(slot)).toBe(true);
});

test('a request for a change is carried a second time only when the computer can tell it is the same one', async () => {
  const page = await open();
  await changesSlot(page);
  const changes = () => asked.filter(({ path }) => path.endsWith('/request-changes')).length;
  // Still there, and the answer is lost with the connection.
  ports.set(page.port, true);
  losesAnswer = true;
  await expect(page.ask('/request-changes', { note: 'shorter' })).rejects.toThrow('Failed to fetch');
  expect(changes()).toBe(1);
  losesAnswer = true;
  expect((await page.ask('/request-changes', { note: 'shorter', changeId: 'c1' })).ok).toBe(true);
  expect(changes()).toBe(3);
  // Nothing listens there any more: the first one after that says so, and the next cannot have arrived twice.
  ports.set(page.port, false);
  asked = [];
  await expect(page.ask('/request-changes', { note: 'longer' })).rejects.toThrow('Failed to fetch');
  await settled();
  expect((await page.ask('/request-changes', { note: 'longer' })).ok).toBe(true);
  expect(changes()).toBe(1);
  // One that was on its way before that may have arrived.
  const early = { method: 'POST', path: `${ROUTE}/request-changes`, body: '{"note":"early"}', at: Date.now() - 60_000 };
  expect(await page.address.carry(early)).toBe(null);
  // The phone may have given the port back meanwhile.
  await page.address.connected();
  await expect(page.ask('/request-changes', { note: 'other' })).rejects.toThrow('Failed to fetch');
  expect(changes()).toBe(1);
});

test('what the app knew of the address before a move does not count for the one after it', async () => {
  const page = await open({ easyConnect: true });
  await changesSlot(page);
  expect((await page.ask('/draft', { draft: {} })).ok).toBe(true);
  await settled();
  await pictureFails(page);
  expect(page.loads.length).toBe(1);
  // The page is loaded from there now, and asks there.
  page.document.baseURI = `http://127.0.0.1:${page.loads[0]}${ROUTE}`;
  page.location.host = `127.0.0.1:${page.loads[0]}`;
  await new Promise((resolve) => setTimeout(resolve, 5));
  asked = [];
  losesAnswer = true;
  await expect(page.ask('/request-changes', { note: 'shorter' })).rejects.toThrow('Failed to fetch');
  await settled();
  expect(asked.map(({ port, path }) => [port, path])).toEqual([[page.loads[0], `${ROUTE}/request-changes`]]);
});

test('a page that is not there yet is loaded from the new address', async () => {
  const page = await open();
  page.address.loaded(false);
  await changesSlot(page);
  expect(page.loads).toEqual([forwards.get(`${page.machine.id}#2`)]);
});

test('a closed page is not loaded, and its links lead to where the computer is', async () => {
  const page = await open();
  await changesSlot(page);
  const now = forwards.get(`${page.machine.id}#2`);
  expect(page.address.left()).toBe(true);
  expect(page.address.reach(`http://127.0.0.1:${page.port}/visual/video/x`)).toBe(`http://127.0.0.1:${now}/visual/video/x`);
  expect(page.address.reach('https://example.com/')).toBe('https://example.com/');
  page.address.closed();
  expect(await page.address.move()).toBe(false);
  expect(page.loads).toEqual([]);
});

test('15.2: a page opened after a change is on the port that goes on, not on the one of that connection', async () => {
  const first = await open();
  await switches(first);
  const lasting = forwards.get(first.machine.id);
  const page = { scheme: 'http', host: 'localhost', remotePort: GXSERVER, path: ROUTE };
  const opened = await openComputerForward(first.machine, page);
  // The app's own requests take the new connection's port, the page the other one.
  expect([opened.localPort, opened.lastingPort]).toEqual([nextPort, lasting]);
  const now = await currentPageForward(first.machine, page);
  expect([now.localPort, now.lastingPort]).toEqual([nextPort, lasting]);
  first.address.loaded(false);
  await switches(first);
  expect(first.loads).toEqual([]);
});

test('what is not a route of the page is not asked for it, whatever the page says', async () => {
  const page = await open();
  await changesSlot(page);
  asked = [];
  for (const path of ['/api/sessions', `/visual/${'b'.repeat(32)}/draft`, `${ROUTE}/card`]) {
    expect(await page.address.carry({ method: 'POST', path, body: '{}' })).toBe(null);
  }
  expect(await page.address.carry({ method: 'constructor', path: `${ROUTE}/draft`, body: null })).toBe(null);
  expect(asked).toEqual([]);
});

test("the app carries only the page's own routes", () => {
  const may = (method, path, body = null) => carriesAsk(PAGE, { method, path, body });
  expect(may('GET', `${ROUTE}/draft`)).toBe(true);
  expect(may('GET', `${ROUTE}/people?after=12.3`)).toBe(true);
  expect(may('POST', `${ROUTE}/answers`, '{}')).toBe(true);
  for (const path of [
    `/visual/${'b'.repeat(32)}/draft`,
    `${ROUTE}/../${'b'.repeat(32)}/draft`,
    `${ROUTE}/draft/../../api/x`,
    `${ROUTE}/draft%2f..`,
    `${ROUTE}/card`,
    `${ROUTE}`,
    '/api/health',
    `//example.com${ROUTE}/draft`,
    `http://example.com${ROUTE}/draft`,
    `${ROUTE}/draft?x=1#/api`,
    `${ROUTE}/draft\n`,
  ])
    expect([path, may('GET', path), may('POST', path, '{}')]).toEqual([path, false, false]);
  expect(may('DELETE', `${ROUTE}/draft`)).toBe(false);
  expect(may('constructor', `${ROUTE}/draft`)).toBe(false);
  expect(may('GET', `${ROUTE}/draft`, 'x')).toBe(false);
});
