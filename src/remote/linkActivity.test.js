// What came over the connection before the one in use (`noteOldProgress`): time for the new one, no sign of its life.
import { afterEach, beforeEach, expect, jest, test } from 'bun:test';
import {
  beginLinkTransfer,
  linkProgressAt,
  noteOldProgress,
  onLinkProgress,
  waitForLinkProgressOrIdle,
  watchSilentAnswers,
} from './linkActivity';

const flush = globalThis.setImmediate;
async function advance(ms) {
  for (let passed = 0; passed < ms; passed += 500) {
    jest.advanceTimersByTime(500);
    await new Promise((resolve) => flush(resolve));
  }
}
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  watchSilentAnswers(() => undefined);
  jest.useRealTimers();
});

test('an answer that waits behind the old connection gets its 15 s anew, and is asked about then', async () => {
  const begun = Date.now();
  const silent = [];
  watchSilentAnswers((id) => silent.push([id, Date.now() - begun]));
  const end = beginLinkTransfer('slow', 60_000);
  await advance(10_000);
  noteOldProgress('slow');
  await advance(14_000);
  expect(silent).toEqual([]);
  await advance(2_000);
  expect(silent).toEqual([['slow', 25_000]]);
  end(false);
});

test('a check that waits for the connection in use does not take it for an answer', async () => {
  const end = beginLinkTransfer('dying', 60_000);
  const since = Date.now();
  let told = 0;
  const stop = onLinkProgress('dying', () => (told += 1));
  let says = null;
  void waitForLinkProgressOrIdle('dying', since).then((answer) => (says = answer));
  await advance(5_000);
  noteOldProgress('dying');
  await advance(14_000);
  expect([says, told, linkProgressAt('dying')]).toEqual([null, 0, 0]);
  await advance(3_000);
  expect(says).toBe('silent');
  stop();
  end(false);
});
