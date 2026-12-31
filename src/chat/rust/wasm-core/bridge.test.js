// How long the chat core's page takes to start is in the network log, so a slow phone can be seen.
import { afterAll, expect, mock, test } from 'bun:test';

const real = { ...(await import('../../../../modules/ghostex-native/src')) };
mock.module('../../../../modules/ghostex-native/src', () => ({ ...real, GhostexNative: { postToWebView: () => true } }));
afterAll(() => mock.module('../../../../modules/ghostex-native/src', () => real));
const { wasmCoreBridge } = await import('./bridge');
const { netRecords } = await import('../../../netlog/netlog');

const before = netRecords().length;
const steps = () =>
  netRecords()
    .slice(before)
    .filter(({ name }) => name === 'core.start')
    .map(({ kind, outcome }) => outcome ?? kind);

test('the start of the page is one step that ends when it answers', () => {
  wasmCoreBridge.mounted();
  expect(steps()).toEqual(['start']);
  // The page is up, but nothing can be asked before its view is known.
  wasmCoreBridge.receive(JSON.stringify({ type: 'ready' }));
  expect(steps()).toEqual(['start']);
  wasmCoreBridge.attach(7, null);
  expect(steps()).toEqual(['start', 'ok']);
  // Closing it afterwards does not count as another start.
  wasmCoreBridge.unmounted();
  expect(steps()).toEqual(['start', 'ok']);
});

test('a page that cannot start ends its step as failed', () => {
  const had = steps().length;
  wasmCoreBridge.mounted();
  wasmCoreBridge.receive(JSON.stringify({ type: 'failed', error: 'no WebAssembly' }));
  expect(steps().slice(had)).toEqual(['start', 'failed']);
  wasmCoreBridge.unmounted();
});
