// Run with bun test src/remote/replacement.test.js. A made-up native SSH under the real dialling code.
import { afterAll, afterEach, beforeEach, expect, jest, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';
import { currentSlot, withConnectionSlots } from '../../modules/ghostex-native/src/connectionSlots';

const links = new Map();
let connects = 0;
/** How long the ready connection takes to fetch what it measures the link with. */
let measureMs = 200;
let slowEnd = null;
/** Called when the app asks whether a connection is there, before it hears the answer. */
let onAsked = null;
/** What the app heard of its connections, and when one was closed. */
const heard = [];
const after = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const never = new Promise(() => undefined);

const native = {
  addListener: () => ({ remove: () => undefined }),
  isConnected: async (id) => {
    await onAsked?.(id);
    return links.has(id);
  },
  connect: async (id) => {
    connects += 1;
    await after(600);
    links.set(id, { dead: false, answersAt: 0 });
  },
  disconnect: async (id) => {
    heard.push('closed');
    links.delete(id);
    if (slowEnd === id) await after(5_000);
  },
  startTailcatForward: async () => ({ localPort: 1 }),
  stopTailcatForward: async () => undefined,
  exec: async (id, command) => {
    const link = links.get(id);
    if (link === undefined) throw Object.assign(new Error('gone'), { code: 'E_NOT_CONNECTED' });
    if (link.dead) return never;
    await after(Math.max(50, link.answersAt - Date.now()));
    if (!command.startsWith('yes ')) return { exitCode: 0, stdout: '__GHOSTEX_CONNECTED__', stderr: '' };
    await after(measureMs);
    return { exitCode: 0, stdout: 'x'.repeat(128 * 1024), stderr: '' };
  },
};

const realNative = { ...(await import('../../modules/ghostex-native/src')) };
const realCredentials = { ...(await import('../machines/credentials')) };
mock.module('react-native', () => ({ ...reactNative, AppState: { currentState: 'active', addEventListener: () => ({}) } }));
mock.module('../../modules/ghostex-native/src', () => ({ GhostexNative: withConnectionSlots(native) }));
mock.module('../machines/credentials', () => ({
  ...realCredentials,
  resolveSshConfig: async () => ({ host: '10.0.0.5', port: 22, username: 'me', password: 'x' }),
}));
afterAll(() => {
  mock.module('react-native', () => reactNative);
  mock.module('../../modules/ghostex-native/src', () => realNative);
  mock.module('../machines/credentials', () => realCredentials);
});

const { ensureConnected, replacedByPhoneSince } = await import('./connection');
const { GhostexNative } = await import('../../modules/ghostex-native/src');
const { beginLinkTransfer, noteAsked, noteLinkProgress, noteOldProgress } = await import('./linkActivity');
const { emptySlot, freeTunnelKey, keepTunnelForRedial, takeTunnelSlot } = await import('./slotDial');
const { installStallWatch } = await import('./stallWatch');
const flush = globalThis.setImmediate;

async function advance(ms) {
  for (let passed = 0; passed < ms; passed += 25) {
    jest.advanceTimersByTime(25);
    await new Promise((resolve) => flush(() => resolve()));
  }
}

let nth = 0;
/** A computer that has been connected for a while; its connection in use. */
async function connected(more = {}) {
  const machine = { id: `pc${(nth += 1)}`, host: '10.0.0.5', username: 'me', port: 22, ...more };
  void ensureConnected(machine);
  await advance(2_000);
  return { machine, link: links.get(currentSlot(machine.id)) };
}

beforeEach(() => {
  jest.useFakeTimers();
  links.clear();
  connects = 0;
  measureMs = 200;
});
afterEach(() => {
  slowEnd = null;
  onAsked = null;
  jest.useRealTimers();
});

test('back on a dead link, a chat tapped at once: the new connection is in use within 3 seconds', async () => {
  const { machine, link } = await connected();
  link.dead = true;
  const end = beginLinkTransfer(machine.id, 30_000);
  void ensureConnected(machine, { verify: true, reason: 'back in front' });
  await advance(3_000);
  const now = links.get(currentSlot(machine.id));
  expect(now).not.toBe(link);
  expect(now?.dead).toBe(false);
  end(false);
});

test('on a new network a connection over Tailscale that only answers late is kept, and a dead one is replaced', async () => {
  const { machine, link } = await connected({ host: '100.64.0.5' });
  // Tailscale is back after a second; TCP sends what was lost again a little later than the new connection is up.
  link.answersAt = Date.now() + 1_500;
  void ensureConnected(machine, { verify: true, reason: 'network changed', networkChanged: true });
  await advance(6_000);
  expect(connects).toBe(2);
  expect(links.get(currentSlot(machine.id))).toBe(link);
  expect(links.size).toBe(1);
  const other = await connected({ host: '100.64.0.6' });
  other.link.dead = true;
  void ensureConnected(other.machine, { verify: true, reason: 'network changed', networkChanged: true });
  await advance(3_000);
  expect(links.get(currentSlot(other.machine.id))?.dead).toBe(false);
});

test('what waits on a replaced connection fails only once the new one is up, and can tell that it was replaced', async () => {
  const { machine, link } = await connected();
  const listener = GhostexNative.addListener('onConnectionState', ({ state }) => heard.push(state));
  heard.length = 0;
  const sentAt = Date.now();
  link.dead = true;
  void ensureConnected(machine, { verify: true, reason: 'network changed' });
  await advance(3_000);
  // The old one stays until the new one has carried an answer.
  expect(heard).toEqual(['disconnected', 'connected']);
  noteLinkProgress(machine.id);
  await advance(100);
  listener.remove();
  expect(heard).toEqual(['disconnected', 'connected', 'closed']);
  expect(replacedByPhoneSince(machine.id, sentAt)).toBe(true);
});

test('on a new network the new connection is used once it carried an answer, and a message still owed on the old one counts', async () => {
  const { machine, link } = await connected();
  measureMs = 5_000;
  link.dead = true;
  const answered = noteAsked(machine.id);
  void ensureConnected(machine, { verify: true, reason: 'network changed', networkChanged: true });
  await advance(1_200);
  const now = currentSlot(machine.id);
  expect(links.get(now)).not.toBe(link);
  // The old one runs on until its message is answered or given up.
  expect([...links.values()]).toContain(link);
  answered(true);
  await advance(100);
  expect([...links.values()]).toEqual([links.get(now)]);
});

test('on a new network a chat that is still loading over a slow link is waited for as before', async () => {
  const { machine, link } = await connected();
  measureMs = 500;
  link.answersAt = Date.now() + 2_000;
  const end = beginLinkTransfer(machine.id, 30_000);
  void ensureConnected(machine, { verify: true, reason: 'network changed', networkChanged: true });
  await advance(1_200);
  expect(links.get(currentSlot(machine.id))).toBe(link);
  end(true);
  await advance(3_000);
  expect(links.get(currentSlot(machine.id))).toBe(link);
  expect(links.size).toBe(1);
});

test('a slow link that is loading a long chat keeps its connection, however fast a new one connects', async () => {
  const { machine, link } = await connected();
  // 418 KB at 400 kbit/s: nothing else gets an answer before the chat is there, and the measurement shares the link.
  link.answersAt = Date.now() + 8_400;
  measureMs = 2_600;
  const end = beginLinkTransfer(machine.id, 30_000);
  void ensureConnected(machine, { verify: true, reason: 'back in front' });
  await advance(8_400);
  end(true);
  await advance(10_000);
  expect(connects).toBe(2);
  expect(links.get(currentSlot(machine.id))).toBe(link);
  expect(links.size).toBe(1);
});

test('a dead connection is not kept for what the one before it still brings', async () => {
  /** Asks about a dead connection while `brings` tells of something that came, twice a second. Whether it was kept. */
  const keptWhile = async (brings) => {
    const { machine, link } = await connected();
    link.dead = true;
    const end = beginLinkTransfer(machine.id, 30_000);
    const ask = () => void ensureConnected(machine, { verify: true, suspicion: 1_000, reason: 'no answer' });
    ask();
    for (let half = 0; half < 10; half += 1) {
      await advance(500);
      brings(machine.id);
    }
    // Asked again once nothing comes any more.
    ask();
    await advance(5_000);
    end(false);
    return links.get(currentSlot(machine.id)) === link;
  };
  expect(await keptWhile(noteOldProgress)).toBe(false);
  // Counted as its own it was kept, and the next question went unheard for 15 s.
  expect(await keptWhile(noteLinkProgress)).toBe(true);
});

test('a new connection that ended while it waited for the old one is not taken into use', async () => {
  const { machine, link } = await connected();
  link.dead = true;
  const end = beginLinkTransfer(machine.id, 30_000);
  void ensureConnected(machine, { verify: true, reason: 'back in front' }).catch(() => undefined);
  await advance(900);
  expect(links.size).toBe(2);
  for (const [id, other] of links) if (other !== link) links.delete(id);
  await advance(16_000);
  end(false);
  // The old one stays until a new one is up.
  expect(links.get(currentSlot(machine.id))).toBe(link);
});

test('a new connection is closed when another attempt begins just before it is taken into use', async () => {
  const { machine, link } = await connected();
  link.dead = true;
  const end = beginLinkTransfer(machine.id, 30_000);
  let left = null;
  onAsked = async (id) => {
    if (links.size < 2 || links.get(id) === link || links.get(id) === undefined) return;
    onAsked = null;
    left = links.get(id);
    void ensureConnected(machine, { reset: true, reason: 'dialled fresh' }).catch(() => undefined);
    await after(100);
  };
  void ensureConnected(machine, { verify: true, reason: 'back in front' }).catch(() => undefined);
  await advance(8_000);
  end(false);
  expect(left).not.toBe(null);
  expect([...links.values()]).not.toContain(left);
  expect(links.size).toBe(1);
});

test('a tunnel kept for the next dial is dialled again in its own slot: two with one key starve each other', async () => {
  expect(takeTunnelSlot('pc', { own: false, spare: false, sharedIdle: true })).toBe('pc');
  // The first slot's end takes long, so the next tunnel gets another one.
  slowEnd = 'pc';
  void emptySlot('pc');
  await advance(100);
  expect(takeTunnelSlot('pc', { own: false, spare: false, sharedIdle: true })).toBe('pc#2');
  await advance(6_000);
  keepTunnelForRedial('pc#2');
  expect(takeTunnelSlot('pc', { own: false, spare: false, sharedIdle: true })).toBe('pc#2');
  void emptySlot('pc#2');
  await advance(6_000);
});

test('the shared key lent to a computer with its own goes back when a computer without one is dialled', async () => {
  // Computer B's own slot is still ending its old connection, so its replacement borrows the shared key.
  expect(takeTunnelSlot('b', { own: true, spare: false, sharedIdle: true })).toBe('b');
  expect(takeTunnelSlot('b', { own: true, spare: false, sharedIdle: true })).toBe('b#2');
  // Asked for: B's connection with it ends first, and only then C may dial.
  expect(takeTunnelSlot('c', { own: false, spare: false, sharedIdle: false })).toBe(null);
  await advance(200);
  expect(takeTunnelSlot('c', { own: false, spare: false, sharedIdle: false })).toBe('c');
  // While C has it, B gets no second tunnel with it.
  expect(freeTunnelKey('b', { own: true, spare: false, sharedIdle: true })).not.toBe('shared');
});

test('a slow link keeps its connection while a plain terminal is open, also on Android apps without the check lane', async () => {
  const nothing = () => undefined;
  installStallWatch({ replace: nothing, mayRecover: () => true, plainShells: () => 1, offerReset: nothing, suspect: nothing });
  const { machine, link } = await connected();
  // Slower than a new connection comes up, which would end the terminal with the old one.
  link.answersAt = Date.now() + 2_500;
  void ensureConnected(machine, { verify: true, reason: 'back in front' });
  await advance(6_000);
  installStallWatch({ replace: nothing, mayRecover: () => true, plainShells: () => 0, offerReset: nothing, suspect: nothing });
  expect(connects).toBe(1);
  expect(links.get(currentSlot(machine.id))).toBe(link);
});
