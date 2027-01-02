import { afterAll, expect, mock, test } from 'bun:test';
import { beginOpening, noteNavigation, takeChatActionOpening } from '../../../app/currentOpening';
import { runQuickAction } from '../../../actions/runAction';
import { runGhostexCli } from '../../../components/sessions/cli';
import { execRemoteCommand, remoteEnvironment } from '../../../remote/commands';
import { commandsWaiting, endConnectionBudget, withCommandChannel } from '../../../remote/channelBudget';
import { setPushedListsAllowed } from '../../../inventory/summaryStream';
import { normalizeMobileSummary, withoutGlobalQuickActions } from '../../../contract/mobileSummary';
import { toastGone, toastStack } from '../../../components/common/toastStore';
import { useLauncherStore } from '../../../components/sessions/launcherStore';
import { useInventoryStore } from '../../../inventory/store';
import { useMachinesStore } from '../../../machines/store';
import { useSettingsStore } from '../../../settings/store';
import { attachSessionKey, initTerminalEvents, useTerminalStore } from '../../../terminal/sessions';
import { terminalHeld } from '../../../terminal/terminalHold';
import { Platform } from 'react-native';
import { chatActionRow, resolveChatAction, runChatAction } from './chatProjectActions';

const originalNative = { ...(await import('../../../../modules/ghostex-native/src')) };
const secureStore = { ...(await import('expo-secure-store')) };
const expoConstants = { ...(await import('expo-constants')) };
const cache = { ...(await import('../../../inventory/cacheStorage')) };
const sent = [];
const opened = [];
const ok = (payload) => ({ exitCode: 0, stdout: JSON.stringify(payload), stderr: '' });
const refused = { exitCode: 1, stdout: '{"ok":false}', stderr: '' };
let start;
let refresh;
let opening;
let nativeState;
const transport = {
  isConnected: async () => true,
  addListener: (name, listener) => {
    if (name === 'onTerminalState') nativeState = listener;
    return { remove() {} };
  },
  scrollToBottom: async () => {},
  refreshTerminalViewport: async () => {},
  exec: async (id, command) => {
    if (command.includes('__GHOSTEX_POSIX__')) return { exitCode: 0, stdout: '__GHOSTEX_POSIX__Darwin', stderr: '' };
    if (command.includes('ghostex sessions')) return refresh();
    sent.push([id, command]);
    return start();
  },
  openTerminal: async (key) => {
    opened.push(key);
    if ((await opening?.(key)) === 'defer') return;
    nativeState({ sessionKey: key, state: 'open' });
  },
  closeTerminal: async () => {},
};
mock.module('../../../../modules/ghostex-native/src', () => ({ ...originalNative, GhostexNative: transport }));
mock.module('expo-secure-store', () => ({ getItemAsync: async () => null }));
mock.module('expo-constants', () => ({ ...expoConstants, default: { expoConfig: { version: '1.0' } } }));
mock.module('../../../inventory/cacheStorage', () => ({ ...cache, schedulePersistCachedInventory: () => {} }));
afterAll(() => {
  mock.module('../../../../modules/ghostex-native/src', () => originalNative);
  mock.module('expo-secure-store', () => secureStore);
  mock.module('expo-constants', () => expoConstants);
  mock.module('../../../inventory/cacheStorage', () => cache);
});

const target = { machineId: 'm', projectId: 'p', sessionId: 's' };
const browser = { name: 'Preview', actionType: 'browser', commandId: 'a', url: 'http://localhost:3000/doc' };
const terminal = { name: 'Run', actionType: 'terminal', commandId: 'a' };
const project = { projectId: 'p', name: 'Same' };
const session = { sessionId: 's', projectId: 'p', kind: 'agent', provider: 'zmx', isLive: true, globalRef: 's' };
const summary = (extra = {}) =>
  normalizeMobileSummary({
    projects: [project, { projectId: 'other', name: 'Same' }],
    sessions: [session],
    quickActionsByProject: { p: [terminal], other: [{ ...terminal, name: 'Wrong' }] },
    capabilities: { globalQuickActions: true },
    globalQuickActions: [browser],
    ...extra,
  });

async function selectedChat(data, check) {
  const stores = [useMachinesStore, useInventoryStore, useSettingsStore, useLauncherStore, useTerminalStore];
  const restore = stores.map((store) => {
    const state = store.getState();
    return () => store.setState(state, true);
  });
  const notices = new Set(toastStack().map((entry) => entry.notice.id));
  const shown = [];
  const machine = { id: 'm', name: 'Test', host: 'example.invalid', port: 22, username: 'test' };
  const selectedSessionKey = attachSessionKey('m', 's');
  sent.length = 0;
  opened.length = 0;
  initTerminalEvents();
  opening = undefined;
  start = () => refused;
  refresh = () =>
    ok({ sessions: [session, { ...session, sessionId: 'output', kind: 'terminal' }], projects: [project] });
  setPushedListsAllowed(false);
  const constants = Object.getOwnPropertyDescriptor(Platform, 'constants');
  try {
    Platform.constants = { Release: '16', osVersion: '27.0' };
    useMachinesStore.setState({ machines: [machine] });
    useTerminalStore.setState({
      selectedSessionKey,
      tabs: [{ sessionKey: selectedSessionKey, machineId: 'm', kind: 'attach', ghostexSessionId: 's' }],
    });
    useInventoryStore.setState({ inventoriesByMachineId: { m: { summary: data, serverSummary: data } } });
    useSettingsStore.setState(({ settings }) => ({
      settings: {
        ...settings,
        analyticsEnabled: false,
        chatMenuTiles: ['projectActions', 'files', 'attach', 'note', 'view', 'copy', 'skills', 'rename'],
      },
    }));
    const commands = chatActionRow(target, data).children.flatMap((row) => (row.command ? [row.command] : []));
    const run = (command, open = async (url) => shown.push(url)) =>
      runChatAction(target, command, (preview) => shown.push(preview), open);
    await check({ run, commands, shown, selectedSessionKey, machine });
  } finally {
    if (constants) Object.defineProperty(Platform, 'constants', constants);
    else Reflect.deleteProperty(Platform, 'constants');
    setPushedListsAllowed(true);
    if (useTerminalStore.getState().tabs.some((tab) => tab.sessionKey === 'm:output'))
      await useTerminalStore.getState().closeTab('m:output');
    for (const reset of restore) reset();
    for (const { notice } of toastStack()) if (!notices.has(notice.id)) toastGone(notice.id);
  }
}

test('a chat opens local browser actions in Preview and external ones in the browser, reporting a refusal', async () => {
  const url = 'https://example.org/page';
  const data = summary({ globalQuickActions: [browser, { ...browser, commandId: 'b', url }] });
  await selectedChat(data, async ({ run, commands, shown }) => {
    await run(commands[1]);
    await run(commands[2]);
    expect(shown).toEqual([{ host: 'localhost', path: '/doc', remotePort: 3000, scheme: 'http' }, url]);
    await run(commands[2], async () => {
      throw new Error('No browser');
    });
    expect(toastStack().at(-1).notice).toMatchObject({ error: true, message: 'No browser' });
    useInventoryStore.getState().dropGlobalQuickActions('m');
    await run(commands[1]);
    expect(shown).toHaveLength(2);
    expect(sent).toEqual([]);
  });
});

test('a terminal action refused on the computer is sent just once, with its own scope', async () => {
  await selectedChat(summary({ globalQuickActions: [terminal] }), async ({ run, commands }) => {
    for (const command of commands) {
      await run(command);
      expect(toastStack().at(-1).notice).toMatchObject({ error: true, title: "Couldn't start Run" });
    }
    expect(sent.map(([id]) => id)).toEqual(['m', 'm']);
    for (const [, line] of sent) expect(line).toMatch(/ghostex run-action .*a.* --project-id .*p/);
    expect(sent.map(([, line]) => line.includes('--scope global'))).toEqual([false, true]);
  });
});

test('the chat cannot start a global action withdrawn while the connection was being checked', async () => {
  await selectedChat(summary({ globalQuickActions: [terminal] }), async ({ run, commands }) => {
    const result = run(commands[1]);
    useInventoryStore.getState().dropGlobalQuickActions('m');
    await result;
    expect(sent).toEqual([]);
    expect(toastStack().at(-1).notice.error).toBe(true);
  });
});

const created = () => ok({ ok: true, session: { sessionId: 'output' } });

test('a project action which loses its target in the channel queue is not sent', async () => {
  await selectedChat(summary(), async ({ run, commands }) => {
    const platform = Platform.OS;
    await remoteEnvironment('m');
    const wait = Promise.withResolvers();
    Platform.OS = 'ios';
    endConnectionBudget('m');
    const held = withCommandChannel('m', 5000, () => wait.promise);
    const attempt = run(commands[0]);
    try {
      await new Promise((resolve) => setTimeout(resolve, 0)); // Lets the action reach the channel queue.
      expect(commandsWaiting('m')).toBeGreaterThan(0);
      useInventoryStore.setState({ inventoriesByMachineId: { m: { summary: summary({ sessions: [] }) } } });
    } finally {
      wait.resolve();
      try {
        await Promise.all([held, attempt]);
      } finally {
        Platform.OS = platform;
      }
    }
    expect(sent).toEqual([]);
    expect(toastStack().at(-1).notice.error).toBe(true);
  });
});

test('a late native open cannot select a closed or superseded action tab', async () => {
  for (const change of ['closed', 'superseded', 'returned', 'moved']) {
    await selectedChat(summary(), async ({ run, commands, selectedSessionKey }) => {
      start = created;
      opening = async (key) => {
        if (change === 'closed') await useTerminalStore.getState().closeTab(key);
        if (change === 'superseded') beginOpening('m:b');
        if (change === 'moved') {
          const output = { ...session, sessionId: 'output', projectId: 'other', kind: 'terminal' };
          const changed = summary({ sessions: [session, output] });
          useInventoryStore.setState({ inventoriesByMachineId: { m: { summary: changed } } });
        }
        if (change === 'returned') {
          noteNavigation();
          noteNavigation(selectedSessionKey);
        }
      };
      await run(commands[0]);
      expect(opened).toEqual(['m:output']);
      expect(useTerminalStore.getState().selectedSessionKey).toBe(selectedSessionKey);
      if (change === 'closed') expect(useTerminalStore.getState().tabs.map((tab) => tab.sessionKey)).toEqual(['m:s']);
    });
  }
});

test('a settled attach waits for the actual terminal before taking focus and respects intervening choices', async () => {
  const key = 'm:output';
  for (const change of ['none', 'closed', 'returned', 'moved', 'ambiguous', 'source moved', 'superseded']) {
    await selectedChat(summary({ globalQuickActions: [terminal] }), async ({ run, commands, selectedSessionKey }) => {
      start = created;
      opening = () => 'defer';
      await run(commands[1]);
      expect(useTerminalStore.getState().selectedSessionKey).toBe(selectedSessionKey);
      if (change === 'closed') await useTerminalStore.getState().closeTab(key);
      if (change === 'returned') {
        noteNavigation();
        noteNavigation(selectedSessionKey);
      }
      if (change === 'superseded') beginOpening('m:b');
      const output = { ...session, sessionId: 'output', kind: 'terminal' };
      const moved = { ...output, projectId: 'other' };
      const source = change === 'source moved' ? { ...session, projectId: 'other' } : session;
      const sessions = [source, change === 'moved' ? moved : output];
      if (change === 'ambiguous') sessions.push(moved);
      useInventoryStore.setState({ inventoriesByMachineId: { m: { summary: summary({ sessions }) } } });
      nativeState({ sessionKey: key, state: 'open' });
      expect(useTerminalStore.getState().selectedSessionKey).toBe(change === 'none' ? key : selectedSessionKey);
      expect(sent).toHaveLength(1);
      expect(opened).toEqual([key]);
    });
  }
});

test('a timed-out action holds the failed tab and Retry connects to its session without another start', async () => {
  const clock = globalThis.setTimeout;
  const platform = Platform.OS;
  const key = 'm:output';
  let expire;
  try {
    Platform.OS = 'ios';
    globalThis.setTimeout = (callback, ms, ...args) => {
      if (ms !== 30_000) return clock(callback, ms, ...args);
      expire = callback;
      return 0;
    };
    for (const change of ['none', 'returned', 'moved']) {
      await selectedChat(summary(), async ({ run, commands }) => {
        start = created;
        opening = () => expire();
        await run(commands[0]);
        const store = useTerminalStore.getState();
        expect(store.selectedSessionKey).toBe(key);
        expect(store.tabs.find((tab) => tab.sessionKey === key).state).toBe('failed');
        expect(terminalHeld(key)).toBe(true);
        opening = () => {
          if (change === 'returned') {
            noteNavigation('m:s');
            noteNavigation(key);
          }
          if (change === 'moved') {
            const output = { ...session, sessionId: 'output', projectId: 'other', kind: 'terminal' };
            const next = summary({ sessions: [session, output] });
            useInventoryStore.setState({ inventoriesByMachineId: { m: { summary: next } } });
          }
        };
        await store.reopenTab(key);
        expect(useTerminalStore.getState().tabs.find((tab) => tab.sessionKey === key).state).toBe('open');
        expect(terminalHeld(key)).toBe(false);
        expect(takeChatActionOpening(key)).toBe(change === 'none');
        expect(takeChatActionOpening(key)).toBe(false);
        expect(sent).toHaveLength(1);
        expect(opened).toEqual([key, key]);
      });
    }
  } finally {
    globalThis.setTimeout = clock;
    Platform.OS = platform;
  }
});

test('opening a new action terminal selects its output without saving a view', async () => {
  await selectedChat(summary(), async ({ run, commands }) => {
    start = created;
    await run(commands[0]);
    expect(opened).toEqual(['m:output']);
    expect(useTerminalStore.getState().selectedSessionKey).toBe('m:output');
    expect(useTerminalStore.getState().sessionViewModeBySessionKey['m:output']).toBeUndefined();
  });
});

const refreshed = { hasLoaded: true, lastError: null };
test('leaving and coming back or starting a different opening prevents a late jump to the output', async () => {
  for (const move of [() => noteNavigation('m:elsewhere'), () => noteNavigation(), () => beginOpening('m:elsewhere')]) {
    for (const phase of ['start', 'refresh']) {
      await selectedChat(summary(), async ({ run, commands, selectedSessionKey }) => {
        const answer = refresh;
        const leave = () => {
          move();
          noteNavigation(selectedSessionKey);
        };
        start = () => {
          if (phase === 'start') leave();
          return created();
        };
        refresh = () => {
          if (phase === 'refresh') leave();
          return answer();
        };
        await run(commands[0]);
        expect(useInventoryStore.getState().inventoriesByMachineId.m).toMatchObject(refreshed);
        expect(sent).toHaveLength(1);
        expect(opened).toEqual([]);
        expect(useTerminalStore.getState().selectedSessionKey).toBe(selectedSessionKey);
      });
    }
  }
});

test('a missing id or a failed refresh never starts a second command or opens another session', async () => {
  for (const failure of ['id', 'refresh']) {
    await selectedChat(summary(), async ({ run, commands }) => {
      start = failure === 'id' ? () => ok({ ok: true }) : created;
      if (failure === 'refresh') refresh = () => refused;
      await run(commands[0]);
      expect(sent).toHaveLength(1);
      expect(opened).toEqual([]);
      if (failure === 'refresh') {
        const notice = toastStack().at(-1).notice;
        expect(notice.title).toBeUndefined();
        expect(notice.message).toBe(useInventoryStore.getState().inventoriesByMachineId.m.lastError);
      } else expect(useInventoryStore.getState().inventoriesByMachineId.m).toMatchObject(refreshed);
    });
  }
});

test('ordinary remote commands, CLI reads and project list actions still work outside the chat', async () => {
  await selectedChat(summary(), async ({ machine }) => {
    start = created;
    const opening = beginOpening(null);
    opening.opens('m:output');
    noteNavigation('m:output');
    expect(opening.current()).toBe(true);
    const command = 'ghostex version';
    const result = await execRemoteCommand(machine.id, command, 1000);
    expect(result.stdout).toBe(created().stdout);
    expect((await runGhostexCli(machine, command)).json.session.sessionId).toBe('output');
    const events = [];
    await runQuickAction(
      {
        machine,
        setProgress: () => {},
        refresh: async () => events.push('refresh'),
        attach: async (id) => events.push(id),
      },
      { entry: { scope: 'project', action: terminal }, projectId: 'p', projectTitle: 'Same' },
    );
    expect(events).toEqual(['refresh', 'output']);
    expect(sent).toHaveLength(3);
    expect(opening.current()).toBe(true);
    noteNavigation('m:other');
    noteNavigation('m:output');
    expect(opening.current()).toBe(false);
  });
});

test('project actions use the session project inside a folded collection, not a matching name or a parent', () => {
  const data = summary({
    projects: [
      { ...project, worktree: { parentProjectId: 'other' } },
      { projectId: 'other', name: 'Same' },
    ],
    sidebarProjectCollections: { collections: { saved: { projectIds: ['p'] } } },
    worktreeSessionsInProject: true,
  });
  const row = chatActionRow(target, data, { scope: 'global', commandId: 'a' });
  expect(row.iconPath).toBe('titlebar/world.svg');
  expect(row.children.map((child) => child.label)).toEqual([
    'Project Actions',
    'Run',
    undefined,
    'Global Actions',
    'Preview',
  ]);
  expect(row.children[2].separator).toBe(true);
  const items = row.children.filter((child) => child.command);
  expect(items.map((item) => item.checked)).toEqual([false, true]);
  const actions = items.map((item) => resolveChatAction(target, data, item.command));
  expect(actions.map((run) => [run.projectId, run.entry.scope, run.entry.action.name])).toEqual([
    ['p', 'project', 'Run'],
    ['p', 'global', 'Preview'],
  ]);
});

test('Home, No project and unresolved or ambiguous sessions cannot borrow a global action', () => {
  for (const data of [
    null,
    summary({ sessions: [] }),
    summary({ sessions: [session, { ...session, projectId: 'other' }] }),
    summary({ projects: [] }),
    summary({ projects: [project, project] }),
    summary({ projects: [{ ...project, isHome: true }] }),
    summary({ projects: [{ ...project, isNoProject: true }] }),
    summary({
      projects: [
        { ...project, isHelpHome: true },
        { projectId: 'n', isNoProject: true },
      ],
    }),
    summary({ quickActionsByProject: {}, capabilities: {} }),
  ]) {
    expect(chatActionRow(target, data)).toBeUndefined();
  }
  const help = summary({ projects: [{ ...project, isHelpHome: true }], quickActionsByProject: {} });
  expect(chatActionRow(target, help).children.map((row) => row.label)).toEqual(['Global Actions', 'Preview']);
});

test('a second tap cannot reuse a stale action after a move, disconnect or change of address', () => {
  const data = summary();
  const command = chatActionRow(target, data).children.at(-1).command;
  expect(resolveChatAction(target, data, command).entry.action.url).toBe(browser.url);
  for (const next of [
    withoutGlobalQuickActions(data),
    summary({ sessions: [{ ...session, projectId: 'other' }] }),
    summary({ globalQuickActions: [{ ...browser, commandId: 'b' }] }),
    summary({ globalQuickActions: [{ ...browser, url: 'https://example.org/' }] }),
    summary({ globalQuickActions: [terminal] }),
    summary({ projects: [{ ...project, isHome: true }] }),
  ]) {
    expect(resolveChatAction(target, next, command)).toBeNull();
  }
  for (const change of [{ machineId: 'other' }, { projectId: 'other' }, { sessionId: 'other' }]) {
    expect(resolveChatAction({ ...target, ...change }, data, command)).toBeNull();
  }
});
