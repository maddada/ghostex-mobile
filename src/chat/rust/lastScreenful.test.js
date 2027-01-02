// What a chat beside the open one asks for over a slow line (lastScreenful.ts).
import { afterAll, beforeEach, expect, mock, test } from 'bun:test';

const real = { ...(await import('./machine-link')) };
/** The questions asked, and what the computer says to each. */
let asked = [];
let says = () => null;
mock.module('./machine-link', () => ({
  ...real,
  chatMachineLink: () => ({
    passiveRequest: async (_method, params, _timeoutMs, signal) => {
      asked.push(params);
      const answer = says(params, signal);
      return answer === null ? { kind: 'fallBack' } : { kind: 'answered', answer };
    },
  }),
}));
const { lastScreenful } = await import('./lastScreenful');
afterAll(() => mock.module('./machine-link', () => real));

const read = { projectId: 'p', sessionId: 's', limit: 300, cutToolOutputs: true };
const no = { error: { code: 'internal', message: 'no' } };
/** A chat of `turns` turns, each a question and an answer, of which a page holds `perPage`. */
const chat = (turns, perPage) => (params) => {
  if (params.historyMode !== 'turns') return { error: null, result: { messages: ['whole'], status: 'ready' } };
  const end = params.beforeOffset ?? turns;
  const begin = Math.max(0, end - perPage);
  const messages = Array.from({ length: end - begin }, (_, at) => [`q${begin + at}`, `a${begin + at}`]).flat();
  return { error: null, result: { messages, hasMore: begin > 0, beforeOffset: begin, status: 'ready', newest: end === turns } };
};
let off;
const ask = (working = false) => lastScreenful({ id: 'one' }, read, working, off.signal);
beforeEach(() => {
  [asked, off] = [[], new AbortController()];
});

test('short turns come in one page', async () => {
  says = chat(50, 3);
  expect((await ask()).result).toEqual({
    messages: ['q47', 'a47', 'q48', 'a48', 'q49', 'a49'],
    hasMore: true,
    beforeOffset: 47,
    status: 'ready',
    newest: true,
  });
  expect(asked).toEqual([{ ...read, limit: 12, historyMode: 'turns' }]);
});

test('of long turns, one to a page, the last three come, in order', async () => {
  says = chat(50, 1);
  expect((await ask()).result).toMatchObject({ messages: ['q47', 'a47', 'q48', 'a48', 'q49', 'a49'], beforeOffset: 47 });
  expect(asked.map(({ beforeOffset }) => beforeOffset)).toEqual([undefined, 49, 48]);
});

test('a chat with one turn has no more to ask for', async () => {
  says = chat(1, 1);
  expect((await ask()).result).toMatchObject({ messages: ['q0', 'a0'], hasMore: false });
  expect(asked.length).toBe(1);
});

test('a chat at work, one nobody wrote in and one that is not read by turns come as usual, but short', async () => {
  const whole = { ...read, limit: 40 };
  says = chat(50, 1);
  expect((await ask(true)).result.messages).toEqual(['whole']);
  expect(asked).toEqual([whole]);
  says = chat(0, 1);
  expect((await ask()).result.messages).toEqual(['whole']);
  says = (params) => (params.historyMode === 'turns' ? no : chat(1, 1)(params));
  expect((await ask()).result.messages).toEqual(['whole']);
  expect(asked.slice(-1)).toEqual([whole]);
});

test('when an earlier page does not come, the newest one is enough', async () => {
  says = (params) => (params.beforeOffset === undefined ? chat(50, 1)(params) : null);
  expect((await ask()).result).toMatchObject({ messages: ['q49', 'a49'], hasMore: true, beforeOffset: 49 });
});

test('called off, it asks for nothing more and brings nothing', async () => {
  says = (params) => {
    if (params.beforeOffset !== undefined) off.abort();
    return chat(50, 1)(params);
  };
  expect(await ask()).toBe(null);
  expect(asked.length).toBe(2);
  // Nor in another way when the connection is gone.
  [asked, off] = [[], new AbortController()];
  says = () => null;
  expect(await ask()).toBe(null);
  expect(asked.length).toBe(1);
});
