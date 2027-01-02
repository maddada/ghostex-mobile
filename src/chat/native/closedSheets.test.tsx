/**
 * Regression tests for W23: closed sheets, modals, and overlays do no hidden hook/WASM/JSX/Modal work
 * during chat opens and repeated document updates, while preserving immediate first open, exit slide
 * animations, rapid reopen, iOS dismiss handoffs, and intentional preloading (`PageSheet` `waiting`).
 *
 * Covers all four S7 measured closed sheets (`reply`, `models`, `projects`, `links`), the PR 929
 * dictation precedent (`PhoneDictationSheet`), `FilesLinksCard`, `RecentSheet`, `PageSheet`,
 * `ShareLinkSheet`, `RewindDialog`, `SaveMarkdownDialog`, and the shared primitives (`Sheet`,
 * `BottomSheet`, `DialogSheet`, `ActionSheet`, `ConfirmDialog`, `PromptDialog`, `MenuSheet`,
 * `ContextMenu`).
 *
 * Run with `bun test src/chat/native/closedSheets.test.tsx`.
 */

import type { ReactNode } from 'react';
import { reactNative } from '../../../test/setup';

type Matchers = {
  toBe(expected: unknown): void;
  toEqual(expected: unknown): void;
  toBeGreaterThan(expected: number): void;
};
declare const test: (name: string, body: () => void | Promise<void>) => void;
declare const expect: (value: unknown) => Matchers;
declare const jest: { mock(specifier: string, factory: () => unknown): void };

const realReact = await import('react');
const mockModule = jest.mock;

// Counters incremented whenever expensive work runs that MUST NOT run while a sheet is closed.
const counters = {
  wasmMaskCalls: 0,
  windowDimensionsCalls: 0,
  keyboardTopCalls: 0,
  recognizerCalls: 0,
  shareListenerCalls: 0,
};
function resetCounters() {
  counters.wasmMaskCalls = 0;
  counters.windowDimensionsCalls = 0;
  counters.keyboardTopCalls = 0;
  counters.recognizerCalls = 0;
  counters.shareListenerCalls = 0;
}

// Minimal deterministic hook runtime supporting a single component instance per render test.
let slots: unknown[] = [];
let cursor = 0;
let dirty = false;
let effects: (() => void)[] = [];
type Deps = readonly unknown[] | undefined;
const depsChanged = (before: Deps, after: Deps) =>
  before === undefined || after === undefined || after.some((value, index) => !Object.is(value, before[index]));
function slot<T>(make: () => T): T {
  if (cursor === slots.length) slots.push(make());
  return slots[cursor++] as T;
}
function useMemo<T>(make: () => T, deps?: Deps): T {
  const cell = slot(() => ({ value: undefined as T, deps: undefined as Deps }));
  if (depsChanged(cell.deps, deps)) Object.assign(cell, { value: make(), deps });
  return cell.value;
}
const pushEffect = (run: () => (() => void) | void, deps?: Deps) => {
  const cell = slot(() => ({ deps: undefined as Deps, cleanup: undefined as (() => void) | void, ran: false }));
  if (cell.ran && !depsChanged(cell.deps, deps)) return;
  effects.push(() => {
    cell.cleanup?.();
    Object.assign(cell, { deps, ran: true, cleanup: run() });
  });
};
const mockHooks = {
  ...realReact,
  useState: (init: unknown) => {
    const cell = slot(() => ({ value: typeof init === 'function' ? (init as () => unknown)() : init }));
    const set = (next: unknown) => {
      const value = typeof next === 'function' ? (next as (prev: unknown) => unknown)(cell.value) : next;
      if (Object.is(value, cell.value)) return;
      cell.value = value;
      dirty = true;
    };
    return [cell.value, set];
  },
  useMemo,
  useCallback: (fn: unknown, deps?: Deps) => useMemo(() => fn, deps),
  useRef: (value: unknown) => slot(() => ({ current: value })),
  useEffect: pushEffect,
  useLayoutEffect: pushEffect,
  useId: () => 'test-id',
  useContext: (context: { _currentValue?: unknown }) => context?._currentValue,
  useSyncExternalStore: (_sub: unknown, get: () => unknown) => get(),
  useDebugValue: () => undefined,
};
mockModule('react', () => ({ ...mockHooks, default: mockHooks }));

mockModule('react-native', () => ({
  ...reactNative,
  useWindowDimensions: () => {
    counters.windowDimensionsCalls += 1;
    return { width: 412, height: 915, scale: 3, fontScale: 1 };
  },
}));

const realWasmMask = await import('../../broadcast/wasmMask');
mockModule('../../broadcast/wasmMask', () => ({
  ...realWasmMask,
  useWasmMaskedText: (text: string) => {
    counters.wasmMaskCalls += 1;
    return text;
  },
  useWasmMaskedTexts: (_texts: readonly string[]) => {
    counters.wasmMaskCalls += 1;
    return (text: string) => text;
  },
}));

const realKeyboardFrame = await import('../../components/common/keyboard/keyboardFrame');
mockModule('../../components/common/keyboard/keyboardFrame', () => ({
  ...realKeyboardFrame,
  useKeyboardTop: () => {
    counters.keyboardTopCalls += 1;
    return null;
  },
  useKeyboardFrame: () => null,
  useKeyboardState: () => ({ frame: null, visible: false, appearances: 0, duration: 0 }),
  subscribeKeyboardFrame: () => () => undefined,
  currentKeyboardFrame: () => null,
  currentKeyboardTop: () => null,
}));

const realPhoneDictation = await import('../../voice/phoneDictation');
mockModule('../../voice/phoneDictation', () => ({
  ...realPhoneDictation,
  phoneRecognizerAvailable: () => {
    counters.recognizerCalls += 1;
    return true;
  },
  phoneRecognizesOffline: () => {
    counters.recognizerCalls += 1;
    return true;
  },
}));

const realSharingApi = await import('../../sharing/api');
mockModule('../../sharing/api', () => ({
  ...realSharingApi,
  useShareLinksSupported: () => {
    counters.shareListenerCalls += 1;
    return true;
  },
  useMachineShares: () => {
    counters.shareListenerCalls += 1;
    return [];
  },
}));

const { ReplySheet } = await import('./transcript/ReplySheet');
const { ModelMenuSheet } = await import('./composer/ModelMenuSheet');
const { ProjectPickerSheet } = await import('./composer/ProjectPickerSheet');
const { default: SessionLinksSheet } = await import('./SessionLinksSheet');
const { FilesLinksCard } = await import('./cards/FilesLinksCard');
const { PhoneDictationSheet } = await import('./composer/PhoneDictationSheet');
const { RecentSheet } = await import('./cards/RecentAnswers');
const { PageSheet } = await import('./cards/PageSheet');
const { RewindDialog } = await import('./transcript/RewindDialog');
const { SaveMarkdownDialog } = await import('./transcript/SaveMarkdownDialog');
const { MenuSheet } = await import('./composer/MenuSheet');
const { Sheet } = await import('./composer/Sheet');
const { default: BottomSheet } = await import('../../components/common/BottomSheet');
const { default: DialogSheet } = await import('../../components/common/dialog/DialogSheet');
const { default: ActionSheet } = await import('../../components/common/ActionSheet');
const { default: ConfirmDialog } = await import('../../components/common/ConfirmDialog');
const { default: PromptDialog } = await import('../../components/common/PromptDialog');
const { default: ContextMenu } = await import('../../components/sessions/ContextMenu');
const { ShareLinkSheet } = await import('../../sharing/ShareLinkSheet');
const { default: LinksSheet } = await import('../../links/LinksSheet');
const { FindProjectFilterSheet } = await import('../../find/FindFilterSheets');
const { CopyComputerThemeSheet } = await import('../../screens/settings/CopyComputerThemeSheet');
const { ComputerResourcesSheet } = await import('../../components/sessions/ComputerResourcesSheet');
const { HexSetupSheet } = await import('../../components/machines/HexSetupSheet');
const { InWorkPanelLayer } = await import('./workPanel/host');

function renderOnce<P>(Component: (props: P) => ReactNode, props: P): ReactNode {
  slots = [];
  effects = [];
  let out: ReactNode = null;
  for (let round = 0; round < 10; round++) {
    dirty = false;
    cursor = 0;
    out = Component(props);
    const due = effects;
    effects = [];
    for (const run of due) run();
    if (!dirty) break;
  }
  return out;
}

function renderUpdates<P>(Component: (props: P) => ReactNode, updates: P[]): ReactNode[] {
  slots = [];
  effects = [];
  const results: ReactNode[] = [];
  for (const props of updates) {
    let out: ReactNode = null;
    for (let round = 0; round < 10; round++) {
      dirty = false;
      cursor = 0;
      out = Component(props);
      const due = effects;
      effects = [];
      for (const run of due) run();
      if (!dirty) break;
    }
    results.push(out);
  }
  return results;
}

const dummyMachine = {
  id: 'm1',
  name: 'DevBox',
  host: '127.0.0.1',
  username: 'user',
  port: 22,
  savePassword: false,
  lastConnectedAt: null,
};

const dummyChat = {
  machine: dummyMachine,
  state: { document: { rewind: null, saveMarkdown: null } },
  composer: null,
  dispatch: () => undefined,
  queryAsync: async () => null,
  uploadFiles: async () => [],
} as any;

const heavyModelMenu = {
  tab: 'claude',
  tabs: [
    { id: 'claude', name: 'Claude', active: true },
    { id: 'codex', name: 'Codex', active: false },
  ],
  rows: Array.from({ length: 40 }, (_, i) => ({
    key: `m-${i}`,
    label: `Model ${i} · provider`,
    selected: i === 0,
    provider: 'claude',
  })),
  traits: [{ id: 'effort', label: 'Effort', choices: [{ value: 'high', selected: true }] }],
};

const heavySession = {
  sessionId: 's1',
  projectId: 'p1',
  displayTitle: 'Test chat',
  links: {
    items: Array.from({ length: 15 }, (_, i) => ({
      key: `pr-${i}`,
      kind: 'pullRequest',
      label: `#${100 + i} Fix issue ${i}`,
      url: `https://github.com/org/repo/pull/${100 + i}`,
      state: 'open',
    })),
    suggested: [],
    removed: [],
  },
} as any;

test('S7 closed sheets (reply, models, projects, links) + dictation do zero hidden work across 20 chat updates', () => {
  resetCounters();
  const noop = () => undefined;

  // 1. ReplySheet (S7: reply)
  const replyUpdates = Array.from({ length: 20 }, () => ({
    quote: null,
    question: 'Pick a plan',
    chat: dummyChat,
    onClose: noop,
    onReply: noop,
  }));
  expect(renderUpdates(ReplySheet, replyUpdates).every((node) => node === null)).toBe(true);

  // 2. RecentSheet (S7: reply / recent answers)
  const recentUpdates = Array.from({ length: 20 }, () => ({
    view: null,
    recent: [],
    chat: dummyChat,
    show: noop,
  }));
  expect(renderUpdates(RecentSheet, recentUpdates).every((node) => node === null)).toBe(true);

  // 3. ModelMenuSheet (S7: models)
  const modelUpdates = Array.from({ length: 20 }, (_, i) => ({
    menu: { ...heavyModelMenu, revision: i },
    visible: false,
    ownProvider: 'claude',
    onClose: noop,
    dispatch: noop,
  }));
  expect(renderUpdates(ModelMenuSheet, modelUpdates).every((node) => node === null)).toBe(true);

  // 4. ProjectPickerSheet (S7: projects)
  const projectUpdates = Array.from({ length: 20 }, () => ({
    visible: false,
    allComputers: true,
    choices: [],
    onClose: noop,
    onPick: noop,
  }));
  expect(renderUpdates(ProjectPickerSheet, projectUpdates).every((node) => node === null)).toBe(true);

  // 5. SessionLinksSheet (S7: links)
  const linksUpdates = Array.from({ length: 20 }, () => ({
    visible: false,
    onClose: noop,
    machine: dummyMachine as any,
    session: heavySession,
    openTarget: 'embedded' as const,
    openInApp: noop,
  }));
  expect(renderUpdates(SessionLinksSheet, linksUpdates).every((node) => node === null)).toBe(true);

  // 6. FilesLinksCard (S7: links)
  const filesLinksUpdates = Array.from({ length: 20 }, () => ({
    filesLinks: { open: false, loading: false, caption: '', emptyLabel: '', filter: false, sections: [] } as any,
    file: null,
    dispatch: noop,
  }));
  expect(renderUpdates(FilesLinksCard, filesLinksUpdates).every((node) => node === null)).toBe(true);

  // 7. PhoneDictationSheet (PR 929 precedent)
  const dictationUpdates = Array.from({ length: 20 }, () => ({
    visible: false,
    computer: 'DevBox',
    onClose: noop,
    onUsePhone: noop,
    onSetUpHex: noop,
  }));
  expect(renderUpdates(PhoneDictationSheet, dictationUpdates).every((node) => node === null)).toBe(true);

  expect(counters).toEqual({
    wasmMaskCalls: 0,
    windowDimensionsCalls: 0,
    keyboardTopCalls: 0,
    recognizerCalls: 0,
    shareListenerCalls: 0,
  });
});

test('closed PageSheet, ShareLinkSheet, dialogs, and shared primitives do zero hidden work', () => {
  resetCounters();
  const noop = () => undefined;

  expect(
    renderOnce(PageSheet, {
      chat: dummyChat,
      machine: dummyMachine,
      page: null,
      sentFrom: { projectId: 'p1', sessionId: 's1' },
      starredPages: [],
      onClose: noop,
      onOpenLink: noop,
    }),
  ).toBe(null);

  // Intentional preloading: when `page !== null` and `waiting={true}`, PageSheet MUST mount OpenPageSheet.
  const preloaded = renderOnce(PageSheet, {
    chat: dummyChat,
    machine: dummyMachine,
    page: { scheme: 'http', remotePort: 58900, host: '127.0.0.1', path: '/visual/abc' },
    sentFrom: { projectId: 'p1', sessionId: 's1' },
    starredPages: [],
    waiting: true,
    onClose: noop,
    onOpenLink: noop,
  }) as { type?: { name?: string } } | null;
  expect(preloaded?.type?.name).toBe('OpenPageSheet');

  expect(
    renderOnce(ShareLinkSheet, {
      visible: false,
      machine: dummyMachine,
      target: { kind: 'page', pageId: 'p1', title: 'My page' },
      onClose: noop,
    }),
  ).toBe(null);

  expect(renderOnce(RewindDialog, { chat: dummyChat })).toBe(null);
  expect(renderOnce(SaveMarkdownDialog, { chat: dummyChat })).toBe(null);
  expect(renderOnce(Sheet, { visible: false, onClose: noop, children: null })).toBe(null);
  expect(renderOnce(BottomSheet, { visible: false, onClose: noop, children: null })).toBe(null);
  expect(renderOnce(DialogSheet, { visible: false, onDismiss: noop, children: null })).toBe(null);
  expect(renderOnce(ActionSheet, { visible: false, title: 'Pick', items: [], onClose: noop })).toBe(null);
  expect(
    renderOnce(ConfirmDialog, { visible: false, title: 'Sure?', confirmLabel: 'Yes', onConfirm: noop, onCancel: noop }),
  ).toBe(null);
  expect(
    renderOnce(PromptDialog, {
      visible: false,
      title: 'Rename',
      placeholder: 'Name',
      confirmLabel: 'Save',
      onSubmit: noop,
      onCancel: noop,
    }),
  ).toBe(null);
  expect(renderOnce(MenuSheet, { rows: null, onClose: noop, onCommand: noop })).toBe(null);
  expect(renderOnce(ContextMenu, { visible: false, title: 'Menu', items: [], onClose: noop })).toBe(null);

  expect(counters).toEqual({
    wasmMaskCalls: 0,
    windowDimensionsCalls: 0,
    keyboardTopCalls: 0,
    recognizerCalls: 0,
    shareListenerCalls: 0,
  });
});

test('sheets mount immediately on first open, stay mounted during close animation, and unmount after close', () => {
  const noop = () => undefined;
  const openProps = {
    menu: heavyModelMenu,
    visible: true,
    ownProvider: 'claude',
    onClose: noop,
    dispatch: noop,
  };
  const closedProps = { ...openProps, visible: false };

  const renders = renderUpdates(ModelMenuSheet, [closedProps, openProps, closedProps]);
  // Before first open: null
  expect(renders[0]).toBe(null);
  // First open: mounts ModelMenuSheetBody synchronously in the same commit
  const opened = renders[1] as { type?: { name?: string }; props?: { onAfterClose?: () => void } } | null;
  expect(opened?.type?.name).toBe('ModelMenuSheetBody');
  // Closing: stays mounted so exit slide animation runs
  const closing = renders[2] as { type?: { name?: string }; props?: { onAfterClose?: () => void } } | null;
  expect(closing?.type?.name).toBe('ModelMenuSheetBody');
  // Once exit finishes (onAfterClose), unmounts back to null
  closing?.props?.onAfterClose?.();
  dirty = false;
  cursor = 0;
  expect(ModelMenuSheet(closedProps)).toBe(null);
});

test('ReplySheet stays mounted while in-flight async work finishes after close, then unmounts cleanly', () => {
  const noop = () => undefined;
  const openProps = { quote: '> hello', question: 'Confirm', chat: dummyChat, onClose: noop, onReply: noop };
  const closedProps = { ...openProps, quote: null };

  const [opened] = renderUpdates(ReplySheet, [openProps]) as [
    { type?: { name?: string }; props?: { onAfterClose?: () => void; onInFlightChange?: (v: boolean) => void } } | null,
  ];
  expect(opened?.type?.name).toBe('ReplySheetBody');
  // Mark async transcription/upload as in flight, then close sheet and finish exit animation.
  opened?.props?.onInFlightChange?.(true);
  const redraw = (props: typeof closedProps) => {
    let out: typeof opened = null;
    for (let round = 0; round < 10; round++) {
      dirty = false;
      cursor = 0;
      out = ReplySheet(props) as typeof opened;
      const due = effects;
      effects = [];
      for (const run of due) run();
      if (!dirty) break;
    }
    return out;
  };
  let out = redraw(closedProps);
  expect(out?.type?.name).toBe('ReplySheetBody');
  out?.props?.onAfterClose?.();
  // Still mounted because async work is still saving to draft!
  out = redraw(closedProps);
  expect(out?.type?.name).toBe('ReplySheetBody');
  // Once async save finishes, ReplySheet unmounts cleanly back to null.
  out?.props?.onInFlightChange?.(false);
  expect(redraw(closedProps)).toBe(null);
});

test('non-chat closed overlays and InWorkPanelLayer do zero hidden work while closed', () => {
  resetCounters();
  const noop = () => undefined;

  expect(renderOnce(LinksSheet, { visible: false, machine: dummyMachine as any, onOpen: noop, onClose: noop })).toBe(
    null,
  );
  expect(
    renderOnce(FindProjectFilterSheet, {
      visible: false,
      projects: [{ path: '/repo/a', label: 'A', count: 3 }] as any,
      selected: null,
      onSelect: noop,
      onClose: noop,
    }),
  ).toBe(null);
  expect(renderOnce(CopyComputerThemeSheet, { visible: false, onClose: noop })).toBe(null);
  expect(renderOnce(ComputerResourcesSheet, {})).toBe(null);
  expect(renderOnce(HexSetupSheet, {})).toBe(null);

  // InWorkPanelLayer must return null and do no work while closed.
  const closedPanels = Array.from({ length: 20 }, () => ({
    id: 'chat-1',
    open: false,
    shown: false,
    children: (<></>) as any,
  }));
  expect(renderUpdates(InWorkPanelLayer, closedPanels).every((node) => node === null)).toBe(true);

  expect(counters).toEqual({
    wasmMaskCalls: 0,
    windowDimensionsCalls: 0,
    keyboardTopCalls: 0,
    recognizerCalls: 0,
    shareListenerCalls: 0,
  });
});
