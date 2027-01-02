/**
 * Run with `bun test src/components/common/useSheetMount.test.ts`. Verifies that `useSheetMount` and
 * `useModalFadeMount` stay unmounted before first open, mount synchronously on open, stay mounted through exit
 * animations / iOS Modal dismissal, survive rapid reopen mid-close, and unmount cleanly once `done()` runs.
 */

type Matchers = { toBe(expected: unknown): void; toEqual(expected: unknown): void };
declare const test: (name: string, body: () => void | Promise<void>) => void;
declare const expect: (value: unknown) => Matchers;
declare const jest: { mock(specifier: string, factory: () => unknown): void };

import { reactNative } from '../../../test/setup';

const realReact = await import('react');
const mockModule = jest.mock;

let slots: unknown[] = [];
let cursor = 0;
let dirty = false;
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
}));

const platform = { OS: 'android' as 'android' | 'ios' };
mockModule('react-native', () => ({
  ...reactNative,
  Platform: platform,
}));

const { useSheetMount, useModalFadeMount } = await import('./useSheetMount');

function mountGate(hook: (visible: boolean, inline?: boolean) => { mounted: boolean; done: () => void }) {
  slots = [];
  let last: { mounted: boolean; done: () => void } = { mounted: false, done: () => undefined };
  return {
    draw(visible: boolean, inline?: boolean) {
      do {
        dirty = false;
        cursor = 0;
        last = hook(visible, inline);
      } while (dirty);
      return last;
    },
    get current() {
      return last;
    },
  };
}

test('useSheetMount stays unmounted before first open, mounts on open, stays through exit, and unmounts on done', () => {
  const gate = mountGate((v) => useSheetMount(v));
  expect(gate.draw(false).mounted).toBe(false);
  expect(gate.draw(false).mounted).toBe(false);
  // Synchronous mount on open
  expect(gate.draw(true).mounted).toBe(true);
  // Closing keeps mounted for slide-out animation
  const closing = gate.draw(false);
  expect(closing.mounted).toBe(true);
  // Calling done() while closed unmounts cleanly
  closing.done();
  expect(gate.draw(false).mounted).toBe(false);
});

test('useSheetMount ignores stale done() after rapid reopen mid-close', () => {
  const gate = mountGate((v) => useSheetMount(v));
  expect(gate.draw(true).mounted).toBe(true);
  const closing = gate.draw(false);
  expect(closing.mounted).toBe(true);
  // Rapid reopen before exit finishes
  expect(gate.draw(true).mounted).toBe(true);
  // Late done() callback from the cancelled close must NOT unmount an open sheet
  closing.done();
  expect(gate.draw(true).mounted).toBe(true);
  // Closing again and finishing unmounts cleanly
  const closingAgain = gate.draw(false);
  expect(closingAgain.mounted).toBe(true);
  closingAgain.done();
  expect(gate.draw(false).mounted).toBe(false);
});

test('useModalFadeMount unmounts immediately on Android and inline, and waits for done() on iOS', () => {
  platform.OS = 'android';
  const androidGate = mountGate(useModalFadeMount);
  expect(androidGate.draw(false).mounted).toBe(false);
  expect(androidGate.draw(true).mounted).toBe(true);
  expect(androidGate.draw(false).mounted).toBe(false);

  platform.OS = 'ios';
  const iosGate = mountGate(useModalFadeMount);
  expect(iosGate.draw(false).mounted).toBe(false);
  expect(iosGate.draw(true).mounted).toBe(true);
  const iosClosing = iosGate.draw(false);
  expect(iosClosing.mounted).toBe(true);
  iosClosing.done();
  expect(iosGate.draw(false).mounted).toBe(false);

  // Inline on iOS has no Modal.onDismiss, so unmounts immediately on close
  const iosInlineGate = mountGate(useModalFadeMount);
  expect(iosInlineGate.draw(true, true).mounted).toBe(true);
  expect(iosInlineGate.draw(false, true).mounted).toBe(false);
});
