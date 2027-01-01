import { afterAll, expect, mock, test } from 'bun:test';

import { reactNative } from '../../test/setup';
import type { SyncEntry } from './settingsSync';

type Answer = { error: null | { code: string; message: string }; result?: unknown };
const asked: { machineId: string; entries: SyncEntry[]; answer: (answer: Answer) => void }[] = [];
const realLink = { ...(await import('../chat/rust/machine-link')) };
mock.module('react-native', () => ({
  ...reactNative,
  Platform: { ...reactNative.Platform, constants: {} },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
}));
mock.module('../chat/rust/machine-link', () => ({
  ...realLink,
  chatMachineLink: ({ id }: { id: string }) => ({
    current: () => 'socket',
    rpc: (_method: string, { entries }: { entries: SyncEntry[] }) =>
      new Promise<Answer>((answer) => asked.push({ machineId: id, entries: [...entries], answer })),
  }),
}));

const { useMachinesStore } = await import('../machines/store');
const { useSettingsStore } = await import('../settings/store');
const { useSyncedEntriesStore } = await import('./syncedEntries');
const { syncNow } = await import('./settingsSync');
const before = { machines: useMachinesStore.getState().machines, settings: useSettingsStore.getState().settings };
afterAll(() => {
  mock.module('react-native', () => reactNative);
  mock.module('../chat/rust/machine-link', () => realLink);
  useMachinesStore.setState({ machines: before.machines });
  useSettingsStore.setState({ settings: before.settings });
});

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const KEY = 'spaces/setting/made-up';
const entry = (counter: number): SyncEntry => ({
  key: KEY,
  value: counter,
  hlc: `1700000000000-${String(counter).padStart(6, '0')}-awake`,
  origin: 'awake',
});
const brings = (...entries: SyncEntry[]): Answer => ({ error: null, result: { entries, categories: ['spaces'] } });
const newest = (machineId: string) => asked.filter((entry) => entry.machineId === machineId).at(-1)!;

test("one computer's settings are taken while another sleeps, and handed on once", async () => {
  useSettingsStore.setState({ settings: { ...before.settings, settingsSyncThroughPhone: true } });
  useMachinesStore.setState({
    machines: ['asleep', 'awake'].map((id) => ({ id, host: id, username: 'someone', port: 22, syncsSettings: true })) as never,
  });
  const round = syncNow();
  await wait(0);
  expect(asked.map(({ machineId }) => machineId)).toEqual(['asleep', 'awake']);
  newest('awake').answer(brings(entry(1)));
  await wait(0);
  expect(useSyncedEntriesStore.getState().values[KEY]).toBe(1);

  // The other answers after all, without the value: it gets it in the round that follows.
  newest('asleep').answer(brings());
  await round;
  await wait(600);
  expect(asked).toHaveLength(4);
  expect(newest('asleep').entries.map(({ key }) => key)).toEqual([KEY]);

  // It never keeps the value, and the first computer brings it again each time: that does not go round for good.
  newest('awake').answer(brings(entry(2)));
  newest('asleep').answer(brings());
  await wait(600);
  expect(asked).toHaveLength(4);
});
