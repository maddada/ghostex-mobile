import { crewOrder, forgetCrewOrders, holdWorkerOrder, placeIn, type WorkerFacts } from './workerOrder';

declare const describe: (name: string, body: () => void) => void;
declare const beforeEach: (body: () => void) => void;
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => {
  toBe(expected: unknown): void;
  toEqual(expected: unknown): void;
  toHaveLength(expected: number): void;
};

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;

function worker(minutesAgo: number, over: Partial<WorkerFacts> = {}): WorkerFacts {
  const atMs = NOW - minutesAgo * MINUTE;
  return { works: false, active: false, held: false, recent: true, atMs, createdMs: atMs - MINUTE, ...over };
}
const working = { works: true, active: true };
const crew = (count: number, busy = 0) =>
  new Map(Array.from({ length: count }, (_, at) => [`w${at}`, worker(at + 1, at < busy ? working : {})]));
const drawn = (workers: Map<string, WorkerFacts>, nowMs = NOW): string[] => {
  const order = crewOrder('lead', workers, nowMs);
  return [...workers.keys()].filter((id) => order.listed.has(id)).sort((a, b) => placeIn(order, a) - placeIn(order, b));
};

describe("an unfolded coordinator's workers", () => {
  beforeEach(() => {
    forgetCrewOrders();
    holdWorkerOrder('finger', false);
  });

  test('the ten newest, or every active one when more are', () => {
    expect(drawn(crew(30))).toEqual(Array.from({ length: 10 }, (_, at) => `w${at}`));
    forgetCrewOrders();
    expect(drawn(crew(30, 14))).toHaveLength(14);
  });

  test('nothing moves before the minute is over, nor under a finger', () => {
    const workers = crew(30);
    const before = drawn(workers);
    workers.set('w20', worker(0, working));
    expect(drawn(workers, NOW + 30_000)).toEqual(before);
    holdWorkerOrder('finger', true);
    expect(drawn(workers, NOW + 2 * MINUTE)).toEqual(before);
    holdWorkerOrder('finger', false);
    expect(drawn(workers, NOW + 2 * MINUTE)[0]).toBe('w20');
  });

  test('one that asks the user and a new one show at once', () => {
    const workers = crew(30);
    const before = drawn(workers);
    workers.set('w20', worker(21, { active: true, held: true }));
    workers.set('fresh', { ...worker(0, working), createdMs: NOW + 5_000 });
    expect(drawn(workers, NOW + 6_000)).toEqual(['fresh', ...before, 'w20']);
  });

  test('workers the sort did not see keep one place at the end', () => {
    const workers = crew(12);
    drawn(workers);
    workers.set('back-a', worker(9, working));
    workers.set('back-b', worker(5));
    expect(drawn(workers, NOW + 6_000).slice(-1)).toEqual(['back-a']);
    const places = () => {
      const order = crewOrder('lead', workers, NOW + 7_000);
      return [placeIn(order, 'w11'), placeIn(order, 'back-b'), placeIn(order, 'back-a')];
    };
    const before = places();
    expect(before).toEqual([...before].sort((left, right) => left - right));
    workers.set('back-a', worker(0, working));
    expect(places()).toEqual(before);
  });
});
