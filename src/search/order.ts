/**
 * Which rows of each group show, and in what order, while answers are still coming in.
 *
 * Typing or picking another kind starts the list over, best match first. After that a row on screen keeps its place: a
 * slower computer's rows go under the ones of their group that are there. Once the list has been touched nothing on
 * screen moves at all, and rows that arrive later get a place of their own at the end, so a tap always lands on the
 * row under the finger. Exact session IDs can take the lead once every finger is off the list and it rests.
 */

import type { GroupKey, SearchGroup } from './groups';
import type { SearchKind } from './kinds';
import type { SearchRow } from './rows';

export type ShownGroup = {
  key: string;
  /** The group it is, also for the part whose rows came late. */
  group: GroupKey;
  heading: string;
  /** The kind that lists all of it; null when the rest opens in place. */
  kind: SearchKind | null;
  /** How many more it has than it shows. */
  more: number;
  rows: SearchRow[];
};

/** A stretch of the list: some rows of one group, by their keys. */
type Part = { group: GroupKey; late: boolean; keys: string[] };

export type Fingers = readonly { identifier: number }[];

const LATE = '\u001flate';

export class SearchOrder {
  private scope = '';
  /** What later answers must not move. */
  private held: Part[] = [];
  /** What is on screen. */
  private last: Part[] = [];
  private touched = false;
  private shortIds = true;
  private fingers: Fingers = [];
  private moving: 'drag' | 'glide' | null = null;
  /** Something changes place once nothing holds the list. */
  waiting = false;

  get holding(): boolean {
    return this.fingers.length > 0 || this.moving !== null;
  }

  /** The list was touched or scrolled. */
  touch(fingers: Fingers = [{ identifier: 0 }]): void {
    // A missing end of an older movement is made up for here.
    if (this.moving === 'glide' || this.fingers.length === 0) this.moving = null;
    this.fingers = [...this.fingers, ...fingers];
    this.keep();
  }

  private keep(): void {
    if (this.touched) return;
    this.touched = true;
    this.held = this.last;
  }

  release(down: Fingers = []): void {
    this.fingers = this.fingers.filter((own) => down.some((finger) => finger.identifier === own.identifier));
  }

  /** `from` lets the late end of a glide pass when a new drag has begun. */
  move(to: 'drag' | 'glide' | null, from = this.moving): void {
    if (this.moving === from) this.moving = to;
  }

  /** `groups` as they show now; `scope` is the words and kind they are for. */
  arrange(scope: string, groups: readonly SearchGroup[], shortIds = true): ShownGroup[] {
    const fresh = scope !== this.scope;
    if (fresh) this.moving = null;
    const holding = this.holding;
    const chats = groups.find((group) => group.key === 'chats');
    const exact = chats?.exactIds;
    if (fresh) {
      this.scope = scope;
      this.held = [];
      this.touched = false;
    } else if (holding && (shortIds || this.shortIds)) this.keep();
    if (fresh || !holding) this.shortIds = shortIds;
    const placed = this.touched ? this.placedAfterTouch(groups) : this.placedInGroups(groups);
    const first = placed.find((part) => part.group === 'chats' && part.keys.length > 0);
    if (first && chats && exact && (fresh || !holding)) {
      // Only the matches move. Keep their visible order, then add any hidden by a full group.
      const hits = new Set<string>();
      for (const part of placed) {
        if (part.group !== 'chats') continue;
        for (const key of part.keys) if (exact.has(key)) hits.add(key);
        part.keys = part.keys.filter((key) => !exact.has(key));
      }
      for (const key of exact) hits.add(key);
      first.keys.unshift(...hits);
      if (!this.touched) first.keys.splice(chats.cap);
    }
    const lead = first?.keys.slice(0, exact?.size);
    this.waiting =
      shortIds !== this.shortIds || (exact !== undefined && [...exact].some((key) => !lead?.includes(key)));
    const settled = new Set(groups.filter((group) => group.settled).map((group) => group.key));
    // The rows an older answer still stands for may change place once the first answer is there.
    this.last = placed;
    this.held = placed.filter((part) => this.touched || settled.has(part.group));
    return this.shown(placed, groups);
  }

  private keysOf(group: GroupKey): string[] {
    return this.held.flatMap((part) => (part.group === group ? part.keys : []));
  }

  private placedInGroups(groups: readonly SearchGroup[]): Part[] {
    return groups.map((group) => {
      const there = new Set(group.found.map((found) => found.key));
      const kept = this.keysOf(group.key).filter((key) => there.has(key));
      const known = new Set(kept);
      const rest = group.found.filter((found) => !known.has(found.key)).map((found) => found.key);
      return { group: group.key, late: false, keys: [...kept, ...rest].slice(0, Math.max(group.cap, kept.length)) };
    });
  }

  private placedAfterTouch(groups: readonly SearchGroup[]): Part[] {
    const there = new Set(groups.flatMap((group) => group.found.map((found) => found.key)));
    const placed = this.held.map((part) => ({ ...part, keys: part.keys.filter((key) => there.has(key)) }));
    const known = new Set(placed.flatMap((part) => part.keys));
    for (const group of groups) {
      let room = group.exactIds && this.holding ? group.cap - this.keysOf(group.key).length : group.cap;
      const late = group.found
        .slice(0, group.cap)
        .map((found) => found.key)
        .filter((key) => !known.has(key) && (!group.exactIds?.has(key) || room-- > 0));
      const last = placed[placed.length - 1];
      if (last?.group === group.key) last.keys.push(...late);
      else if (late.length > 0) {
        placed.push({ group: group.key, late: placed.some((part) => part.group === group.key), keys: late });
      }
    }
    return placed;
  }

  private shown(placed: Part[], groups: readonly SearchGroup[]): ShownGroup[] {
    const byKey = new Map(groups.map((group) => [group.key, group]));
    const shownOf = new Map<string, number>();
    for (const part of placed) shownOf.set(part.group, (shownOf.get(part.group) ?? 0) + part.keys.length);
    return placed.flatMap((part) => {
      const group = byKey.get(part.group);
      if (group === undefined || part.keys.length === 0) return [];
      const makers = new Map(group.found.map((found) => [found.key, found.row]));
      return [
        {
          key: part.late ? `${part.group}${LATE}` : part.group,
          group: part.group,
          heading: group.heading,
          kind: group.kind,
          more: part.late ? 0 : Math.max(0, group.total - (shownOf.get(part.group) ?? 0)),
          rows: part.keys.map((key) => makers.get(key)!()),
        },
      ];
    });
  }
}
