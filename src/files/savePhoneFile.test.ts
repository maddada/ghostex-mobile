/**
 * Run with `bun test src/files/savePhoneFile.test.ts`: which of the computer's links Download reads a chat's file
 * through. The browser link answers only for the kinds a browser shows; a document of the project still comes.
 */

// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types).
type Matchers = { toBe(expected: unknown): void; toEqual(expected: unknown): void };
declare const require: (path: string) => unknown;
const { afterAll, expect, mock, test } = require('bun:test') as {
  afterAll: (body: () => void) => void;
  expect: (value: unknown) => Matchers;
  mock: { module: (path: string, make: () => unknown) => void };
  test: (name: string, body: () => Promise<void> | void) => void;
};

type Asked = { action: string; path?: string };
let asked: string[] = [];
const files = ['trip/Plan.pdf', 'trip/List.docx'];

const realTransport = { ...(require('../chat/rust/transport') as Record<string, unknown>) };
const realInventoryStore = { ...(require('../inventory/store') as Record<string, unknown>) };
const realMachinesStore = { ...(require('../machines/store') as Record<string, unknown>) };
const realMachineLinks = { ...(require('../webPreview/machineLinks') as Record<string, unknown>) };

const answer = ({ action, path = '' }: Asked): Record<string, unknown> => {
  if (action === 'openLink')
    return files.includes(path) ? { linkPath: `/folder/${path}` } : { error: 'Paths must stay inside the project.' };
  if (path.startsWith('../')) return { error: 'Not named.' };
  if (!files.includes(path)) return { error: 'Gone.' };
  return path.endsWith('.docx') ? { error: 'Not for a browser.' } : { linkPath: `/browser/${path}` };
};
mock.module('../chat/rust/transport', () => ({
  ...realTransport,
  sessionChatRpc: async (_machine: unknown, _method: string, params: Asked) => {
    asked.push(params.action);
    return { result: answer(params), error: null };
  },
}));
const storeOf = (state: object) => Object.assign(() => state, { getState: () => state, subscribe: () => () => {} });
const summary = { summary: { projects: [{ projectId: 'P1', path: '/work/shop' }] } };
mock.module('../inventory/store', () => ({
  ...realInventoryStore,
  useInventoryStore: storeOf({ inventoriesByMachineId: { m: summary } }),
}));
mock.module('../machines/store', () => ({
  ...realMachinesStore,
  useMachinesStore: storeOf({ machines: [{ id: 'm', name: 'Computer' }] }),
}));
mock.module('../webPreview/machineLinks', () => ({ ...realMachineLinks, gxserverPhoneOrigin: async () => 'http://pc' }));
afterAll(() => {
  mock.module('../chat/rust/transport', () => realTransport);
  mock.module('../inventory/store', () => realInventoryStore);
  mock.module('../machines/store', () => realMachinesStore);
  mock.module('../webPreview/machineLinks', () => realMachineLinks);
});

const { chatFileAddress } = require('./savePhoneFile') as {
  chatFileAddress: (file: { machineId: string; projectId: string; sessionId: string; path: string }) => Promise<string>;
};
const { downloadFolderName } = require('./downloadFolder') as { downloadFolderName: (uri: string) => string };
const address = (path: string): Promise<string> => {
  asked = [];
  return chatFileAddress({ machineId: 'm', projectId: 'P1', sessionId: 'S1', path }).catch(
    (failure: Error) => failure.message,
  );
};

test('a PDF comes through the browser link, a document through the link of the project', async () => {
  expect(await address('trip/Plan.pdf')).toBe('http://pc/browser/trip/Plan.pdf');
  expect(asked).toEqual(['browserLink']);
  expect(await address('trip/List.docx')).toBe('http://pc/folder/trip/List.docx');
});

test("a file that is gone keeps the computer's words", async () => {
  expect(await address('trip/Old.docx')).toBe('Gone.');
});

test('a file outside the project that the chat does not name is asked for once and refused', async () => {
  expect(await address('../private/List.docx')).toBe('Not named.');
  expect(asked).toEqual(['browserLink']);
});

test('the folder of downloads is named with its place', () => {
  const tree = 'content://com.android.externalstorage.documents/tree/';
  expect(downloadFolderName(`${tree}primary%3ADownload%2FGhostex`)).toBe('Download/Ghostex');
  expect(downloadFolderName(`${tree}1A2B-3C4D%3AMusic/`)).toBe('Music');
});
