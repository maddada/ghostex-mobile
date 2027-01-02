/**
 * Run with `bun test src/components/common/useSheetPresence.test.ts`. A sheet slides in once, however often it is drawn:
 * React Native takes a panel's ref away and gives it back on every render that builds the panel's moving style anew, and
 * that once sent a sheet that stood already back down to slide in again.
 *
 * There is no React renderer in this repo's test setup, so the hook runs on a small one below.
 */

// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types).
type Matchers = { toBe(expected: unknown): void; toEqual(expected: unknown): void };
declare const test: (name: string, body: () => void | Promise<void>) => void;
declare const expect: (value: unknown) => Matchers;
declare const jest: { mock(specifier: string, factory: () => unknown): void };

import { reactNative } from '../../../test/setup';

const realReact = await import('react');
// By another name: `bun test` moves `jest.mock` calls above the values their factories use.
const mockModule = jest.mock;

let slots: unknown[] = [];
let cursor = 0;
let dirty = false;
let layout: (() => void)[] = [];
let later: (() => void)[] = [];
type Deps = readonly unknown[] | undefined;
const changed = (before: Deps, after: Deps) =>
  before === undefined || after === undefined || after.some((value, index) => !Object.is(value, before[index]));
function slot<T>(make: () => T): T {
  if (cursor === slots.length) slots.push(make());
  return slots[cursor++] as T;
}
function useMemo<T>(make: () => T, deps?: Deps): T {
  const cell = slot(() => ({ value: undefined as T, deps: undefined as Deps }));
  if (changed(cell.deps, deps)) Object.assign(cell, { value: make(), deps });
  return cell.value;
}
const effectIn = (list: () => (() => void)[]) => (run: () => (() => void) | void, deps?: Deps) => {
  const cell = slot(() => ({ deps: undefined as Deps, cleanup: undefined as (() => void) | void, ran: false }));
  if (cell.ran && !changed(cell.deps, deps)) return;
  list().push(() => {
    cell.cleanup?.();
    Object.assign(cell, { deps, ran: true, cleanup: run() });
  });
};
mockModule('react', () => ({
  ...realReact,
  default: realReact,
  useState: (init: unknown) => {
    const cell = slot(() => ({ value: init }));
    const set = (next: unknown) => {
      if (Object.is(next, cell.value)) return;
      cell.value = next;
      dirty = true;
    };
    return [cell.value, set];
  },
  useMemo,
  useCallback: (fn: unknown, deps?: Deps) => useMemo(() => fn, deps),
  useRef: (value: unknown) => slot(() => ({ current: value })),
  useLayoutEffect: effectIn(() => layout),
  useEffect: effectIn(() => later),
}));

/** Where the panel was sent, in order: its starting place, then each way it set out for. */
let moves: string[] = [];
let running: ((end: { finished: boolean }) => void) | null = null;
class Value {
  constructor(public value: number) {}
  setValue(next: number) {
    this.value = next;
    if (next === 0) moves.push('down at once');
  }
  interpolate = () => this;
}
mockModule('react-native', () => ({
  ...reactNative,
  Animated: {
    Value,
    multiply: () => new Value(1),
    timing: (_value: Value, { toValue }: { toValue: number }) => ({
      start: (end: (result: { finished: boolean }) => void) => {
        running?.({ finished: false });
        running = end;
        moves.push(toValue === 1 ? 'up' : 'away');
      },
    }),
  },
  Easing: { out: () => 0, in: () => 0, cubic: 0 },
  useWindowDimensions: () => ({ width: 400, height: 800 }),
}));
mockModule('./reduceMotion', () => ({ useReduceMotion: () => false, isReduceMotionOn: () => false }));

const { useSheetPresence } = await import('./useSheetPresence');

/** The hook, run by hand here: React is stood in for. */
const sheetPresence = useSheetPresence;

/** Draws the sheet as React Native does: the panel's ref is taken away and given back on every render that draws it. */
function sheet() {
  slots = [];
  moves = [];
  running = null;
  let panel: { measure: (say: (...sizes: number[]) => void) => void } | null = null;
  let attached: ((panel: never) => void) | null = null;
  return {
    draw(visible: boolean) {
      do {
        dirty = false;
        cursor = 0;
        layout = [];
        later = [];
        const { mounted, panelRef } = sheetPresence(visible);
        attached?.(null as never);
        attached = null;
        if (!mounted) panel = null;
        else {
          panel ??= { measure: (say) => say(0, 0, 400, 300) };
          attached = panelRef as (panel: never) => void;
          attached(panel as never);
        }
        for (const run of [...layout, ...later]) run();
      } while (dirty);
    },
    end() {
      const end = running;
      running = null;
      end?.({ finished: true });
    },
  };
}

test('a sheet slides in with its first picture, and once', () => {
  const one = sheet();
  one.draw(false);
  one.draw(true);
  expect(moves).toEqual(['down at once', 'up']);
  one.draw(true);
  one.end();
  one.draw(true);
  one.draw(true);
  expect(moves).toEqual(['down at once', 'up']);
});

test('closed and opened again it slides out and in', () => {
  const one = sheet();
  one.draw(true);
  one.end();
  one.draw(false);
  one.end();
  one.draw(false);
  one.draw(true);
  expect(moves).toEqual(['down at once', 'up', 'away', 'down at once', 'up']);
});

test('opened again on its way out it comes back from where it is', () => {
  const one = sheet();
  one.draw(true);
  one.end();
  one.draw(false);
  one.draw(true);
  expect(moves).toEqual(['down at once', 'up', 'away', 'up']);
});
