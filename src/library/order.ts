/**
 * The files of every computer in one order, group after group, as they are loaded. Only the first group that is not
 * whole yet loads more, so nothing slides in above what the reader has seen.
 *
 * SEE-ALSO: apps/desktop/src/app/native_library/groups.rs in the main repo (the desktop's page).
 */

import type { LibraryAnswer, LibraryCount, LibraryGroup, LibraryItem, LibrarySort, NoLibrary } from './api';

export type ListedItem = LibraryItem & { machineId: string };

export type Computer = {
  machineId: string;
  answer: LibraryAnswer | null;
  /** Why its files, or the rest of them, are not in the list. */
  missing: NoLibrary | 'silent' | null;
  /** The files read so far, by group, each from its group's start. */
  read: Readonly<Record<string, readonly LibraryItem[]>>;
};

export type Section = { key: string; count: number; items: readonly ListedItem[]; whole: boolean };

/** A computer's first answer: its files come group after group, so each group's count says which are its. */
export function withFirst(machineId: string, answer: LibraryAnswer): Computer {
  const read: Record<string, readonly LibraryItem[]> = {};
  let at = 0;
  for (const { key, count } of answer.groups) {
    read[key] = answer.items.slice(at, at + count);
    at += count;
  }
  return { machineId, answer, missing: null, read };
}

/** A computer with the next files of `key`; null when it did not answer. */
export function withPart(computer: Computer, key: string, part: readonly LibraryItem[] | null): Computer {
  if (part === null) return { ...computer, missing: 'silent' };
  const before = computer.read[key] ?? [];
  const known = new Set(before.map((item) => item.id));
  const added = part.filter((item) => !known.has(item.id));
  if (added.length > 0) return { ...computer, read: { ...computer.read, [key]: [...before, ...added] } };
  // Nothing new came: there is no more, whatever the count says.
  const answer = computer.answer;
  if (answer === null) return computer;
  const groups = answer.groups.map((group) => (group.key === key ? { ...group, count: before.length } : group));
  return { ...computer, answer: { ...answer, groups } };
}

/** Whether `computer` has more files of the group `key` than were read. One that went silent holds nothing back. */
export function hasMore({ answer, missing, read }: Computer, key: string): boolean {
  if (answer === null || missing !== null) return false;
  const count = answer.groups.find((group) => group.key === key)?.count ?? 0;
  return (read[key]?.length ?? 0) < count;
}

/** The computers' groups or projects as one list: the same name is one entry. */
function together(lists: readonly (readonly LibraryCount[])[]): LibraryCount[] {
  const byKey = new Map<string, LibraryCount>();
  for (const { key, count, newest } of lists.flat()) {
    const same = byKey.get(key);
    byKey.set(key, { key, count: count + (same?.count ?? 0), newest: Math.max(newest, same?.newest ?? 0) });
  }
  return [...byKey.values()];
}

/** Every computer's projects, the one worked in last first. */
export function projectsOf(computers: readonly Computer[]): LibraryCount[] {
  return together(computers.map(({ answer }) => answer?.projects ?? [])).sort(
    (left, right) => right.newest - left.newest || left.key.localeCompare(right.key),
  );
}

function groupOrder(group: LibraryGroup, sort: LibrarySort): (left: LibraryCount, right: LibraryCount) => number {
  const byKey = (left: LibraryCount, right: LibraryCount) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0);
  switch (group) {
    case 'day':
      return sort === 'oldest' ? byKey : (left, right) => byKey(right, left);
    case 'project':
      return (left, right) => right.newest - left.newest || byKey(left, right);
    case 'kind':
      return (left, right) => right.count - left.count || byKey(left, right);
    case 'none':
      return byKey;
  }
}

/** The order the computers answer in (server/src/library/listing.rs), across them. */
function itemOrder(sort: LibrarySort): (left: ListedItem, right: ListedItem) => number {
  const same = (left: ListedItem, right: ListedItem) =>
    left.machineId === right.machineId ? 0 : left.machineId < right.machineId ? -1 : 1;
  const letters = (item: ListedItem) => item.name.toLowerCase();
  switch (sort) {
    case 'newest':
      return (left, right) => right.at - left.at || same(left, right);
    case 'oldest':
      return (left, right) => left.at - right.at || same(left, right);
    case 'size':
      return (left, right) => right.bytes - left.bytes || same(left, right);
    case 'name':
      return (left, right) =>
        (letters(left) < letters(right) ? -1 : letters(left) > letters(right) ? 1 : 0) || same(left, right);
  }
}

/** The list as far as it is read, up to the first group that is not whole. */
export function sectionsOf(computers: readonly Computer[], group: LibraryGroup, sort: LibrarySort): Section[] {
  const groups = together(computers.map(({ answer }) => answer?.groups ?? [])).sort(groupOrder(group, sort));
  const order = itemOrder(sort);
  const sections: Section[] = [];
  for (const { key, count } of groups) {
    const items = computers
      .flatMap(({ machineId, read }) => (read[key] ?? []).map((item) => ({ ...item, machineId })))
      .sort(order);
    const waiting = computers.filter((computer) => hasMore(computer, key));
    // A computer that has more answers only for what comes before its last file here.
    const [knownTo] = waiting
      .map(({ machineId, read }) => {
        const last = read[key]?.at(-1);
        return last === undefined ? null : { ...last, machineId };
      })
      .sort((left, right) => (left === null ? -1 : right === null ? 1 : order(left, right)));
    const known =
      knownTo === undefined ? items : knownTo === null ? [] : items.filter((item) => order(item, knownTo) <= 0);
    sections.push({ key, count, items: known, whole: waiting.length === 0 });
    if (waiting.length > 0) break;
  }
  return sections;
}
