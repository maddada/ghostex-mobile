/**
 * The Promise and the async functions of the app, for `bun test` (loaded first by setup.ts).
 *
 * WHY: bun has the built-in Promise, the app doesn't. Hermes, React Native's engine, brings its own, written in
 * JavaScript, and async functions return it too. It differs: `finally(undefined)` fails there, which made the app take
 * every connection of a computer with one way in for a failed one while all tests passed (connection.ts, 2026-12-31).
 *
 * `hermes/` has the engine's own files, unchanged, from its repository at the version in `HERMES_VERSION`. Translated with
 * the compiler of that version they are the code inside the built app. `appPromise.test.ts` fails once the app has
 * another version: then copy both files from that version's tag (lib/InternalJavaScript).
 */

declare const Bun: { plugin(plugin: { name: string; setup(build: any): void }): void };
declare const require: (name: string) => any;
declare const __dirname: string;
const { readFileSync } = require('node:fs') as { readFileSync(path: string, encoding: 'utf8'): string };
const { join } = require('node:path') as { join(...parts: string[]): string };

export const HERMES_VERSION = '260318099.0.5';

type AppPromise = PromiseConstructor & {
  /** Called when something is attached to a promise. */
  _B: ((promise: object) => void) | null;
  /** Called when a promise fails; nobody listens to it yet while its `_x` is 0. */
  _C: ((promise: { _x: number }, error: unknown) => void) | null;
};

const scope = globalThis as unknown as { Promise: PromiseConstructor; appAwaiter: unknown };
export const BuiltInPromise = scope.Promise;
const { queueMicrotask, setImmediate } = globalThis as unknown as Record<string, (work: () => void) => void>;

const source = (name: string): string => readFileSync(join(__dirname, 'hermes', name), 'utf8');
const engine = {
  // As React Native starts it: its promises share one queue with queueMicrotask.
  useEngineQueue: () => true,
  enqueueJob: (job: () => void) => queueMicrotask!(job),
};
new Function('HermesInternal', `'use strict';\n${source('01-Promise.js')}`)(engine);
export const HermesPromise = scope.Promise as AppPromise;

const internal: { spawnAsync?: (work: () => Generator, self: unknown, args: unknown) => Promise<unknown> } = {};
new Function('internalBytecodeResult', `'use strict';\n${source('02-AsyncFn.js')}`)(internal);
scope.appAwaiter = (self: unknown, args: unknown, _promise: unknown, work: () => Generator) =>
  internal.spawnAsync!(work, self, args ?? []);

// A failure nobody handles fails the test, as with the built-in one: that one is told of it.
const unhandled = new Map<object, unknown>();
HermesPromise._C = (promise, error) => {
  if (promise._x !== 0) return;
  unhandled.set(promise, error);
  setImmediate!(() => {
    if (unhandled.delete(promise)) void BuiltInPromise.reject(error);
  });
};
HermesPromise._B = (promise) => void unhandled.delete(promise);

// What a test file's own async stand-ins return is still the built-in one, as test files aren't translated: bun waits for
// their tests by it. In the app the native module's promises are the engine's, so `finally` does the same on them.
BuiltInPromise.prototype.finally = HermesPromise.prototype.finally;

/** The app's files get the engine's async functions: TypeScript turns each into what the engine runs, a generator. */
const APP_FILE = /[\\/](src|modules)[\\/](?!.*(\.test\.|[\\/]node_modules[\\/])).*\.tsx?$/;
Bun.plugin({
  name: 'async functions as in the app',
  setup(build) {
    build.onLoad({ filter: APP_FILE }, ({ path }: { path: string }) => {
      const text = readFileSync(path, 'utf8');
      const loader = path.endsWith('x') ? 'tsx' : 'ts';
      if (!/\basync\b/.test(text)) return { contents: text, loader };
      const ts = require('typescript');
      if (ts.transpileModule === undefined) throw new Error("The phone tests need this app's own packages: run bun install here.");
      const { outputText } = ts.transpileModule(text, {
        fileName: path,
        compilerOptions: {
          target: ts.ScriptTarget.ES2016,
          module: ts.ModuleKind.ESNext,
          jsx: ts.JsxEmit.Preserve,
          useDefineForClassFields: true,
        },
      });
      return {
        contents: outputText.replace('(this && this.__awaiter) ||', 'globalThis.appAwaiter ||'),
        loader: loader === 'tsx' ? 'jsx' : 'js',
      };
    });
  },
});
