/** An older computer rejects an unfamiliar Keep value. Never retry or dismiss the request. */
import { parseInbox } from './list';

declare const test: (name: string, body: () => Promise<void>) => void;
declare const expect: (actual: unknown) => { toEqual(expected: unknown): void };
declare const jest: { mock(specifier: string, factory: () => unknown): void };

const sent: string[] = [];
let settled = false;
jest.mock('../chat/rust/transport', () => ({
  sessionChatRpc: async (_machine: unknown, _method: string, params: { answer: { keep: string } }) => {
    sent.push(params.answer.keep);
    return { error: { code: 'badRequest', message: 'answer.keep must be always, week or month.' } };
  },
}));
jest.mock('../machines/store', () => ({
  enabledMachines: () => [{ id: 'm' }],
  useMachinesStore: { getState: () => ({}) },
}));
jest.mock('./store', () => ({ refreshInbox: () => undefined }));
jest.mock('./runStore', () => ({ changeInboxRun: () => { settled = true; } }));

const { answerInboxSecret } = await import('./secret');

test('Keep respects both menu versions and a rejected Save leaves the card open', async () => {
  const legacy = ['always', 'week', 'month'];
  const all = ['always', 'hour', 'day', 'threeDays', 'week', 'month'];
  const choices = (values: string[]) => values.map((value) => ({ value, label: value }));
  const project = (extended: boolean) => {
    const secret = { requestId: 'r', keeps: choices(legacy), keepChoices: extended ? choices(all) : undefined };
    const pings = [{ id: 'r', sessionId: 'G1', kind: 'secret', title: 'Example', secret }];
    return parseInbox('m', { projects: [{ projectId: 'p', name: 'Example', pings, finished: [], snoozed: [] }] })[0]!;
  };
  expect(project(false).pings[0]!.secret?.keeps.map((choice) => choice.value)).toEqual(legacy);
  const current = project(true);
  const item = current.pings[0]!;
  expect(item.secret?.keeps.map((choice) => choice.value)).toEqual(all);
  for (const keep of ['hour', 'day', 'threeDays']) {
    const error = await answerInboxSecret(current, item, { type: 'save', secret: 'fixture', keep });
    expect(error).toEqual('Secret not saved. Update Ghostex on the computer to use this expiry.');
  }
  expect(sent).toEqual(['hour', 'day', 'threeDays']);
  expect(settled).toEqual(false);
});
