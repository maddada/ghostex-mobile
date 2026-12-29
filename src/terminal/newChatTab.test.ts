/** Run with `bun test src/terminal/newChatTab.test.ts`: a new chat's tab is there before its screen is. */

declare const require: (name: string) => any;
const { expect, test } = require('bun:test');

// First, as in the app: it and the store load each other.
await import('../app/deepLinks');
const { useTerminalStore } = await import('./sessions');
const { demoMachineRecord } = await import('../demo/identity');

test('the first new chat has its tab at once, so its screen does not go back to the list', async () => {
  expect(useTerminalStore.getState().tabs).toHaveLength(0);
  const machine = demoMachineRecord('2026-12-29T10:00:00Z');
  const attached = useTerminalStore.getState().attachSession(machine, { sessionId: 'new-1', title: 'Claude' });

  // Nothing is awaited here: this is what the chat screen sees when it opens in the same moment.
  const { tabs, selectedSessionKey } = useTerminalStore.getState();
  expect(tabs.map((tab) => [tab.title, tab.state])).toEqual([['Claude', 'opening']]);
  expect(selectedSessionKey).toBe(tabs[0]?.sessionKey ?? null);

  expect(await attached).toBe(selectedSessionKey);
  expect(useTerminalStore.getState().tabs.map((tab) => tab.state)).toEqual(['open']);
});
