// How long a message keeps going to its computer after the connection was lost, and what happens to it afterwards.
import { afterAll, beforeEach, expect, mock, test } from 'bun:test';

const real = { transport: { ...(await import('./transport')) }, endpoint: { ...(await import('./serverEndpoint')) } };
let capabilities = {};
let holders = [];
const asked = [];
mock.module('./serverEndpoint', () => ({ ...real.endpoint, knownCapabilities: (id) => capabilities[id] ?? [] }));
mock.module('./transport', () => ({
  ...real.transport,
  RPC_EXEC_TIMEOUT_MS: 75_000,
  sessionChatRpc: async (machine, method) => {
    asked.push(`${machine.id} ${method}`);
    return { result: { knowsComputer: holders.includes(machine.id), sends: [] }, error: null };
  },
}));
afterAll(() => {
  mock.module('./serverEndpoint', () => real.endpoint);
  mock.module('./transport', () => real.transport);
});
const { heldSendRpc, sessionComputer } = await import('./computer');
const { whileOut } = await import('./sendsOut');
const { useMachinesStore } = await import('../../machines/store');
const { useInventoryStore } = await import('../../inventory/store');

/** The phone's computers, and which of them it can't reach. */
function computers(ids, away = []) {
  const inventory = (id) => ({ hasLoaded: true, lastError: away.includes(id) ? 'no answer' : null, summary: null });
  useMachinesStore.setState({ machines: ids.map((id) => ({ id, name: id })) });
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
});

test('a message is sent again only to a computer that delivers it once', () => {
  computers(['old', 'new']);
  capabilities = { new: ['sendRequestLedger'] };
  expect(waits('old')).toBeUndefined();
  expect(waits('new')).toBe(75_000);
  // Its endpoint is asked for again while the connection is made: it is still the same computer.
  capabilities = {};
  expect(waits('new')).toBe(75_000);
  // Its Ghostex went back to a version that can't.
  capabilities = { new: ['linkCompression'] };
  expect(waits('new')).toBeUndefined();
  capabilities = {};
  expect(waits('new')).toBeUndefined();
});

test('where another computer can hold the message it waits only as long as a change of network takes', async () => {
  capabilities = { chat: ['sendRequestLedger'] };
  computers(['chat', 'other']);
  await heldSendRpc('chat', 'P:S', 'listHeldSessionChatSends', { serverId: 'server' });
  expect(waits('chat')).toBe(75_000);
  holders = ['other'];
  await heldSendRpc('chat', 'P:S', 'listHeldSessionChatSends', { serverId: 'server' });
  expect(waits('chat')).toBe(15_000);
  // Gone as well, it holds nothing.
  computers(['chat', 'other'], ['other']);
  expect(waits('chat')).toBe(75_000);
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
