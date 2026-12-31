// Keeping the newest rows of a chat that is not open (`textAhead.ts`): one question, and nothing the core asks for is carried out.
import { afterAll, afterEach, expect, jest, mock, test } from 'bun:test';

const asked = [];
const heard = [];
const stored = [];
const painted = [];
/** Whether the phone keeps what it is given. */
let fits = true;
let chat = { result: { status: 'ready' }, error: null };
let rounds = {};
/** What happens while the question is out. */
let meanwhile = async () => undefined;
const rows = { revision: 2, itemsSplice: { start: 0, deleteCount: 0, items: [{ kind: 'message' }] }, snapshot: { status: 'ready' } };
const core = {
  starting: () => null,
  settle: async (events) => {
    const list = events.map((json) => (json.startsWith('{') ? JSON.parse(json) : { type: 'sessionDirectoryChanged' }));
    heard.push(...list);
    return {
      handled: list.map(({ type }) => ({ ok: true, effects: rounds[type]?.effects ?? [] })),
      frame: list.map(({ type }) => rounds[type]?.frame).find((frame) => frame !== undefined) ?? null,
    };
  },
  dispose: () => void stored.push('disposed'),
};
const real = {
  backend: { ...(await import('./core-backend')) },
  transport: { ...(await import('./transport')) },
  storage: { ...(await import('./storage')) },
  boot: { ...(await import('./boot')) },
  paintedChat: { ...(await import('./paintedChat')) },
};
mock.module('./core-backend', () => ({ ...real.backend, createChatCoreBackend: () => core }));
mock.module('./transport', () => ({
  ...real.transport,
  sessionChatRpc: async (_machine, method, params) => (asked.push([method, params.limit]), await meanwhile(), chat),
}));
mock.module('./storage', () => ({ ...real.storage, writeRecord: async (key) => void stored.push(key.store) }));
mock.module('./boot', () => ({ ...real.boot, readComposerBoot: async () => ({ entry: {}, chatSettings: {} }) }));
mock.module('./paintedChat', () => ({
  ...real.paintedChat,
  writePaintedChat: (_machine, key, document, items) => (painted.push([key, document.status, items.length]), fits),
}));
const { keepChatText } = await import('./textAhead');
const { notePairingChanged } = await import('../../machines/pairingEpoch');
const { useInventoryStore } = await import('../../inventory/store');
afterAll(() => {
  mock.module('./core-backend', () => real.backend);
  mock.module('./transport', () => real.transport);
  mock.module('./storage', () => real.storage);
  mock.module('./boot', () => real.boot);
  mock.module('./paintedChat', () => real.paintedChat);
});
afterEach(() => {
  for (const list of [asked, heard, stored, painted]) list.length = 0;
  chat = { result: { status: 'ready' }, error: null };
  fits = true;
  rounds = {};
  meanwhile = async () => undefined;
});
const target = { machine: { id: 'one', name: 'One' }, projectId: 'p', sessionId: 's' };
const unsend = { store: 'unsend', suffix: 's' };
const opening = {
  start: {
    effects: [
      { type: 'readComposerBoot', requestId: 1 },
      { type: 'readRetainedSnapshot' },
      { type: 'subscribe', limit: 300, catalog: true },
      { type: 'sendRpc', requestId: 7, method: 'readSessionChat', params: {} },
    ],
  },
  composerBootRead: { effects: [{ type: 'readStorage', key: unsend }, { type: 'readStorageBatch', keys: [unsend] }] },
  rpcSettled: { frame: rows },
};

test("one question brings the chat's rows, and they are kept", async () => {
  rounds = opening;
  expect(await keepChatText(target)).toBe(true);
  expect(asked).toEqual([['readSessionChat', 300]]);
  expect(painted).toEqual([[JSON.stringify(['one', 'p', 's']), 'ready', 1]]);
  expect(heard.find(({ type }) => type === 'rpcSettled')).toMatchObject({ requestId: 7, result: { status: 'ready' } });
  expect(stored).toEqual(['disposed']);
});

test('a message that still waits on the phone stays there: the core hears of none, and nothing it asks for is done', async () => {
  rounds = {
    ...opening,
    storageLoaded: {
      effects: [
        { type: 'sendRpc', requestId: 8, method: 'sendSessionChatMessage', params: { text: 'x' } },
        { type: 'sendRpc', requestId: 9, method: 'setSessionChatDraft', params: {} },
        { type: 'writeStorage', key: unsend, value: null, durable: true },
        { type: 'writeRetainedSnapshot', value: '{}' },
      ],
    },
  };
  await keepChatText(target);
  expect(heard.filter(({ type }) => type === 'storageLoaded')).toEqual([{ type: 'storageLoaded', key: unsend, value: null }]);
  expect(heard.find(({ type }) => type === 'storageBatchLoaded').records).toEqual([{ key: unsend, value: null }]);
  expect(asked.map(([method]) => method)).toEqual(['readSessionChat']);
  expect(stored).toEqual(['disposed']);
});

test('nothing is kept of a chat that is still loading or did not answer', async () => {
  rounds = { ...opening, rpcSettled: { frame: { ...rows, snapshot: { status: 'ready', loadingStage: 'indicator' } } } };
  expect(await keepChatText(target)).toBe(false);
  chat = { error: { code: null, message: 'no' } };
  expect(await keepChatText(target)).toBe(false);
  expect(painted).toEqual([]);
});

test('rows that are only bare text so far are filled in before they are kept, by the timer of the core', async () => {
  const frame = (revision, pending) => ({ revision, itemsSplice: { start: 0, deleteCount: revision === 2 ? 0 : 1, items: [{ kind: 'message', message: { pending } }] }, snapshot: { status: 'ready' } });
  rounds = { ...opening, rpcSettled: { effects: [{ type: 'setTimer', delayMs: 1 }], frame: frame(2, true) }, tick: { frame: frame(3) } };
  expect(await keepChatText(target)).toBe(true);
  expect(heard.filter(({ type }) => type === 'tick').length).toBe(1);
  expect(painted.length).toBe(1);
  // It never fills them in: better none than rows that move.
  rounds = { ...rounds, tick: { effects: [{ type: 'setTimer', delayMs: 1 }] } };
  expect(await keepChatText(target)).toBe(false);
  rounds = { ...rounds, rpcSettled: { frame: frame(2, true) } };
  expect(await keepChatText(target)).toBe(false);
  expect(painted.length).toBe(1);
});

test('only rows that are kept have to be filled in: none a shut line holds, but the one before it, however far back', async () => {
  const chatOf = (pending) => ({
    revision: 2,
    itemsSplice: { start: 0, deleteCount: 0, items: Array.from({ length: 40 }, (_, at) => ({ kind: 'message', message: { pending: at === pending } })) },
    snapshot: { status: 'ready', quietView: { stretches: [{ key: 'quiet:a', start: 1, end: 39, tail: { row: 38 } }] } },
  });
  rounds = { ...opening, rpcSettled: { frame: chatOf(30) } };
  expect(await keepChatText(target)).toBe(true);
  rounds = { ...opening, rpcSettled: { frame: chatOf(0) } };
  expect(await keepChatText(target)).toBe(false);
  expect(painted.length).toBe(1);
});

test('a chat whose rows the phone could not keep does not count as one with rows', async () => {
  rounds = opening;
  fits = false;
  expect(await keepChatText(target)).toBe(false);
});

test('rows of a computer that is paired anew while they are asked for are not kept', async () => {
  rounds = opening;
  meanwhile = async () => notePairingChanged('one');
  expect(await keepChatText(target)).toBe(false);
  expect(painted).toEqual([]);
  meanwhile = async () => undefined;
  expect(await keepChatText(target)).toBe(true);
});

test('a question without an answer is given up after eight seconds', async () => {
  const sizes = [];
  rounds = opening;
  const answer = Promise.withResolvers();
  meanwhile = () => answer.promise;
  jest.useFakeTimers();
  try {
    let kept;
    void keepChatText(target, { answered: (size) => sizes.push(size) }).then((value) => (kept = value));
    jest.advanceTimersByTime(7_900);
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
    expect(kept).toBeUndefined();
    jest.advanceTimersByTime(200);
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
    expect(kept).toBe(false);
    answer.resolve();
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
    expect(painted).toEqual([]);
  } finally {
    jest.useRealTimers();
  }
  expect(sizes).toEqual([0]);
});

test('once a chat is tapped nothing more of it is worked out', async () => {
  rounds = opening;
  let asked = 0;
  expect(await keepChatText(target, { stopped: () => (asked += 1) > 0 })).toBe(false);
  expect(asked).toBe(1);
  // Also in the middle of it.
  asked = 0;
  expect(await keepChatText(target, { stopped: () => (asked += 1) > 2 })).toBe(false);
  expect(asked).toBe(3);
  expect(painted).toEqual([]);
});

test("the rows are drawn with the tool call lines the chat's computer has switched on", async () => {
  rounds = opening;
  const toolCards = async (builtInFeatures) => {
    heard.length = 0;
    useInventoryStore.setState({ inventoriesByMachineId: { one: { summary: { builtInFeatures } } } });
    await keepChatText(target);
    return heard.find(({ type }) => type === 'composerBootRead').read.chatSettings.toolCards;
  };
  try {
    expect(await toolCards(['toolCallLines'])).toBe(true);
    expect(await toolCards([])).toBe(false);
  } finally {
    useInventoryStore.setState({ inventoriesByMachineId: {} });
  }
});

test('rows are kept with the document as its last change left it', async () => {
  const change = { revision: 3, documentPatch: { base: 2, keys: { status: { to: 'empty' } }, gone: [] } };
  rounds = {
    ...opening,
    rpcSettled: { frame: rows, effects: [{ type: 'readStorage', key: { store: 'late', suffix: 's' } }] },
    storageLoaded: { frame: change },
  };
  expect(await keepChatText(target)).toBe(true);
  expect(painted.map(([, status]) => status)).toEqual(['empty']);
});
