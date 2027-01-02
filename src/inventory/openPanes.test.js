// Which rows carry the dot for a chat that is open on a computer: from the lists the computers send.
import { expect, test } from 'bun:test';

require('../app/deepLinks');
const { parseMobileSummary } = require('../contract/mobileSummary');
const { slimSummaryForCache } = require('./slimSummary');
const { openRowsOf } = require('./openPanes');

const chat = (serverId, sessionId, more = {}) => ({
  provider: 'zmx',
  projectId: 'P1',
  sessionId,
  globalRef: `${serverId}:P1:${sessionId}`,
  title: sessionId,
  ...more,
});
const list = (sessions, openPanes) => ({
  summary: parseMobileSummary(JSON.stringify({ sessions, projects: [], ...(openPanes === undefined ? {} : { openPanes }) })),
});

test('a computer says what it has open, chats of another computer too', () => {
  const open = openRowsOf({
    here: list([chat('S1', 'G1'), chat('S1', 'G2')], ['S1:P1:G1', 'S2:P1:G1']),
    mac: list([chat('S2', 'G1'), chat('S2', 'G2')]),
  });
  expect([...open.rows]).toEqual(['here:G1', 'mac:G1']);
  expect([...open.projects]).toEqual(['here:P1', 'mac:P1']);
});

test('the coordinators above an open thread stand in for it, and a loop among them ends', () => {
  const open = openRowsOf({
    here: list(
      [
        chat('S1', 'top', { coordinatorSessionId: 'middle' }),
        chat('S1', 'middle', { coordinatorSessionId: 'top' }),
        chat('S1', 'thread', { coordinatorSessionId: 'middle' }),
      ],
      ['S1:P1:thread'],
    ),
  });
  expect([...open.rows]).toEqual(['here:thread']);
  expect([...open.above]).toEqual(['here:middle', 'here:top']);
});

test('an older computer, and one with nothing open, give no dot', () => {
  expect(openRowsOf({ here: list([chat('S1', 'G1')]) }).rows.size).toBe(0);
  expect(openRowsOf({ here: list([chat('S1', 'G1')], 'S1:P1:G1') }).rows.size).toBe(0);
});

test('what was open is not kept in the saved copy', () => {
  const { summary } = list([chat('S1', 'G1')], ['S1:P1:G1']);
  expect(summary.openPanes).toEqual(['S1:P1:G1']);
  expect(JSON.stringify(slimSummaryForCache(summary))).not.toContain('openPanes');
});
