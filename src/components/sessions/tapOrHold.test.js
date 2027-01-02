// A tap on a chat's row while Android's main thread stands still (tapOrHold.ts), with React Native's own press code.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { Platform } from 'react-native';
import { transformSync } from '@babel/core';

import { tapOrHold } from './tapOrHold';

const source = new URL('../../../node_modules/react-native/Libraries/Pressability/Pressability.js', import.meta.url);
const { code } = transformSync(readFileSync(source, 'utf8'), {
  presets: ['module:@react-native/babel-preset'],
  filename: 'Pressability.js',
  babelrc: false,
  configFile: false,
});
/** What that file brings along and a touch on a row doesn't need. */
const beside = (name) => {
  if (name.startsWith('@babel/')) return require(name);
  if (name.endsWith('Rect')) return { normalizeRect: (rect) => rect };
  if (name.endsWith('HoverState')) return { isHoverEnabled: () => false };
  if (name === 'invariant') return () => undefined;
  const empty = { playTouchSound() {}, emitEvent() {}, measure() {}, OS: 'android' };
  return { __esModule: true, default: empty, shouldPressibilityUseW3CPointerEventsForHover: () => false };
};
const loaded = { exports: {} };
new Function('module', 'exports', 'require', code)(loaded, loaded.exports, beside);
const Pressability = loaded.exports.default;

const os = Platform.OS;
beforeEach(() => void (Platform.OS = 'android'));
afterEach(() => void (Platform.OS = os));
const pass = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A row, and what the main thread hands over: nothing while it stands still, then all of it in order. */
function row({ plain = false } = {}) {
  const did = [];
  const tap = () => did.push('opens');
  const hold = () => did.push('menu');
  let still = false;
  let waiting = [];
  const main = (work) => (still ? waiting.push(work) : work());
  const props = plain
    ? { onPress: tap, onLongPress: hold }
    : tapOrHold({ current: null }, tap, hold, (then) => main(() => setTimeout(then, 16)));
  const press = new Pressability({ onPress: props.onPress, onLongPress: props.onLongPress }).getEventHandlers();
  const touch = (at, { finger = 0, x = 40, y = 20, touches = 1 } = {}) => {
    const one = { identifier: finger, timestamp: at, pageX: x, pageY: y };
    return { nativeEvent: { ...one, touches: Array(touches).fill(one), changedTouches: [one] }, currentTarget: 7, persist() {} };
  };
  // React Native's press code hears of a touch before the row's own touch handlers.
  const sent = (first, second) => (at, more) =>
    main(() => {
      const event = touch(at, more);
      press[first]?.(event);
      props[second]?.(event);
    });
  return {
    did,
    press,
    props,
    down: sent('onResponderGrant', 'onTouchStart'),
    up: sent('onResponderRelease', 'onTouchEnd'),
    cancel: sent('onResponderTerminate', 'onTouchCancel'),
    standsStill: () => void (still = true),
    goesOn: () => {
      still = false;
      const all = waiting;
      waiting = [];
      for (const work of all) work();
    },
  };
}

/** A finger down, then a main thread that stands still until React Native's timer has long run out. */
async function stalled(one, meanwhile) {
  one.down(1_000);
  one.standsStill();
  meanwhile?.();
  await pass(620);
  one.goesOn();
  await pass(60);
  return one.did;
}

test('a short tap opens the chat although its end comes after the timer', async () => {
  const before = row({ plain: true });
  const now = row();
  const [was, is] = await Promise.all([
    stalled(before, () => before.up(1_030)),
    stalled(now, () => now.up(1_030)),
  ]);
  // What happened to somebody's tap, and why this file is there.
  expect(was).toEqual(['menu']);
  expect(is).toEqual(['opens']);
});

test('a finger that stays shows the menu, once, also when it leaves during the wait', async () => {
  const stays = row();
  const leaves = row();
  const quick = row();
  quick.down(1_000);
  const both = Promise.all([stalled(stays), stalled(leaves, () => leaves.up(1_540))]);
  await pass(560);
  quick.up(1_560);
  expect(quick.did).toEqual(['menu']);
  expect(await both).toEqual([['menu'], ['menu']]);
  stays.up(1_700);
  expect(stays.did).toEqual(['menu']);
});

test('a touch the list takes over to scroll, and a flick, do neither', async () => {
  const scrolled = row();
  const flicked = row();
  await Promise.all([
    stalled(scrolled, () => scrolled.cancel(1_080)),
    stalled(flicked, () => flicked.up(1_080, { y: 90 })),
  ]);
  expect([scrolled.did, flicked.did]).toEqual([[], []]);
});

test('an ordinary tap opens once, and so does the next one', async () => {
  const one = row();
  one.down(1_000);
  await pass(20);
  one.up(1_020);
  one.down(1_200);
  await pass(20);
  one.up(1_220);
  await pass(560);
  expect(one.did).toEqual(['opens', 'opens']);
});

test('a second finger changes nothing about the first', async () => {
  const one = row();
  one.down(1_000);
  one.standsStill();
  one.props.onTouchStart({ nativeEvent: { identifier: 1, timestamp: 1_010, pageX: 0, pageY: 0, touches: [{}, {}] } });
  one.props.onTouchEnd({ nativeEvent: { identifier: 1, timestamp: 1_020, pageX: 0, pageY: 0, touches: [{}] } });
  one.up(1_040);
  await pass(560);
  one.goesOn();
  await pass(60);
  expect(one.did).toEqual(['opens']);
});

test('without a finger, as from a screen reader, and on an iPhone the menu comes at once', () => {
  const spoken = row();
  spoken.props.onLongPress();
  spoken.press.onClick({ currentTarget: 7, target: 7, nativeEvent: {} });
  expect(spoken.did).toEqual(['menu', 'opens']);
  Platform.OS = 'ios';
  const iPhone = row();
  iPhone.props.onTouchStart({ nativeEvent: { identifier: 0, timestamp: 0, pageX: 0, pageY: 0, touches: [{}] } });
  iPhone.standsStill();
  iPhone.props.onLongPress();
  expect(iPhone.did).toEqual(['menu']);
});
