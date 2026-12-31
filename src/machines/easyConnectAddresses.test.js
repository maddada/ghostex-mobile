// Run with bun test src/machines/easyConnectAddresses.test.js. Where a computer's Easy Connect addresses came from.
import { expect, test } from 'bun:test';
import { addressesNeedRefresh, decodeSavedAddresses, easyConnectDialOrder, encodeSavedAddresses } from './easyConnectAddresses';

const addresses = [{ address: 'tc1', relay: 'one', kind: 'ghostex' }];
const order = (saved, paired = null) =>
  easyConnectDialOrder({ paired, saved, failedRecently: () => false, relayDown: () => false });

test('a list keeps its mark, and every address of it has it when it is dialled', () => {
  const saved = decodeSavedAddresses(encodeSavedAddresses({ fetchedAt: 1, addresses, checked: true }), null);
  expect(saved).toEqual({ fetchedAt: 1, addresses, checked: true });
  expect(order(saved)).toEqual([{ ...addresses[0], checked: true }]);
});

test('a list without a mark, or with anything else in its place, has none', () => {
  for (const checked of [undefined, false, 'true', 1]) {
    const saved = decodeSavedAddresses(JSON.stringify({ fetchedAt: 1, addresses, checked }), null);
    expect(saved).toEqual({ fetchedAt: 1, addresses });
    expect(order(saved)).toEqual(addresses);
  }
});

test('the address the computer was paired with is not covered by the mark of a list that leaves it out', () => {
  const saved = decodeSavedAddresses(encodeSavedAddresses({ fetchedAt: 1, addresses, checked: true }), 'tc9');
  expect(order(saved, 'tc9').map(({ checked }) => checked)).toEqual([true, undefined]);
});

test('where the mark counts, a list without one is asked for again after the next connect, any other after six hours', () => {
  const now = 10_000_000_000;
  expect(addressesNeedRefresh({ fetchedAt: now, addresses }, now, true)).toBe(true);
  expect(addressesNeedRefresh({ fetchedAt: now, addresses }, now)).toBe(false);
  expect(addressesNeedRefresh({ fetchedAt: now, addresses, checked: true }, now, true)).toBe(false);
  expect(addressesNeedRefresh({ fetchedAt: now - 6 * 60 * 60 * 1000, addresses, checked: true }, now, true)).toBe(true);
});
