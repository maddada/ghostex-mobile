declare const describe: (name: string, body: () => void) => void;
declare const test: (name: string, body: () => Promise<void>) => void;
declare const expect: (value: unknown) => {
  toBe(expected: unknown): void;
  toEqual(expected: unknown): void;
  toMatchObject(expected: object): void;
};

import { RelayFailure, type FeedbackRequest } from './feedbackRelay';
import { createOutbox, type WaitingReport } from './outbox';

const request = { title: 'Sidebar freezes', body: 'It stops.' } as FeedbackRequest;
const issue = { issueNumber: 42, issueUrl: 'https://github.com/maddada/Ghostex/issues/42' };
const full = () => new RelayFailure('full', { kind: 'after', seconds: 3600, hold: 'day' });
const lost = () => new RelayFailure('lost', { kind: 'unsure' });
const refused = () => new RelayFailure('no', { kind: 'never' });
const HOUR = 3_600_000;

type Answer = typeof issue | Error;

/** The phone's storage, which outlives an outbox, and a relay that answers each post with the next of `answers`. */
function phone(...answers: (Answer | Promise<Answer>)[]) {
  const world = {
    list: [] as WaitingReport[],
    time: 1_000_000,
    requests: new Map<string, FeedbackRequest>(),
    posts: [] as { id: string; title: string; retry: boolean }[],
    /** What fails right now. */
    broken: { list: false, removing: false },
    beforeListWrite: async (): Promise<void> => undefined,
    open: () =>
      createOutbox({
        readList: async () => world.list,
        writeList: async (next) => {
          await world.beforeListWrite();
          if (world.broken.list) throw new Error('disk full');
          world.list = next;
        },
        writeRequest: async (id, value) => void world.requests.set(id, value),
        readRequest: async (id) => {
          const found = world.requests.get(id);
          if (found === undefined) throw new Error('gone');
          return found;
        },
        removeRequest: async (id) => {
          if (world.broken.removing) throw new Error('disk error');
          world.requests.delete(id);
        },
        requestIds: async () => [...world.requests.keys()],
        post: async ({ title }, id, retry) => {
          world.posts.push({ id, title, retry });
          const answer = await (answers.shift() ?? lost());
          if (answer instanceof Error) throw answer;
          return answer;
        },
        newId: () => `id-${++ids}`,
        now: () => world.time,
        random: () => 0,
        onChange: () => undefined,
      }),
  };
  let ids = 0;
  return world;
}

const states = (reports: WaitingReport[]) => reports.map((report) => report.state.is);

describe('the reports a phone still has to send', () => {
  test('a full day keeps the report, and it goes out later with the same id, also after a restart', async () => {
    const it = phone(full(), issue);
    expect((await it.open().send(request)).kind).toBe('waiting');
    const restarted = it.open();
    expect(await restarted.sweep()).toEqual([]);
    it.time += HOUR;
    expect(states(await restarted.sweep())).toEqual(['sent']);
    expect(await restarted.sweep()).toEqual([]);
    expect(it.posts.map(({ id, retry }) => [id, retry])).toEqual([
      ['id-1', false],
      ['id-1', false],
    ]);
    expect(it.requests.size).toBe(0);
  });

  test('a lost answer and an app closed during a try both count as one that may have arrived', async () => {
    const it = phone(lost(), lost(), issue);
    await it.open().send(request);
    it.time += HOUR;
    await it.open().sweep();
    it.list = it.list.map((report) => ({ ...report, state: { is: 'sending', at: it.time, unsure: null } }));
    await it.open().sweep();
    expect(it.posts.map(({ id, retry }) => [id, retry])).toEqual([
      ['id-1', false],
      ['id-1', true],
      ['id-1', true],
    ]);
  });

  test('a report cancelled while the sweep posts an earlier one is never posted', async () => {
    let answerA: (answer: Answer) => void = () => undefined;
    const it = phone(full(), full(), new Promise<Answer>((resolve) => (answerA = resolve)), issue);
    const outbox = it.open();
    await outbox.send({ ...request, title: 'A' });
    await outbox.send({ ...request, title: 'B' });
    it.time += HOUR;
    const sweep = outbox.sweep();
    while (it.posts.length < 3) await Promise.resolve();
    // The list is written slowly, so the sweep goes on while the cancel still runs.
    let write: () => void = () => undefined;
    it.beforeListWrite = () => new Promise((resolve) => (write = resolve));
    const cancelled = outbox.cancel('id-2');
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
    it.beforeListWrite = async () => undefined;
    answerA(issue);
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
    write();
    expect(await cancelled).toMatchObject({ kind: 'cancelled', request: { title: 'B' }, mayBePosted: false });
    await sweep;
    it.time += HOUR;
    await outbox.sweep();
    expect(it.posts.map(({ title }) => title)).toEqual(['A', 'B', 'A']);
    expect(it.list.map((report) => report.title)).toEqual(['A']);
  });

  test('a cancel the storage did not take says so, and the report still waits', async () => {
    const it = phone(full(), issue);
    const outbox = it.open();
    await outbox.send(request);
    it.broken.removing = true;
    expect(await outbox.cancel('id-1').catch((error: Error) => error.message)).toEqual('disk error');
    it.broken.removing = false;
    it.time += HOUR;
    expect(states(await outbox.sweep())).toEqual(['sent']);
  });

  test('a storage error after the post does not hide that it was posted', async () => {
    let answer: (answer: Answer) => void = () => undefined;
    const it = phone(new Promise<Answer>((resolve) => (answer = resolve)));
    const sending = it.open().send(request);
    while (it.posts.length < 1) await Promise.resolve();
    it.broken = { list: true, removing: true };
    answer(issue);
    expect(await sending).toEqual({ kind: 'sent', issue });
  });

  test('a report the phone could not write down is tried once and never again by itself', async () => {
    const it = phone(full(), issue);
    const outbox = it.open();
    it.broken.list = true;
    expect(await outbox.send(request)).toEqual({ kind: 'notKept', message: 'full', mayBePosted: false });
    it.broken.list = false;
    expect((await outbox.send(request)).kind).toBe('sent');
    it.time += HOUR;
    await outbox.sweep();
    expect(it.posts.map(({ id }) => id)).toEqual(['id-1', 'id-2']);
    expect(it.requests.size).toBe(0);
  });

  test('a report refused after a lost answer is tried a few times, further and further apart, then stops', async () => {
    const it = phone(lost(), ...Array.from({ length: 50 }, refused));
    const outbox = it.open();
    await outbox.send(request);
    const start = it.time;
    const at: number[] = [];
    for (let minute = 1; minute <= 24 * 60; minute++) {
      it.time = start + minute * 60_000;
      const before = it.posts.length;
      await outbox.sweep();
      if (it.posts.length > before) at.push(minute);
    }
    expect(at).toEqual([4, 12, 28, 60]);
    expect(it.list[0]?.state).toEqual({ is: 'refused', why: { kind: 'gaveUp' }, mayBePosted: true });
    expect(await outbox.nextDue()).toBe(null);
  });

  test('a report whose text is gone stops at once', async () => {
    const it = phone(full());
    const outbox = it.open();
    await outbox.send(request);
    it.time += HOUR;
    it.requests.clear();
    expect(states(await outbox.sweep())).toEqual(['refused']);
    expect(await outbox.nextDue()).toBe(null);
    expect(it.posts.length).toBe(1);
  });

  test('cancelling a report that went out meanwhile answers its issue, and one that is gone is not called unsent', async () => {
    const it = phone(full(), issue);
    const outbox = it.open();
    await outbox.send(request);
    it.time += HOUR;
    await outbox.sweep();
    expect(await outbox.cancel('id-1')).toEqual({ kind: 'sent', issue });
    expect(states(it.list)).toEqual(['sent']);
    await outbox.dismiss('id-1');
    expect(it.list).toEqual([]);
    expect(await outbox.cancel('id-1')).toEqual({ kind: 'gone' });
  });

  test('clearing a sent report leaves one that waits alone', async () => {
    const it = phone(full());
    const outbox = it.open();
    await outbox.send(request);
    await outbox.dismiss('id-1');
    expect(states(it.list)).toEqual(['waiting']);
  });

  test('cancelling a report that may be posted says so', async () => {
    const it = phone(lost());
    const outbox = it.open();
    await outbox.send(request);
    expect(await outbox.cancel('id-1')).toMatchObject({ kind: 'cancelled', mayBePosted: true });
  });

  test('a report that may be posted is not sent again once the relay may have forgotten its id', async () => {
    const it = phone(lost(), issue);
    await it.open().send(request);
    it.time += 26 * 24 * HOUR;
    const outbox = it.open();
    expect(states(await outbox.sweep())).toEqual(['refused']);
    expect(it.posts.length).toBe(1);
  });

  test('a text left behind by a closed app is removed, and a refused one is said and not kept', async () => {
    const it = phone(refused());
    it.requests.set('left', request);
    const outbox = it.open();
    await outbox.sweep();
    expect(it.requests.size).toBe(0);
    expect(await outbox.send(request)).toEqual({ kind: 'refused', message: 'no' });
    expect(it.list).toEqual([]);
    expect(it.requests.size).toBe(0);
  });
});
