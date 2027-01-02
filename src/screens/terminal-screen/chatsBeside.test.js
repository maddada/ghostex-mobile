// Which chats beside the selected one may be mounted before anybody goes there (`chatsBeside.ts`).
import { afterAll, expect, mock, test } from 'bun:test';

const real = {
  lookups: { ...(await import('./session-lookups')) },
  link: { ...(await import('../../chat/rust/machine-link')) },
};
let route = 'socket';
mock.module('./session-lookups', () => ({
  ...real.lookups,
  machineTargetFor: (id) => (id === 'gone' ? null : { id, name: 'One' }),
}));
mock.module('../../chat/rust/machine-link', () => ({ ...real.link, chatMachineLink: () => ({ current: () => route }) }));
const { runsAhead } = await import('./chatsBeside');

afterAll(() => {
  mock.module('./session-lookups', () => real.lookups);
  mock.module('../../chat/rust/machine-link', () => real.link);
});

const tab = (machineId = 'one') => ({ sessionKey: 'k', machineId, ghostexSessionId: 's' });
const list = (session) => ({ sessions: [{ sessionId: 's', projectId: 'p', isSleeping: false, ...session }] });

test('a chat is mounted ahead whether its session is up or asleep', () => {
  expect(runsAhead(tab(), list({}), false)).toBe(true);
  expect(runsAhead(tab(), list({ isSleeping: true }), false)).toBe(true);
});

test('not a draft, one in a box or an unknown one', () => {
  expect(runsAhead(tab(), list({ isDraft: true }), false)).toBe(false);
  expect(runsAhead(tab(), list({ agentbox: {} }), false)).toBe(false);
  expect(runsAhead(tab(), { sessions: [] }, false)).toBe(false);
});

test('only where the computer answers', () => {
  expect(runsAhead(tab('gone'), list({}), false)).toBe(false);
  expect(runsAhead(tab(), list({}), true)).toBe(false);
  route = 'exec';
  expect(runsAhead(tab(), list({}), false)).toBe(false);
  route = 'socket';
});
