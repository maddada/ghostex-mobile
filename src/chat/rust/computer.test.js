// How long a message keeps going to its computer after the connection was lost, and what happens to it afterwards.
import { afterAll, beforeEach, expect, mock, test } from 'bun:test';

const real = { transport: { ...(await import('./transport')) }, endpoint: { ...(await import('./serverEndpoint')) } };
let capabilities = {};
let holders = [];
const asked = [];
/** What the link does while a call to a computer goes unanswered. */
let unanswered = null;
mock.module('./serverEndpoint', () => ({ ...real.endpoint, knownCapabilities: (id) => capabilities[id] ?? [] }));
mock.module('./transport', () => ({
  ...real.transport,
  RPC_EXEC_TIMEOUT_MS: 75_000,
  sessionChatRpc: async (machine, method) => {
    asked.push(`${machine.id} ${method}`);
    if (unanswered !== null) {
      await unanswered(machine.id);
      return { error: { code: 'unreachable', message: 'no answer' } };
    }
    return { result: { knowsComputer: holders.includes(machine.id), sends: [] }, error: null };
  },
}));
afterAll(() => {
  mock.module('./serverEndpoint', () => real.endpoint);
  mock.module('./transport', () => real.transport);
});
const { checkComputer, computerAnswers, heldSendRpc, sessionComputer, subscribeSessionComputer } =
  await import('./computer');
const { beginLinkTransfer, noteOldProgress } = await import('../../remote/linkActivity');
const { whileOut } = await import('./sendsOut');
const { notePairingChanged } = await import('../../machines/pairingEpoch');
const { useMachinesStore } = await import('../../machines/store');
const { useInventoryStore } = await import('../../inventory/store');

/** The phone's computers, and which of them it can't reach. */
function computers(ids, away = []) {
  const inventory = (id) => ({ hasLoaded: true, lastError: away.includes(id) ? 'no answer' : null, summary: null });
  useMachinesStore.setState({ machines: ids.map((id) => ({ id, name: id, pairingMark: `${id}-1` })) });
  useInventoryStore.setState({ inventoriesByMachineId: Object.fromEntries(ids.map((id) => [id, inventory(id)])) });
}
const waits = (id) => sessionComputer(id, 'P', 'S').sendWaitMs;
const before = { machines: useMachinesStore.getState(), inventory: useInventoryStore.getState() };
afterAll(() => {
  useMachinesStore.setState(before.machines, true);
  useInventoryStore.setState(before.inventory, true);
});
beforeEach(() => {
  asked.length = 0;
  holders = [];
  unanswered = null;
});

test('a message is sent again only to a computer that delivers it once', () => {
  computers(['old', 'new']);
  capabilities = { new: ['sendRequestLedger'] };
  expect(waits('old')).toBeUndefined();
  expect(waits('new')).toBe(15_000);
  // Its endpoint is asked for again while the connection is made: it is still the same computer.
  capabilities = {};
  expect(waits('new')).toBe(15_000);
  // Its Ghostex went back to a version that can't.
  capabilities = { new: ['linkCompression'] };
  expect(waits('new')).toBeUndefined();
  capabilities = {};
  expect(waits('new')).toBeUndefined();
});

test('a message waits only as long as a change of network takes, whether another computer can hold it or the phone keeps it', async () => {
  capabilities = { chat: ['sendRequestLedger'] };
  computers(['chat', 'other']);
  await heldSendRpc('chat', 'P:S', 'listHeldSessionChatSends', { serverId: 'server' });
  expect(waits('chat')).toBe(15_000);
  holders = ['other'];
  await heldSendRpc('chat', 'P:S', 'listHeldSessionChatSends', { serverId: 'server' });
  expect(waits('chat')).toBe(15_000);
  // Gone as well, it holds nothing.
  computers(['chat', 'other'], ['other']);
  expect(waits('chat')).toBe(15_000);
});

test('a message taken back stops trying, whether another computer holds it or its text is in the box again', async () => {
  computers(['alone']);
  const hold = { serverId: 'server', text: 'Hello', sendRequestId: 'id-1' };
  const stopped = await whileOut({ sendRequestId: 'id-1' }, async (out) => {
    const answer = await heldSendRpc('alone', 'P:S', 'holdSessionChatSend', hold);
    expect(answer.error?.code).toBe('noHoldComputer');
    return out.givenUp;
  });
  expect(stopped).toBe(true);
  computers(['alone', 'other']);
  holders = ['other'];
  expect((await heldSendRpc('alone', 'P:S', 'holdSessionChatSend', hold)).error).toBeNull();
  expect(asked.at(-1)).toBe('other holdSessionChatSend');
});

test('the held messages of a computer that is away are unknown, not none', async () => {
  computers(['chat', 'other']);
  holders = ['other'];
  const hold = { serverId: 'server', text: 'Hello', sendRequestId: 'id-1' };
  expect((await heldSendRpc('chat', 'P:S', 'holdSessionChatSend', hold)).error).toBeNull();
  computers(['chat', 'other'], ['other']);
  const list = await heldSendRpc('chat', 'P:S', 'listHeldSessionChatSends', { serverId: 'server' });
  expect(list.error?.code).toBe('unreachable');
  const cancel = await heldSendRpc('chat', 'P:S', 'cancelHeldSessionChatSend', { id: 'held-7' });
  expect(cancel.error?.code).toBe('unreachable');
  // Taken off the phone, it is not waited for any more.
  computers(['chat']);
  expect((await heldSendRpc('chat', 'P:S', 'listHeldSessionChatSends', { serverId: 'server' })).error).toBeNull();
});

test('while another computer is still connecting, what it holds is unknown, not none', async () => {
  const list = () => heldSendRpc('just opened', 'P:new', 'listHeldSessionChatSends', { serverId: 'server' });
  const inventory = (id, hasLoaded, fromCache, lastError = null) => {
    const { inventoriesByMachineId } = useInventoryStore.getState();
    const next = { hasLoaded, fromCache, lastError, summary: null };
    useInventoryStore.setState({ inventoriesByMachineId: { ...inventoriesByMachineId, [id]: next } });
  };
  computers(['just opened', 'other']);
  inventory('other', false, false);
  expect((await list()).error?.code).toBe('unreachable');
  inventory('other', true, true);
  expect((await list()).error?.code).toBe('unreachable');
  inventory('other', true, false);
  expect((await list()).error).toBeNull();
  // It can't be reached: nobody waits for it.
  inventory('other', true, true, 'no answer');
  expect((await list()).error).toBeNull();
});

test('a computer that brings a picture meanwhile is not away, however long its small answer takes', async () => {
  computers(['busy', 'gone']);
  const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
  const picture = beginLinkTransfer('busy', 60_000, 'file');
  picture.came(16_000);
  unanswered = async () => {
    await pause();
    picture.came(16_000);
  };
  await pause();
  await checkComputer({ id: 'busy' });
  expect(sessionComputer('busy', 'P', 'S').offline).toBe(false);
  expect(sessionComputer('busy', 'P', 'S').answeredAtMs).toBeGreaterThan(0);
  // One that brought something before it was asked, and nothing since.
  unanswered = pause;
  await pause();
  await checkComputer({ id: 'busy' });
  expect(sessionComputer('busy', 'P', 'S').offline).toBe(true);
  picture(true);
  await checkComputer({ id: 'gone' });
  expect(sessionComputer('gone', 'P', 'S').offline).toBe(true);
});

test('nor is one that still brings a chat over the connection before the one in use', async () => {
  computers(['moving']);
  const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
  unanswered = async (id) => {
    await pause();
    noteOldProgress(id);
  };
  await checkComputer({ id: 'moving' });
  expect(sessionComputer('moving', 'P', 'S').offline).toBe(false);
});

test('every sign of the computer reaches its open chats, also when nobody noticed that it was gone', async () => {
  computers(['back', 'other']);
  const told = [];
  const stop = subscribeSessionComputer('back', 'P', 'S', (computer) => told.push(computer));
  const from = Date.now();
  computerAnswers('back');
  expect(told).toHaveLength(1);
  expect(told[0].offline).toBe(false);
  expect(told[0].answeredAtMs).toBeGreaterThanOrEqual(from);
  computerAnswers('other');
  expect(told).toHaveLength(1);
  await new Promise((resolve) => setTimeout(resolve, 5));
  computerAnswers('back');
  expect(told).toHaveLength(2);
  expect(told[1].answeredAtMs).toBeGreaterThan(told[0].answeredAtMs);
  // The list still says that it could not be read: the sign is told all the same.
  computers(['back', 'other'], ['back']);
  told.length = 0;
  await new Promise((resolve) => setTimeout(resolve, 5));
  computerAnswers('back');
  expect(told).toHaveLength(1);
  expect(told[0].offline).toBe(true);
  stop();
  computerAnswers('back');
  expect(told).toHaveLength(1);
});

test('the phone keeps a message for every computer but one known to type it twice, or a Cloud Box', () => {
  const keeps = (id) => sessionComputer(id, 'P', 'S').keepsSends === true;
  computers(['unknown', 'once', 'before']);
  capabilities = { once: ['sendRequestLedger'], before: ['linkCompression'] };
  expect([keeps('unknown'), keeps('once'), keeps('before')]).toEqual([true, true, false]);
  expect(waits('unknown')).toBeUndefined();
  // Asked for again while the connection is made, and then an older version.
  capabilities = {};
  expect(keeps('once')).toBe(true);
  capabilities = { once: ['linkCompression'] };
  expect(keeps('once')).toBe(false);
  capabilities = {};
});

test('a chat hears under which pairing its computer is, and nothing is kept for one without', () => {
  computers(['pc']);
  const marks = [];
  const stop = subscribeSessionComputer('pc', 'P', 'S', (computer) => marks.push(computer.pairing));
  expect(sessionComputer('pc', 'P', 'S').pairing).toBe('pc-1');
  useMachinesStore.setState({ machines: [{ id: 'pc', name: 'pc', pairingMark: 'pc-2' }] });
  expect(marks).toEqual(['pc-2']);
  stop();
  useMachinesStore.setState({ machines: [{ id: 'pc', name: 'pc' }] });
  expect(sessionComputer('pc', 'P', 'S')).not.toHaveProperty('keepsSends');
});

test('after a new pairing nothing goes before the phone knows what the computer can do', () => {
  computers(['pc']);
  capabilities = { pc: ['sendRequestLedger'] };
  const told = [];
  const stop = subscribeSessionComputer('pc', 'P', 'S', (computer) => told.push(computer));
  capabilities = {};
  notePairingChanged('pc');
  stop();
  expect(told).toHaveLength(1);
  expect(told[0].keepsSends).toBe(true);
  expect(told[0].sendWaitMs).toBeUndefined();
});
