/**
 * Run with `bun test src/chat/native/cards/pageBack.test.tsx`: a Live page opens, and one back closes it, in the chat's
 * page sheet (`PageSheet.tsx`) and in the Web preview (`WebPreviewScreen.tsx`), and what lies on the page goes first.
 *
 * There is no React renderer in this repo's test setup, so a small one below draws the component under test alone: its
 * own state and effects are real, the components it draws are only listed.
 */

import vm from 'node:vm';
import type { ReactNode } from 'react';

import { reactNative } from '../../../../test/setup';

// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types).
type Matchers = { toBe(expected: unknown): void; toEqual(expected: unknown): void };
declare const describe: (name: string, body: () => void) => void;
declare const test: (name: string, body: () => void | Promise<void>) => void;
declare const beforeEach: (body: () => void) => void;
declare const expect: (value: unknown) => Matchers;
declare const jest: { mock(specifier: string, factory: () => unknown): void };

const realReact = await import('react');
// By another name: `bun test` moves `jest.mock` calls above the values their factories use.
const mockModule = jest.mock;

type Cell = { value?: any; set?: (next: any) => void; deps?: readonly unknown[]; cleanup?: (() => void) | void };
let hooks: Cell[] = [];
let cursor = 0;
let dirty = false;
let effects: (() => void)[] = [];
const cellOf = (make: () => Cell): Cell => {
  if (cursor === hooks.length) hooks.push(make());
  return hooks[cursor++]!;
};
const changed = (cell: Cell, deps?: readonly unknown[]) =>
  cell.deps === undefined || deps === undefined || deps.some((value, index) => !Object.is(value, cell.deps![index]));
function useState(init: any) {
  const cell = cellOf(() => {
    const made: Cell = { value: typeof init === 'function' ? init() : init };
    made.set = (next) => {
      const value = typeof next === 'function' ? next(made.value) : next;
      if (Object.is(value, made.value)) return;
      made.value = value;
      dirty = true;
    };
    return made;
  });
  return [cell.value, cell.set];
}
function useMemo(make: () => any, deps?: readonly unknown[]) {
  const cell = cellOf(() => ({}));
  if (changed(cell, deps)) Object.assign(cell, { value: make(), deps: deps ?? [] });
  return cell.value;
}
function useEffect(run: () => (() => void) | void, deps?: readonly unknown[]) {
  const cell = cellOf(() => ({}));
  if (!changed(cell, deps)) return;
  cell.deps = deps ?? [{}];
  effects.push(() => {
    cell.cleanup?.();
    cell.cleanup = run();
  });
}
const mockHooks = {
  ...realReact,
  useState,
  useMemo,
  useEffect,
  useLayoutEffect: useEffect,
  useInsertionEffect: useEffect,
  useImperativeHandle: () => undefined,
  useDebugValue: () => undefined,
  useEffectEvent: (fn: unknown) => fn,
  useReducer: (reduce: (state: any, action: any) => any, init: any) => {
    const [state, set] = useState(init);
    return [state, (action: any) => set!((before: any) => reduce(before, action))];
  },
  useCallback: (fn: unknown, deps?: readonly unknown[]) => useMemo(() => fn, deps),
  useRef: (value: unknown) => cellOf(() => ({ value: { current: value } })).value,
  useId: () => 'id',
  useContext: (context: { _currentValue: unknown }) => context._currentValue,
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
};
mockModule('react', () => ({ ...mockHooks, default: mockHooks }));

type Drawn = { name: string; props: Record<string, any> };
function list(node: ReactNode, out: Drawn[]): void {
  if (node === null || node === undefined || typeof node !== 'object') return;
  if (Array.isArray(node)) return node.forEach((child) => list(child, out));
  const { type, props } = node as unknown as { type: any; props: Record<string, any> };
  out.push({ name: typeof type === 'string' ? type : (type?.displayName ?? type?.name ?? ''), props });
  list(props.children, out);
}
function mount(Component: (props: any) => ReactNode, props: Record<string, unknown>) {
  hooks = [];
  effects = [];
  let drawn: Drawn[] = [];
  const update = () => {
    for (let round = 0; round < 25; round++) {
      dirty = false;
      cursor = 0;
      drawn = [];
      let tree = Component(props);
      if (
        tree !== null &&
        typeof tree === 'object' &&
        'type' in tree &&
        typeof (tree as { type: unknown }).type === 'function' &&
        ((tree as { type: { name?: string } }).type.name === 'OpenPageSheet')
      ) {
        const element = tree as unknown as { type: (p: any) => ReactNode; props: any };
        tree = element.type(element.props);
      }
      list(tree, drawn);
      const due = effects;
      effects = [];
      due.forEach((run) => run());
      if (!dirty) return;
    }
    throw new Error('It never stops drawing');
  };
  update();
  return {
    update,
    all: (name: string) => drawn.filter((entry) => entry.name === name),
    one: (name: string): Drawn => {
      const entry = drawn.find((candidate) => candidate.name === name);
      if (entry === undefined) throw new Error(`${name} is not drawn, only ${drawn.map((d) => d.name).join(' ')}`);
      return entry;
    },
    /** The windows of the component itself: each hears Android's back. */
    windows: () => drawn.filter((entry) => typeof entry.props.onRequestClose === 'function'),
    label: (label: string) =>
      drawn.find((entry) => entry.props.accessibilityLabel === label || entry.props.label === label)?.props,
  };
}
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setTimeout(done, 0));
};

const ID = '0123456789abcdef0123456789abcdef';
const PAGE = { scheme: 'http', remotePort: 58900, host: '127.0.0.1', path: `/visual/${ID}` };
const MACHINE = { id: 'S1', name: 'Shop', host: '10.1.1.1', username: 'sam', port: 22, savePassword: false, lastConnectedAt: null };

const mockBack: (() => boolean)[] = [];
reactNative.BackHandler = {
  addEventListener: (_name: string, heard: () => boolean) => {
    mockBack.push(heard);
    return { remove: () => void mockBack.splice(mockBack.indexOf(heard), 1) };
  },
};
/** Android asks the newest listener first; `false` leaves the screen. */
const pressBack = () => [...mockBack].reverse().some((heard) => heard());

let mockPan: Record<string, any> | null = null;
reactNative.PanResponder = {
  create: (config: Record<string, any>) => {
    mockPan = config;
    return { panHandlers: { swipes: true } };
  },
};
mockModule('react-native', () => reactNative);
const realMachineLinks = { ...((await import('../../../webPreview/machineLinks')) as Record<string, unknown>) };
mockModule('../../../webPreview/machineLinks', () => ({
  ...realMachineLinks,
  openComputerForward: async () => ({ localPort: 40123, gxserver: true }),
  passiveVisualPageForward: async () => null,
}));
const realNavigation = { ...((await import('@react-navigation/native')) as Record<string, unknown>) };
mockModule('@react-navigation/native', () => ({
  ...realNavigation,
  useFocusEffect: (run: () => void) => useEffect(run as never, [run]),
  useIsFocused: () => true,
}));

const { PageSheet } = await import('./PageSheet');
const { WebPreviewView } = await import('../../../screens/WebPreviewScreen');
const { PAGE_BACK_SCRIPT, readPageMessage } = await import('./pageSheetScript');
const { useMachinesStore } = await import('../../../machines/store');

beforeEach(() => {
  mockBack.length = 0;
  mockPan = null;
  reactNative.Platform.OS = 'android';
});

/** The page's side: what it answers when the sheet asks on back. */
async function openSheet(answer: () => object | null) {
  let closed = 0;
  const sheet = mount(PageSheet as never, {
    chat: { state: null, dispatch: () => undefined },
    machine: MACHINE,
    page: PAGE,
    starredPages: [],
    onClose: () => void closed++,
    onOpenLink: () => undefined,
  });
  await settle();
  sheet.update();
  const view = sheet.one('WebView').props;
  const tell = (message: object) =>
    sheet.one('WebView').props.onMessage({ nativeEvent: { data: JSON.stringify(message), url: 'null' } });
  view.ref.current = {
    injectJavaScript: (script: string) => {
      if (!script.includes("type: 'draft'")) return;
      const said = answer();
      if (said !== null) setTimeout(() => tell(said), 0);
    },
  };
  view.onLoadEnd({ nativeEvent: { url: `http://127.0.0.1:40123${PAGE.path}` } });
  sheet.update();
  return {
    sheet,
    tell,
    closed: () => closed,
    back: async () => {
      sheet.windows()[0]!.props.onRequestClose();
      await settle();
      sheet.update();
    },
  };
}
const nothingTyped = () => ({ type: 'draft', draft: null, editedAt: null });

describe('a Live page opens', () => {
  const place = {
    sheetSize: { width: 412, height: 915 },
    pageOrigin: { x: 0, y: 0 },
    wash: 'transparent',
    onReady: () => undefined,
    leaving: { current: null },
  };
  const inline = {
    head: () => null,
    shown: {},
    rows: [],
    onRow: () => undefined,
    onChangeBox: () => undefined,
    asks: false,
  };
  for (const [where, props] of [
    ['from a chat', {}],
    ['in the chat’s Catch up', { inside: place }],
    ['in the Inbox’s Catch up', { inside: place, inline }],
  ] as const)
    test(where, async () => {
      const sheet = mount(PageSheet as never, {
        chat: { state: null, dispatch: () => undefined },
        machine: MACHINE,
        page: PAGE,
        starredPages: [],
        onClose: () => undefined,
        onOpenLink: () => undefined,
        ...props,
      });
      await settle();
      sheet.update();
      const { uri } = sheet.one('WebView').props.source;
      expect(uri.startsWith(`http://127.0.0.1:40123${PAGE.path}`)).toBe(true);
      expect(sheet.windows().length).toBe('inside' in props ? 0 : 1);
    });
});

describe('where a Live page opens', () => {
  const scripts = async (step?: object) => {
    const sheet = mount(PageSheet as never, {
      chat: { state: null, dispatch: () => undefined },
      machine: MACHINE,
      page: PAGE,
      starredPages: [],
      onClose: () => undefined,
      onOpenLink: () => undefined,
      ...(step !== undefined ? { step, onStep: () => undefined } : {}),
    });
    await settle();
    sheet.update();
    const view = sheet.one('WebView').props;
    return [view.injectedJavaScriptBeforeContentLoaded, view.injectedJavaScript] as string[];
  };
  const named = `window.__gxFromTop = "${PAGE.path.split('/').pop()}";`;

  test('from its top after Previous or Next, said before the script that scrolls back', async () => {
    for (const script of await scripts({ at: 2, of: 5, fromTop: true })) {
      const said = script.indexOf(named);
      expect(said >= 0 && said < script.indexOf('const scrollUrl')).toBe(true);
    }
  });

  test('where it was left from its row and from a card', async () => {
    for (const script of [...(await scripts({ at: 2, of: 5 })), ...(await scripts())])
      expect(script.includes(named)).toBe(false);
  });
});

describe('back on the page sheet', () => {
  test('one press closes it', async () => {
    const page = await openSheet(nothingTyped);
    await page.back();
    expect(page.closed()).toBe(1);
  });

  test('one press closes it after anchor links, tabs, a tap and an answer', async () => {
    const page = await openSheet(nothingTyped);
    for (const hash of ['#colours', '#prices', '#colours'])
      page.sheet.one('WebView').props.onNavigationStateChange({
        url: `http://127.0.0.1:40123${PAGE.path}${hash}`,
        title: 'Shop',
        canGoBack: true,
        canGoForward: false,
        loading: false,
      });
    page.tell({ type: 'theme', theme: 'dark', switchable: true });
    page.sheet.update();
    await page.back();
    expect(page.closed()).toBe(1);
  });

  test('two quick presses close it once', async () => {
    const page = await openSheet(nothingTyped);
    page.sheet.windows()[0]!.props.onRequestClose();
    page.sheet.windows()[0]!.props.onRequestClose();
    await settle();
    expect(page.closed()).toBe(1);
  });

  test('a menu open in the page goes first', async () => {
    let menu = true;
    const page = await openSheet(() => {
      if (!menu) return nothingTyped();
      menu = false;
      return { type: 'tookBack' };
    });
    await page.back();
    expect(page.closed()).toBe(0);
    await page.back();
    expect(page.closed()).toBe(1);
  });

  test('the iPhone’s swipe from the left edge closes it, a swipe inside the page does not', async () => {
    reactNative.Platform.OS = 'ios';
    const page = await openSheet(nothingTyped);
    // The bar, whose menu is a window of its own, is not in the view that listens.
    const swiped = page.sheet.all('View').filter((view) => view.props.swipes === true);
    expect(swiped.length).toBe(1);
    const inside: Drawn[] = [];
    list(swiped[0]!.props.children, inside);
    expect(inside.some((entry) => entry.name === 'WebView')).toBe(true);
    expect(inside.some((entry) => entry.props.accessibilityLabel === 'Close page')).toBe(false);
    const starts = (x: number, dx: number, dy: number) =>
      mockPan?.onMoveShouldSetPanResponderCapture({}, { dx, dy, moveX: x + dx, numberActiveTouches: 1 });
    expect([starts(8, 14, 2), starts(160, 14, 2), starts(8, 14, 20), starts(8, -14, 0)]).toEqual([
      true,
      false,
      false,
      false,
    ]);
    mockPan?.onPanResponderRelease({}, { dx: 20, vx: 0.1 });
    await settle();
    expect(page.closed()).toBe(0);
    mockPan?.onPanResponderRelease({}, { dx: 120, vx: 0.1 });
    await settle();
    expect(page.closed()).toBe(1);
  });
});

/** Runs the page's side of back with `open` on it; answers what it sent and what was pressed. */
function askPage(open: 'menu' | 'film' | null) {
  const sent: string[] = [];
  const done: string[] = [];
  const page: Record<string, unknown> = {
    document: {
      querySelector: () => (open === 'menu' ? { click: () => done.push('menu') } : null),
      fullscreenElement: open === 'film' ? {} : null,
      exitFullscreen: async () => void done.push('film'),
    },
    ReactNativeWebView: { postMessage: (raw: string) => sent.push(raw) },
    ghostex: { __pending: () => ({ note: 'half a sent' }), __pendingAt: () => 5 },
  };
  page.window = page;
  vm.runInContext(PAGE_BACK_SCRIPT, vm.createContext(page));
  return { done, said: sent.map((raw) => readPageMessage(raw)) };
}

describe('back in the page itself', () => {
  test('closes its menu or a film’s full screen, and only that', () => {
    expect(askPage('menu')).toEqual({ done: ['menu'], said: [{ type: 'tookBack' }] });
    expect(askPage('film')).toEqual({ done: ['film'], said: [{ type: 'tookBack' }] });
  });

  test('else hands over the words not saved yet', () => {
    expect(askPage(null)).toEqual({
      done: [],
      said: [{ type: 'draft', draft: { note: 'half a sent' }, editedAt: 5 }],
    });
  });
});

describe('back on the Web preview', () => {
  const open = (path: string) => {
    useMachinesStore.setState({ machines: [MACHINE] } as never);
    let closed = 0;
    let walked = 0;
    const preview = mount(WebPreviewView as never, {
      page: { ...PAGE, machineId: MACHINE.id, path },
      placement: 'screen',
      onClose: () => void closed++,
    });
    const go = (url: string) => {
      const view = preview.one('WebView').props;
      view.ref.current = { goBack: () => void walked++, injectJavaScript: () => undefined };
      view.onNavigationStateChange({ url, title: '', canGoBack: true, canGoForward: false, loading: false });
      preview.update();
    };
    return { preview, go, counts: () => ({ closed, walked }) };
  };

  test('a Live page with anchor links behind it closes at once, by key and by its X', async () => {
    const page = open(PAGE.path);
    await settle();
    page.preview.update();
    page.go(`http://127.0.0.1:40123${PAGE.path}#prices`);
    expect(pressBack()).toBe(true);
    expect(page.counts()).toEqual({ closed: 1, walked: 0 });
    page.preview.label('Close preview')?.onPress();
    expect(page.counts()).toEqual({ closed: 2, walked: 0 });
  });

  test('any other page still walks its history first', async () => {
    const page = open('/shop');
    await settle();
    page.preview.update();
    page.go('http://127.0.0.1:40123/shop/prices');
    expect(pressBack()).toBe(true);
    expect(page.counts()).toEqual({ closed: 0, walked: 1 });
  });
});
