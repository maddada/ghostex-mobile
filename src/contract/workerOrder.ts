/**
 * The order of an unfolded coordinator's workers and which of them it lists, for the project list
 * (coordinatorTree.ts) and the Unified list (unified/tree.ts).
 *
 * CDXC:Coordinators 2026-12-31 SEE-ALSO: the user's decision in packages/gx-core/src/sidebar_view/worker_order.rs
 * ("most recently active order but only do this resort once a minute and when they are expanded", "just show first 10
 * max, if there's more than 10 that are active show all the ones that are active"). Sorted when a coordinator unfolds
 * and by the first list build a minute later; the order is kept here in between, so no row moves. While a finger is on
 * the list or a menu is open the sort waits (`holdWorkerOrder`). Never saved.
 */

/** The workers an unfolded coordinator lists at most, unless more are active. */
export const LISTED_WORKERS = 10;
const RESORT_MS = 60_000;
/** A worker made this shortly before a sort that did not see it is a new one all the same. */
const NEW_SLACK_MS = 10_000;

/** What the sort reads about a worker with the threads under it. */
export type WorkerFacts = {
  works: boolean;
  /** Works, or waits for an answer. */
  active: boolean;
  /** Waits on the user, or is the thread they have open: listed at once. */
  held: boolean;
  recent: boolean;
  atMs: number;
  createdMs: number;
};

export type CrewOrder = { places: Map<string, number>; listed: Set<string>; sortedAtMs: number };

type WorkerOrderHold = 'finger' | 'menu' | 'listMenu';

const kept = new Map<string, CrewOrder>();
const holds = new Set<WorkerOrderHold>();

/** A finger is on the list, or a menu is open over it: nothing is sorted under it. */
export function holdWorkerOrder(by: WorkerOrderHold, on: boolean): void {
  if (on) holds.add(by);
  else holds.delete(by);
}

/** `facts` with those of a thread under it: they stay together, so its newest one counts. */
export function withThreadBelow(facts: WorkerFacts, below: WorkerFacts): WorkerFacts {
  return {
    works: facts.works || below.works,
    active: facts.active || below.active,
    held: facts.held || below.held,
    recent: facts.recent || below.recent,
    atMs: Math.max(facts.atMs, below.atMs),
    createdMs: facts.createdMs,
  };
}

function sort(workers: ReadonlyMap<string, WorkerFacts>, nowMs: number): CrewOrder {
  // One that works is active this moment. Another computer's clock can run ahead of this one's.
  const at = (facts: WorkerFacts): number => Math.min(facts.atMs, nowMs);
  const sorted = [...workers].sort(
    ([leftId, left], [rightId, right]) =>
      Number(right.works) - Number(left.works) || at(right) - at(left) || (leftId < rightId ? -1 : 1),
  );
  const listed = new Set(sorted.filter(([, facts]) => facts.active || facts.held).map(([id]) => id));
  for (const [id, facts] of sorted) {
    if (listed.size >= LISTED_WORKERS) break;
    if (facts.recent) listed.add(id);
  }
  return { places: new Map(sorted.map(([id], place) => [id, place])), listed, sortedAtMs: nowMs };
}

/** The order of the coordinator `key`'s workers now: the kept one with what cannot wait taken in, or a new sort. */
export function crewOrder(key: string, workers: ReadonlyMap<string, WorkerFacts>, nowMs: number): CrewOrder {
  const before = kept.get(key);
  if (before === undefined || (holds.size === 0 && Math.abs(nowMs - before.sortedAtMs) >= RESORT_MS)) {
    const fresh = sort(workers, nowMs);
    kept.set(key, fresh);
    return fresh;
  }
  const isNew = (id: string, facts: WorkerFacts): boolean =>
    !before.places.has(id) && facts.createdMs + NEW_SLACK_MS > before.sortedAtMs;
  const late = [...workers].filter(
    ([id, facts]) => !before.places.has(id) || (facts.held && !before.listed.has(id)),
  );
  if (late.length === 0) return before;
  const places = new Map(before.places);
  const listed = new Set(before.listed);
  // One started since the sort goes on top; one that is no new one (its computer came back, or it was handed over) to
  // the end, listed at once only when it is active. Of several the newest is the highest, in both places.
  const top = Math.min(0, ...places.values()) - late.length;
  const end = Math.max(0, ...places.values()) + 1;
  late.sort(([leftId, left], [rightId, right]) => right.atMs - left.atMs || (leftId < rightId ? -1 : 1));
  late.forEach(([id, facts], nth) => {
    const fresh = isNew(id, facts);
    if (fresh || facts.active || facts.held) listed.add(id);
    if (!places.has(id)) places.set(id, (fresh ? top : end) + nth);
  });
  const next = { places, listed, sortedAtMs: before.sortedAtMs };
  kept.set(key, next);
  return next;
}

/** A worker's place; a smaller one is drawn higher. */
export function placeIn(order: CrewOrder, id: string): number {
  return order.places.get(id) ?? Number.MAX_SAFE_INTEGER;
}

/** A folded coordinator keeps no order: unfolding sorts. */
export function forgetCrewOrder(key: string): void {
  kept.delete(key);
}

/** Another filter: the workers the last one left out have no place in the orders. */
export function forgetCrewOrders(): void {
  kept.clear();
}
