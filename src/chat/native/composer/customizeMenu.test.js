import { afterAll, expect, mock, test } from 'bun:test';
import layout from '../../../session-menu/layout.generated.json';
import { normalizeMobileSummary } from '../../../contract/mobileSummary';
import { sessionMenuInputFromSummary, sessionMenuPlaces } from '../../../screens/sessions-screen/sidebar-menus';
import { splitView } from '../../../terminal/tabSplit';

// Like the notice card tests, walk the components down to the native controls without a React renderer.
const react = await import('react');
const original = { ...react };
afterAll(() => {
  mock.module('react', () => original);
});
let sheetState;
const rendering = {
  ...react,
  useRef: (current) => ({ current }),
  useMemo: (make) => make(),
  useCallback: (fn) => fn,
  useState: (value) => sheetState?.(value) ?? [typeof value === 'function' ? value() : value, () => {}],
  useEffect: () => {},
  useLayoutEffect: (run) => run(),
  useDebugValue: () => {},
  useSyncExternalStore: (_, read) => read(),
  useContext: (context) => context._currentValue,
};
mock.module('react', () => ({ ...rendering, default: rendering }));
const { moreActionsRows, sessionMenuRows } = await import('./menus');
const { MenuRowView, MenuSheet } = await import('./MenuSheet');
// Load the tab hook and its stores together under the same React stand-in.
const { beginOpening, noteNavigation } = await import('../../../app/currentOpening');
const { useTerminalStore } = await import('../../../terminal/sessions');
const { useTerminalTabActions } = await import('../../../screens/terminal-screen/use-terminal-tab-actions');
const { chatActionRow } = await import('./chatProjectActions');

const defaults = [
  'rename',
  'filesLinks',
  'sideChat',
  'attach',
  'files',
  'changes',
  'newTerminal',
  'searchConversation',
];
const blank = defaults.map((_, i) => 'retired' + i);
const doc = {
  composerActions: {},
  composerChrome: { stashBadge: '3', notePresence: true },
  note: { open: false },
  hostActions: ['rename', 'switchAccount', 'sleep', 'fork', 'fullReload', 'delayedActions'].map((id) => ({ id })),
  sideChat: '/btw ',
  viewLevel: 'detailed',
  nativeSwitch: { showMenuItem: true, family: 'example', agentName: 'Example', nativeDefault: false },
  catchUp: { button: true },
  forkBranches: { menu: [{ label: 'Branch', command: { type: 'selectForkBranch' } }], count: 1 },
  switchableAgents: [{ agentId: 'other', name: 'Other' }],
  readAloud: { available: true, speaking: true },
  composerRow: { folded: ['terminal'], terminalIssue: 'Not ready' },
};
const menu = (input = {}) =>
  moreActionsRows({
    document: doc,
    layout,
    available: () => true,
    serves: () => true,
    draft: '/side question',
    expanded: false,
    ...input,
  });
const label = (item) => item?.tileLabel ?? item?.label;
const labels = (rows) => rows.map(label);
const more = (rows) => rows.find((row) => row.label === 'More').children;
const grids = (rows) => rows.filter((row) => row.tiles).map((row) => labels(row.tiles));
const all = (rows) => [...rows, ...more(rows)].flatMap((row) => row.tiles ?? row.grid ?? [row]);

function inspect(element) {
  const controls = [];
  const words = [];
  function visit(node) {
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node === 'string' || typeof node === 'number') return void words.push(String(node));
    if (!react.isValidElement(node)) return;
    if (typeof node.type === 'function') return visit(node.type(node.props));
    if (node.type === 'Pressable') controls.push(node.props);
    visit(node.props.children);
  }
  visit(element);
  return { controls, words: words.join(' ') };
}

const drawn = (row, onRun, onOpen, confirm) =>
  inspect(react.createElement(MenuRowView, { row, onRun, onOpen, confirm }));

function TerminalTabs({ visible, manual }) {
  const { tabs, selectedSessionKey, tabSplit } = useTerminalStore.getState();
  const view = splitView(
    tabs.map((tab) => tab.sessionKey),
    selectedSessionKey,
    tabSplit,
  );
  const actions = useTerminalTabActions({ sideBySide: visible ? view : null, splitWide: visible, twoPanes: null });
  if (manual) manual.current = actions.showSplitTabTerminal;
  return null;
}

test('only a current action opening joins visible tabs on success, never a kept split or a late retry', async () => {
  const originalState = useTerminalStore.getState();
  const key = 'm:output';
  const split = { right: ['m:b'], leftShown: key, rightShown: 'm:b' };
  const draw = (visible = true, manual) => inspect(react.createElement(TerminalTabs, { visible, manual }));
  const show = (state) =>
    useTerminalStore.setState({
      tabs: [
        { sessionKey: key, state },
        { sessionKey: 'm:b', state: 'open' },
      ],
      selectedSessionKey: key,
    });
  try {
    for (const event of ['opened', 'kept', 'left', 'superseded', 'closed', 'list', 'manual']) {
      show('opening');
      useTerminalStore.setState({ tabSplit: split, sessionViewModeBySessionKey: {} });
      beginOpening(null).opens(key, event === 'list' ? undefined : () => true);
      draw();
      show('failed');
      draw();
      expect(useTerminalStore.getState().tabSplit).toEqual(split);
      if (event === 'closed') await useTerminalStore.getState().closeTab(key);
      if (event === 'left' || event === 'closed') {
        noteNavigation('m:b');
        noteNavigation(key);
      }
      if (event === 'superseded') beginOpening('m:b');
      if (event === 'manual') {
        const manual = {};
        draw(true, manual);
        manual.current(key);
        expect(useTerminalStore.getState().sessionViewModeBySessionKey[key]).toBe('terminal');
        expect(useTerminalStore.getState().tabSplit).toBeNull();
        continue;
      }
      if (event !== 'closed') show('open');
      draw(event !== 'kept');
      draw();
      const current = useTerminalStore.getState();
      if (event === 'closed') expect(current.selectedSessionKey).toBe('m:b');
      else expect(current.tabSplit).toEqual(event === 'opened' ? null : split);
      expect(current.sessionViewModeBySessionKey).toEqual({});
    }
  } finally {
    useTerminalStore.setState(originalState, true);
    noteNavigation();
  }
});

test('only occupied places take focus and presses, with their original numbers on both rows and lone entries', () => {
  const chatMenuTiles = ['retired', 'attach', 'retired2', 'sideChat', 'retired3', 'retired4', 'view', 'retired5'];
  const rows = menu({ chatMenuTiles });
  const calls = [];
  const run = (action) => calls.push(action);
  const top = drawn(rows[0], run);
  expect(top.controls.map((button) => button.accessibilityLabel)).toEqual([
    'Tile 2: Attach a file or folder',
    'Tile 4: Side Chat',
  ]);
  expect(top.controls[1].accessibilityState.checked).toBe(true);
  top.controls[0].onPress();
  top.controls[1].onPress();
  expect(calls).toEqual([
    { type: 'composerHost', action: 'attachPath' },
    { type: 'toggleSideChat', text: '/side question' },
  ]);
  const lone = drawn(
    rows.find((row) => row.label === 'View'),
    run,
    (page) => calls.push(page.title),
  );
  expect(lone.controls[0].accessibilityLabel).toBe('Tile 7: View');
  lone.controls[0].onPress();
  expect(calls.at(-1)).toBe('View');
});

test('a tile keeps its status and explanation, and the info button does not switch the chat', () => {
  const chatMenuTiles = ['terminalView', 'switchToNative', 'expand', 'view', ...defaults.slice(4)];
  const calls = [];
  const { controls, words } = drawn(menu({ chatMenuTiles })[0], (command) => calls.push(command));
  expect(words).toContain('Not ready');
  expect(words).toContain('Detailed');
  expect(words).toContain('1 · Terminal View');
  expect(words).toContain('4 · View');
  const info = controls.find((button) => button.accessibilityLabel.includes('Native:'));
  info.onPress();
  expect(calls).toEqual([]);
});

test('a standard shortcut names its configured place even when its neighbour is gone', () => {
  const rows = menu({ document: { ...doc, sideChat: null } });
  expect(drawn(rows[0]).controls.map((button) => button.accessibilityLabel)).toEqual([
    'Tile 1: Rename',
    'Tile 2: Files & Links',
    'Tile 4: Attach a file or folder',
  ]);
  expect(drawn(rows[1]).controls.at(-1).accessibilityLabel).toBe('Tile 8: Find');
});

test('a saved parent shortcut leaves a gap even when an older core still lists it', async () => {
  const { chatTileGroups } = await import('./chatMenuTiles');
  const old = structuredClone(layout);
  const id = 'bringBackToParent';
  old.entries[id] = { label: 'Bring Back to Parent', icon: 'arrow-back-up' };
  const more = old.spots.phoneChat.find((node) => node.more);
  more.groups.find((node) => node.group === 'Chat').rows.push({ row: id });
  more.more.push({ row: id });
  const chatMenuTiles = [id, 'branches', 'makeCoordinator', ...defaults.slice(3)];
  for (const source of [layout, old]) {
    expect(chatTileGroups(source, []).flatMap((group) => group.ids)).not.toContain(id);
    const side = sessionRows({ sideChatParentSessionId: 'parent' });
    const rows = menu({ layout: source, chatMenuTiles, sessionRows: side });
    expect(grids(rows)[0]).toEqual([undefined, 'Branches', undefined, 'Attach']);
    expect(labels(all(rows))).not.toContain('Make Coordinator');
    expect(labels(all(rows))).not.toContain('Bring Back to Parent');
  }
});

function sessionRows(fields = {}, builtInFeaturesOff = []) {
  const summary = normalizeMobileSummary({
    builtInFeaturesOff,
    projects: [{ projectId: 'P1', name: 'Example', workMode: true }],
    sessions: [
      {
        sessionId: 'S1',
        projectId: 'P1',
        provider: 'zmx',
        kind: 'agent',
        agent: 'claude',
        agentIcon: 'claude',
        agentName: 'Claude',
        title: 'Chat',
        globalRef: 'S1',
        isLive: true,
        ...fields,
      },
    ],
  });
  const places = sessionMenuPlaces(sessionMenuInputFromSummary(summary, summary.sessions[0]), layout);
  return (id) => sessionMenuRows(places(id), { machineId: 'm', sessionId: 'S1' });
}

test('the original two rows stay compact and Customize Menu is a separate row before Kill', () => {
  const rows = menu({ document: { ...doc, sideChat: null } });
  expect(grids(rows)).toEqual([
    ['Rename', 'Files & Links', 'Attach'],
    ['Files', 'Changes', 'New Terminal', 'Find'],
  ]);
  expect(
    more(rows)
      .slice(-4)
      .map((item) => (item.separator ? '-' : item.label)),
  ).toEqual(['-', 'Customize Menu', '-', 'Kill Session']);
  expect(more(rows).at(-1).confirm).toBe(true);
  const pane = menu({ serves: () => false, document: { ...doc, composerActions: { files: false }, sideChat: null } });
  expect(grids(pane)).toEqual([['Attach']]);
  expect(pane[pane.findIndex((row) => row.separator) - 1].label).toBe('Find');
  expect(more(pane).at(-1).label).toBe('Customize Menu');
  for (const context of [rows, pane]) {
    const sent = [];
    const link = drawn(
      more(context).find((row) => row.label === 'Customize Menu'),
      (action) => sent.push(action),
    );
    link.controls[0].onPress();
    expect(sent).toEqual([{ type: 'host', action: 'customizeMenu' }]);
  }
});

test('each combination of gaps keeps columns or puts single choices before the line in reading order', () => {
  const ids = [...defaults.slice(0, 7), 'stopReading'];
  const names = ['Rename', 'Files & Links', 'Side Chat', 'Attach', 'Files', 'Changes', 'New Terminal', 'Stop Reading'];
  const host = { rename: 0, docs: 4, changes: 5, newTerminal: 6 };
  const chatMenuTiles = ids;
  const offers = (mask) => {
    const has = (bit) => (mask & (1 << bit)) !== 0;
    const input = {
      document: {
        ...doc,
        sideChat: has(2) ? '/btw ' : null,
        composerActions: { files: has(1) },
        readAloud: { available: true, speaking: has(7) },
      },
      serves: (action) => !Object.hasOwn(host, action) || has(host[action]),
      available: (id) => id !== 'attach' || has(3),
    };
    return { has, input };
  };
  for (let mask = 0; mask < 256; mask++) {
    const { has, input } = offers(mask);
    const rows = menu({ ...input, chatMenuTiles });
    const expected = names.map((name, bit) => (has(bit) ? name : undefined));
    const pairs = [expected.slice(0, 4), expected.slice(4)];
    // Find is unconditional in the original layout. The eighth bit only toggles Stop Reading below it.
    const standard = menu(input);
    const upper = pairs[0].filter(Boolean);
    const lower = [...pairs[1].slice(0, 3).filter(Boolean), 'Find'];
    expect(grids(standard)).toEqual([upper, lower.length > 1 ? lower : []].filter((group) => group.length));
    expect(labels(standard).includes('Find')).toBe(lower.length === 1);
    expect(labels(standard).includes('Stop Reading')).toBe(has(7));
    const numbered = rows.flatMap((row) =>
      row.tiles || row.slot ? drawn(row).controls.map((button) => button.accessibilityLabel) : [],
    );
    const spoken = expected.flatMap((name, index) =>
      name ? [`Tile ${index + 1}: ${name === 'Attach' ? 'Attach a file or folder' : name}`] : [],
    );
    expect(numbered.sort()).toEqual(spoken.sort());
    expect(grids(rows)).toEqual(pairs.filter((part) => part.filter(Boolean).length > 1));
    const singles = pairs.flatMap((part) => (part.filter(Boolean).length === 1 ? part.filter(Boolean) : []));
    const line = rows.findIndex((row) => row.separator);
    expect(labels(rows.slice(line - singles.length, line))).toEqual(singles);
    expect(labels(all(rows)).filter((name) => name === 'Find')).toEqual(['Find']);
    for (let bit = 0; bit < ids.length; bit++) {
      const changed = menu({ ...offers(mask ^ (1 << bit)).input, chatMenuTiles });
      const slots = all(changed).flatMap((row) => row.slot ?? []);
      expect(slots.sort()).toEqual(ids.flatMap((_, i) => (has(i) !== (i === bit) ? [i + 1] : [])));
    }
    expect(
      labels(all(rows))
        .filter((name) => names.includes(name))
        .sort(),
    ).toEqual(expected.filter(Boolean).sort());
  }
});

test('a toolbar choice moves independently of its report, siblings and option rows', () => {
  const rows = menu({
    chatMenuTiles: ['terminalView', 'switchToNative', 'expand', 'view', 'voiceCall', 'branches', 'skills', 'note'],
    document: { ...doc, contextMeter: { percentage: '50%' }, optionLabels: { showOptions: true, options: 'Fast' } },
    allFolded: true,
  });
  const [first, second] = rows;
  expect(labels(first.tiles)).toEqual(['Terminal View', 'Switch to Native', 'Expand', 'View']);
  expect(first.tiles[0].description).toBe('Not ready');
  expect(first.tiles[1].info).toBeTruthy();
  expect(first.tiles[3].detail).toBe('Detailed');
  expect(second.tiles[1].detail).toBe('1');
  expect(second.tiles[3].badge).toBe('1');
  expect(labels(rows).filter(Boolean)).toEqual(['Copy Report', 'Stop Reading', 'More']);
  const [write, chat] = more(rows);
  expect(labels(write.grid)).toEqual(['Attach', 'Stash Prompt', 'Catch Me Up', 'Delayed Send']);
  expect(labels(chat.grid)).toEqual([
    'Rename',
    'Files & Links',
    'Side Chat',
    'Files',
    'Changes',
    'New Terminal',
    'Find',
    'Fork',
    'Switch Account',
    'Export',
    'Full Reload',
    'Sleep',
    'Context window',
    'Options',
    'Beads',
  ]);
});

test('a former core retains its long Attach and flat More only until a custom choice', () => {
  const phoneChat = [
    { tiles: ['rename', 'filesLinks', 'sideChat'] },
    { row: 'chatToolbar' },
    { row: 'searchConversation' },
    { separator: true },
    { more: [{ row: 'skills' }, { separator: true }, { row: 'killSession' }] },
  ];
  const old = { ...layout, spots: { ...layout.spots, phoneChat } };
  const before = menu({ layout: old });
  expect(grids(before)).toEqual([['Rename', 'Files & Links', 'Side Chat']]);
  expect(before[1].label).toBe('Attach a file or folder');
  expect(labels(more(before)).filter(Boolean)).toEqual(['Skills', 'Customize Menu', 'Kill Session']);
  const after = menu({ layout: old, chatMenuTiles: defaults });
  expect(grids(after)).toEqual([
    ['Rename', 'Files & Links', 'Side Chat', 'Attach'],
    ['Files', 'Changes', 'New Terminal', 'Find'],
  ]);
  expect(all(after).filter((row) => row.command?.action === 'attachPath')).toHaveLength(1);
});

test('a missing coordinator submenu never takes Keep or Unlink with it', () => {
  for (const [fields, name] of [
    [{ isSubworker: true }, 'Keep as a Normal Session'],
    [{ leadSessionId: 'Lead' }, 'Unlink from Lead'],
  ]) {
    const rows = menu({ sessionRows: sessionRows(fields), chatMenuTiles: ['coordinator', ...defaults.slice(1)] });
    expect(labels(rows)).toContain(name);
    expect(grids(rows)[0][0]).toBeUndefined();
    expect(rows.at(-1).confirm).toBe(true);
  }
});

test('only an assigned project shortcut opens the list, even as the last choice in its row', () => {
  const projectActions = {
    label: 'Actions…',
    children: [{ label: 'Run', command: { type: 'startProjectAction' } }],
  };
  expect(labels(all(menu({ projectActions })))).not.toContain('Actions…');
  const chatMenuTiles = ['projectActions', ...blank.slice(1)];
  const rows = menu({ projectActions, chatMenuTiles });
  expect(rows[rows.findIndex((row) => row.separator) - 1].children).toEqual(projectActions.children);
  expect(labels(all(rows)).filter((name) => name === 'Actions…')).toHaveLength(1);
  expect(labels(all(menu({ chatMenuTiles })))).not.toContain('Actions…');
});

test('moving the last chat row keeps single choices above the first separator', () => {
  const rows = menu({
    chatMenuTiles: ['view', ...blank.slice(1)],
    document: { ...doc, composerRow: {}, nativeSwitch: null, readAloud: null },
    expanded: undefined,
    sessionRows: sessionRows(),
  });
  expect(rows[0].label).toBe('View');
  expect(rows[1].separator).toBe(true);
  expect(rows[2].label).toBe('Copy');

  // With the header still present, all available original tiles can have moved to the new rows.
  const pane = menu({
    chatMenuTiles: ['rename', 'filesLinks', 'expand', 'attach', 'view', 'files', 'newTerminal', 'searchConversation'],
    document: { ...doc, composerRow: {}, nativeSwitch: null, readAloud: null, sideChat: null },
    serves: (action) => !['docs', 'changes', 'newTerminal', 'killSession', 'beads'].includes(action),
    sessionRows: sessionRows(),
  });
  expect(pane[2].separator).toBe(true);
  expect(pane[3].label).toBe('Copy');
});

test('each function keeps its command or submenu at each of the eight positions and as a lone row', () => {
  const functions = {
    rename: 'Rename',
    filesLinks: 'Files & Links',
    sideChat: 'Side Chat',
    attach: 'Attach',
    files: 'Files',
    changes: 'Changes',
    newTerminal: 'New Terminal',
    searchConversation: 'Find',
    expand: 'Expand',
    terminalView: 'Terminal View',
    switchToNative: 'Switch to Native',
    view: 'View',
    stopReading: 'Stop Reading',
    coordinator: 'Coordinator',
    markThreadDone: 'Mark Thread Done',
    copy: 'Copy',
    tagAs: 'Tag As',
    stashPrompt: 'Stash Prompt',
    skills: 'Skills',
    voiceCall: 'Voice Call',
    catchUp: 'Catch Me Up',
    delayedSend: 'Delayed Send',
    note: 'Note',
    fork: 'Fork',
    branches: 'Branches',
    switchAccount: 'Switch Account',
    linkTo: 'Link to',
    export: 'Export',
    fullReload: 'Full Reload',
    sleep: 'Sleep',
    closeAfterDone: 'Close After Done',
    makeCoordinator: 'Make Coordinator',
    postponeBy: 'Postpone By',
    beads: 'Beads',
    projectActions: 'Actions…',
  };
  const projectActions = chatActionRow(
    { machineId: 'm', projectId: 'P1', sessionId: 'S1' },
    normalizeMobileSummary({
      projects: [{ projectId: 'P1', name: 'Example' }],
      sessions: [{ sessionId: 'S1', projectId: 'P1', provider: 'zmx', kind: 'agent', globalRef: 'S1' }],
      quickActionsByProject: { P1: [{ name: 'Run', commandId: 'build', actionType: 'terminal' }] },
    }),
  );
  for (const [id, name] of Object.entries(functions)) {
    const fields = {
      coordinator: { coordinatorRole: 'coordinator' },
      markThreadDone: { coordinatorSessionId: 'parent', coordinatorThreadState: 'working' },
      postponeBy: { delayedSendDeadlineAt: '2027-01-03T10:00:00Z' },
    };
    const source = { sessionRows: sessionRows(fields[id]), projectActions };
    const original = id === 'projectActions' ? projectActions : all(menu(source)).find((item) => label(item) === name);
    if (!original?.command && !original?.children) throw new Error('No action at origin: ' + name);
    if (id === 'makeCoordinator') expect(original.confirm).not.toBe(true);
    if (id === 'markThreadDone') expect(original.disabled).toBe(true);
    for (let position = 0; position < 8; position++) {
      const tiles = defaults.slice();
      const previous = tiles.indexOf(id);
      if (previous !== -1) tiles[previous] = tiles[position];
      tiles[position] = id;
      const alone = blank.slice();
      alone[position] = id;
      for (const chatMenuTiles of [tiles, alone]) {
        const rows = menu({ ...source, chatMenuTiles });
        const row =
          chatMenuTiles === alone ? rows.find((item) => label(item) === name) : rows[position >> 2].tiles[position % 4];
        expect(label(row)).toBe(name);
        expect(row.slot).toBe(position + 1);
        expect(row.command).toEqual(original.command);
        expect(row.children).toEqual(original.children);
        expect(row.confirm).toBe(original.confirm);
        expect(row.disabled).toBe(original.disabled);
        expect(labels(all(rows)).filter((title) => title === name)).toHaveLength(1);
        const calls = [];
        const confirm = { isArmed: () => false, press: (_, perform) => calls.push(perform) };
        const rendered = drawn(
          chatMenuTiles === alone ? row : rows[position >> 2],
          (action) => calls.push(action),
          (page) => calls.push(page.rows),
          confirm,
        );
        const control = rendered.controls.find((item) => item.accessibilityLabel.startsWith(`Tile ${position + 1}:`));
        expect(control.accessibilityRole).toBe('menuitem');
        expect(control.disabled).toBe(id === 'markThreadDone');
        if (control.disabled) continue;
        control.onPress();
        expect(calls).toEqual([original.children ?? original.command]);
      }
    }
  }
});

test('Back cancels a child choice and the next press targets the current session and offer', () => {
  const chatMenuTiles = 'view coordinator markThreadDone skills branches switchAccount sleep postponeBy'.split(' ');
  const branch = { type: 'selectForkBranch', sessionId: 'fork', projectId: 'P2' };
  const send = { label: 'Send to Original Chat', command: { type: 'bringBackFork' } };
  const forkBranches = { menu: [{ label: 'Child', command: { ...branch } }, send] };
  const document = { ...doc, ghostexSkills: [{ name: 'review' }], forkBranches };
  const host = (action, params = {}) => ({ type: 'host', action, ...params });
  const target = (menuCommand) => host('sessionMenu', { machineId: 'm', sessionId: 'S1', menuCommand });
  const coordinator = (action) => target({ type: 'coordinatorSessionAction', action, sessionId: 'S1' });
  const deadline = { delayedSendDeadlineAt: '2027-01-03T10:00:00Z' };
  const calls = [];
  const state = [];
  const onCommand = (cmd) => void calls.push(cmd);
  let source = sessionRows({ ...deadline, coordinatorRole: 'coordinator' });
  const page = (sleeping = false) => {
    const rows = menu({ chatMenuTiles, document, sessionRows: source, sleeping });
    let index = 0;
    sheetState = (initial) => {
      const key = index++;
      return [state[key] ?? initial, (value) => void (state[key] = value)];
    };
    try {
      const mounted = MenuSheet({ rows, liveChat: true, onCommand, onClose: () => void calls.push('close') });
      return mounted.type(mounted.props).props;
    } finally {
      sheetState = undefined;
    }
  };
  const button = (name, asleep) => inspect(page(asleep).children).controls.find((c) => c.accessibilityLabel === name);
  const choose = (parent, child, expected) => {
    button(parent).onPress();
    expect(button(child).disabled).toBe(false);
    page().onBack();
    expect(calls).toEqual([]);
    button(parent).onPress();
    button(child).onPress();
    expect(calls.splice(0)).toEqual([expected, 'close']);
    state.length = 0;
  };
  choose('Tile 1: View', 'Normal', { type: 'setDetailLevel', level: 'normal' });
  choose('Tile 2: Coordinator', 'Control Panel…', coordinator('controlPanel'));
  choose('Tile 2: Coordinator', 'Make Main Coordinator', coordinator('makeMain'));
  choose('Tile 4: Skills', 'review', { type: 'insertSkill', name: 'review' });
  choose('Tile 5: Branches', 'Child', branch);
  choose('Tile 5: Branches', 'Send to Original Chat', { type: 'bringBackFork' });
  choose('Tile 6: Switch Account', 'Other', host('switchAccount', { agentId: 'other' }));
  const postpone = 'Tile 8: Postpone By';
  choose(postpone, 'Edit Delayed Send', target({ type: 'sessionAction', sessionId: 'S1', action: 'delayedSend' }));
  source = sessionRows(deadline, ['delayedSend']);
  button(postpone).onPress();
  expect(button('Edit Delayed Send')).toBeUndefined();
  page().onBack();
  const message = { type: 'cancelDelayedSend', sessionId: 'S1' };
  choose(postpone, 'Disable Delayed Send', target({ type: 'command', message }));
  for (const phase of ['working', 'waiting', 'finished', 'done', 'finished']) {
    source = sessionRows({ coordinatorSessionId: 'parent', coordinatorThreadState: phase });
    const control = button(phase === 'done' ? 'Tile 3: Reopen Thread' : 'Tile 3: Mark Thread Done');
    const blocked = phase === 'working' || phase === 'waiting';
    expect(control.disabled).toBe(blocked);
    if (!blocked) control.onPress();
    expect(calls.splice(0)).toEqual(blocked ? [] : [coordinator(phase === 'done' ? 'reopen' : 'markDone'), 'close']);
  }
  for (const sleeping of [false, true, false]) button(sleeping ? 'Tile 7: Wake' : 'Tile 7: Sleep', sleeping).onPress();
  expect(calls).toEqual([host('sleep'), 'close', host('sleep'), 'close', host('sleep'), 'close']);
});

test('a swap and its inverse keep a custom gap until reset; replacement does not turn a missing id into a command', async () => {
  const { assignChatTile, defaultChatTiles } = await import('./chatMenuTiles');
  const start = defaultChatTiles(layout);
  expect(start).toEqual(defaults);
  const swapped = assignChatTile(start, 0, 'attach');
  expect(swapped).toEqual(['attach', 'filesLinks', 'sideChat', 'rename', ...defaults.slice(4)]);
  const back = assignChatTile(swapped, 0, 'rename');
  expect(back).toEqual(defaults);
  const document = { ...doc, sideChat: null };
  expect(grids(menu({ document, chatMenuTiles: back }))[0]).toEqual(['Rename', 'Files & Links', undefined, 'Attach']);
  expect(grids(menu({ document }))[0]).toEqual(['Rename', 'Files & Links', 'Attach']);
  expect(assignChatTile(start, 0, 'rename')).toBe(start);
  const missing = ['retired', ...start.slice(1)];
  expect(assignChatTile(missing, 0, 'searchConversation')).toEqual([
    'searchConversation',
    ...start.slice(1, 7),
    'retired',
  ]);
  expect(assignChatTile(missing, 0, 'skills')).toEqual(['skills', ...start.slice(1)]);
  expect(start).toEqual(defaults);
});

test('the editor offers only enabled extensions from computers with a summary and always offers Catch Me Up', async () => {
  const { chatTileGroups } = await import('./chatMenuTiles');
  const summary = normalizeMobileSummary({
    sessions: [],
    projects: [],
    builtInFeaturesOff: ['voiceAgent', 'sessionNotes', 'closeAfterDone', 'delayedSend'],
  });
  const choices = (...computers) => chatTileGroups(layout, computers).flatMap((group) => group.ids);
  for (const offered of [choices(), choices(null), choices(summary, null)]) {
    expect(offered).toContain('catchUp');
    for (const id of ['beads', 'voiceCall', 'note', 'closeAfterDone', 'delayedSend']) expect(offered).not.toContain(id);
  }
  const old = normalizeMobileSummary({ sessions: [], projects: [] });
  const on = { ...old, builtInFeatures: ['kanban'] };
  expect(choices(summary, old)).not.toContain('beads');
  const allChoices = choices(on, on, summary);
  expect(allChoices).toEqual([
    ...defaults,
    'expand',
    'terminalView',
    'switchToNative',
    'view',
    'stopReading',
    'coordinator',
    'markThreadDone',
    'copy',
    'tagAs',
    'stashPrompt',
    'skills',
    'voiceCall',
    'catchUp',
    'delayedSend',
    'note',
    'fork',
    'branches',
    'switchAccount',
    'linkTo',
    'export',
    'fullReload',
    'sleep',
    'closeAfterDone',
    'makeCoordinator',
    'postponeBy',
    'beads',
    'projectActions',
  ]);
  for (const [feature, id] of [
    ['voiceAgent', 'voiceCall'],
    ['sessionNotes', 'note'],
    ['closeAfterDone', 'closeAfterDone'],
    ['delayedSend', 'delayedSend'],
  ]) {
    expect(choices(summary, { ...on, builtInFeaturesOff: [feature] })).toEqual(allChoices.filter((key) => key !== id));
  }
});
