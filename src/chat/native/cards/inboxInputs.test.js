import { expect, test } from 'bun:test';

import { inboxChat, NOT_IN_INBOX, sameInbox, samePlace, steadyHeight } from './inboxInputs';

const dispatch = () => undefined;
const workDock = { rows: [] };
const inputs = (document, more = {}, chat = {}) => ({
  document,
  chat: { dispatch, state: { document }, painted: null, ...chat },
  typing: false,
  ...more,
});

test('another frame with the same parts draws nothing', () => {
  expect(sameInbox(inputs({ workDock, queue: 1 }), inputs({ workDock, queue: 1 }))).toBe(true);
});

test('a part that changed, came or went draws it', () => {
  const was = inputs({ workDock, queue: 1 });
  expect(sameInbox(was, inputs({ workDock: { rows: [] }, queue: 1 }))).toBe(false);
  expect(sameInbox(was, inputs({ workDock, queue: 1, somethingNew: true }))).toBe(false);
  expect(sameInbox(was, inputs({ workDock }))).toBe(false);
  expect(sameInbox(was, inputs(null))).toBe(false);
});

test('what it was told by the screen draws it, and another chat does', () => {
  const was = inputs({ workDock });
  expect(sameInbox(was, inputs({ workDock }, { typing: true }))).toBe(false);
  expect(sameInbox(was, inputs({ workDock }, {}, { dispatch: () => undefined }))).toBe(false);
});

/** Every part of the document the Inbox, its rows and its sheets read, `transcriptFlags` included. */
const READ =
  'workDock coordinatorBoard workAsksSettled workCards workingCard secretRequests relayedApprovals queue ' +
  'answeredPages answersBelow finalIds forkFromMessageAvailable laterQuestions openQuestions pageAnswer pageAnsweredAt ' +
  'pageOpenQuestions pageSentAt rewindAvailable rewindEnabled savedPrompts starredPages withdrawnPages';

test('what the Inbox reads is never left out', () => {
  expect(READ.split(' ').filter((part) => NOT_IN_INBOX.has(part))).toEqual([]);
});

test('a new minute draws it, for the ages an older chat core leaves to the phone', () => {
  const was = inputs({ workDock }, { minute: 1 });
  expect(sameInbox(was, inputs({ workDock }, { minute: 1 }))).toBe(true);
  expect(sameInbox(was, inputs({ workDock }, { minute: 2 }))).toBe(false);
});

test('a tap in the Inbox sees the chat as it is now, also if the Inbox was not drawn since', () => {
  let now = { composer: { text: 'half a' } };
  const core = { state: now, latest: () => now, dispatch: () => undefined, machine: 'm' };
  const dispatch = () => undefined;
  const chat = inboxChat(core, dispatch);
  now = { composer: { text: 'half a sentence' } };
  expect(chat.state.composer.text).toBe('half a sentence');
  expect(chat.dispatch).toBe(dispatch);
  expect(chat.machine).toBe('m');
});

test('a height that only rounds another way is the same height', () => {
  expect(steadyHeight(34, 34.3)).toBe(34);
  expect(steadyHeight(34, 33.7)).toBe(34);
  expect(steadyHeight(34, 35)).toBe(35);
  expect(steadyHeight(0, 28.2)).toBe(28.2);
});

test('the artwork is placed again once the Inbox moved, not for a rounding', () => {
  const was = { x: 0, y: 500, width: 411, height: 800 };
  expect(samePlace(was, { ...was, y: 500.4 })).toBe(true);
  expect(samePlace(was, { ...was, y: 512 })).toBe(false);
  expect(samePlace(was, { ...was, height: 790 })).toBe(false);
});
