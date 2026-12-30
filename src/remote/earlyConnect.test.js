// Run with bun test src/remote/earlyConnect.test.js. What the next start of the app dials, from what this one kept.
import { afterAll, beforeEach, expect, mock, test } from 'bun:test';
import { reactNative } from '../../test/setup';

let file = null;
let features = [];
let dials = [];
const before = { expo: globalThis.expo, dev: globalThis.__DEV__, os: process.env.EXPO_OS };
// Assigned this way, the made-up modules don't become the app's own type of `expo`.
Object.assign(globalThis, {
  __DEV__: false,
  expo: {
    modules: {
      GhostexNative: {
        netFeatures: () => features,
        connect: async (id, config) => void dials.push({ id, ...config }),
        isConnected: async () => true,
        disconnect: async () => undefined,
        startTailcatForward: async () => undefined,
        stopTailcatForward: async () => undefined,
      },
      ExpoSecureStore: { getValueWithKeySync: () => 'secret' },
      FileSystem: {
        documentDirectory: 'file:///d/',
        FileSystemFile: class {
          get exists() {
            return file !== null;
          }
          textSync() {
            return file;
          }
          writeSync(text) {
            file = text;
          }
        },
      },
    },
  },
});
process.env.EXPO_OS = 'android';
const appState = { getConstants: () => ({ initialAppState: 'active' }), installModules() {} };
mock.module('react-native', () => ({ ...reactNative, NativeModules: {}, TurboModuleRegistry: { get: () => appState } }));
afterAll(() => {
  mock.module('react-native', () => reactNative);
  Object.assign(globalThis, { expo: before.expo, __DEV__: before.dev });
  if (before.os === undefined) delete process.env.EXPO_OS;
  else process.env.EXPO_OS = before.os;
});
beforeEach(() => {
  file = null;
  features = [];
  dials = [];
});

let starts = 0;
/** The script of a new start: it dials what was kept as it loads. */
const start = async () => {
  dials = [];
  const module = await import(`./earlyConnect?start=${(starts += 1)}`);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return module;
};
const config = { host: 'pc', port: 22, username: 'me', privateKey: 'secret' };
const options = { ownKey: false, tailscale: false };
const gxserver = { port: 58744, host: '127.0.0.1' };

test('the next start asks for the gxserver port with the sign-in, where the app build can', async () => {
  const first = await start();
  first.keepEarlyConnect('early1', config, options);
  first.keepEarlyForward('early1', gxserver);
  // Connected once more in the same run: the port stays known.
  first.keepEarlyConnect('early1', { ...config, username: 'you' }, options);
  await start();
  expect(dials).toHaveLength(1);
  expect(dials[0].openForwards).toBe(undefined);
  features = ['openForward'];
  await start();
  expect(dials).toHaveLength(1);
  expect(dials[0].openForwards).toEqual([{ ...gxserver, channels: 3 }]);
});

test('a connect over Tailscale leaves the computer\'s own slot when Easy Connect needs the key that is there', async () => {
  const first = await start();
  first.keepEarlyConnect('early2', config, options);
  const next = await start();
  expect(dials.map(({ id }) => id)).toContain('early2');
  // With the phone's shared key any slot will do.
  await next.dropEarlyConnectOfOtherKey('early2', false);
  expect(next.earlyConnectWaits('early2')).toBe(true);
  await next.dropEarlyConnectOfOtherKey('early2', true);
  expect(next.earlyConnectWaits('early2')).toBe(false);
});
