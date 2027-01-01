/**
 * Run with `bun test src/chat/native/cards/askCard.test.tsx`: at the end of an answer the star comes before its letter,
 * as on the desktop (ask_card.rs) and on Live pages. There is no React renderer in this repo's test setup, so React's
 * hooks are stood in for and the option is called as the function it is.
 */

// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types).
type Matchers = { toBe(expected: unknown): void; toEqual(expected: unknown): void };
declare const test: (name: string, body: () => void | Promise<void>) => void;
declare const expect: (value: unknown) => Matchers;
declare const jest: { mock(specifier: string, factory: () => unknown): void };

import { isValidElement, type ReactElement, type ReactNode } from 'react';

const realReact = await import('react');
const noop = () => undefined;
// By another name: `bun test` moves `jest.mock` calls above the values their factories use.
const mockModule = jest.mock;
type AnyContext = { _currentValue?: unknown; _currentValue2?: unknown };
mockModule('react', () => ({
  ...realReact,
  default: realReact,
  useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, noop],
  useReducer: (_reducer: unknown, arg: unknown, init?: (arg: unknown) => unknown) => [init ? init(arg) : arg, noop],
  useRef: (current: unknown) => ({ current }),
  useMemo: (make: () => unknown) => make(),
  useCallback: (fn: unknown) => fn,
  useEffect: noop,
  useLayoutEffect: noop,
  useInsertionEffect: noop,
  useImperativeHandle: noop,
  useDebugValue: noop,
  useId: () => 'id',
  useTransition: () => [false, (fn: () => void) => fn()],
  useDeferredValue: (value: unknown) => value,
  useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => get(),
  useContext: (context: AnyContext) => context._currentValue ?? context._currentValue2 ?? null,
}));

const { AskOption, Keycap, RecommendedStar } = await import('./askCard');

/** The names of what stands in `node`, from start to end. */
function order(node: ReactNode): string[] {
  if (Array.isArray(node)) return node.flatMap(order);
  if (!isValidElement(node)) return [];
  const { type, props } = node as ReactElement<{ children?: ReactNode }>;
  if (type === Keycap) return ['letter'];
  if (type === RecommendedStar) return ['star'];
  return order(props.children);
}

test('the star of the recommended answer comes before its letter', () => {
  const option = (recommended: boolean) =>
    order(
      AskOption({
        label: 'Yes',
        picked: false,
        multiple: false,
        keyLabel: 'a',
        recommended,
        starredList: true,
        enabled: true,
        onPress: noop,
      }),
    );
  expect(option(true)).toEqual(['star', 'letter']);
  expect(option(false)).toEqual(['letter']);
});
