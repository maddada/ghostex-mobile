/**
 * The Live pages of every computer that answers, as the Live pages screen lists them: found by words and filters, a
 * part at a time as the list scrolls, and in one order over the computers.
 *
 * SEE-ALSO: apps/desktop/src/app/native_live_pages/model.rs in the main repo, the desktop's page with the same rules.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { MachineRecord } from '../machines/store';
import { askLivePages, type LivePage, type LivePagesAnswer, type NoPageSearch, type Only } from './search';

/** Asked of a computer at a time. */
const PART = 40;
/** Between the last letter and the question. */
const TYPING_MS = 80;

/** One project of the filter: the same name on several computers is one row. */
export type ProjectChoice = { name: string; ids: Readonly<Record<string, string>>; count: number };

export type LivePagesFilter = {
  query: string;
  project: ProjectChoice | null;
  answered: Only;
  starred: Only;
  video: boolean;
};

export type ListedPage = LivePage & { machineId: string; url: string };

/** Why a computer's pages, or the rest of them, are not in the list. */
type Missing = NoPageSearch | 'silent';

type Computer = {
  machineId: string;
  pages: LivePage[];
  answer: LivePagesAnswer | null;
  missing: Missing | null;
};

/** A computer that went silent holds the others' pages back no longer. */
const hasMore = ({ pages, answer, missing }: Computer): boolean =>
  answer !== null && missing === null && pages.length < answer.total;

const inOrder = (left: LivePage, right: LivePage): number => right.score - left.score || right.at - left.at;

/**
 * The computers' pages in one order. A computer that has more only answers for what comes before its last page here, so
 * nothing slides in above what the reader has seen.
 */
export function inOneOrder(computers: readonly Computer[]): ListedPage[] {
  const pages = computers
    .flatMap(({ machineId, pages: found, answer }) =>
      found.map((page) => ({ ...page, machineId, url: `${answer?.visualBase ?? ''}${page.id}` })),
    )
    .sort(inOrder);
  const [knownTo] = computers
    .filter(hasMore)
    .flatMap((computer) => computer.pages.slice(-1))
    .sort(inOrder);
  return knownTo === undefined ? pages : pages.filter((page) => inOrder(page, knownTo) <= 0);
}

/** A computer with the next part of its pages. Without one it keeps its pages and their count, and says why. */
export function withPart(computer: Computer, part: LivePagesAnswer | Missing): Computer {
  if (typeof part === 'string') return { ...computer, missing: part };
  const seen = new Set(computer.pages.map((page) => page.id));
  const added = part.pages.filter((page) => !seen.has(page.id));
  const pages = [...computer.pages, ...added];
  // Nothing new came: there is no more, whatever the total says.
  return { ...computer, pages, answer: added.length === 0 ? { ...part, total: pages.length } : part };
}

/** Every computer's projects with pages, the ones with the most first. */
export function projectChoices(computers: readonly Pick<Computer, 'machineId' | 'answer'>[]): ProjectChoice[] {
  const choices: { name: string; ids: Record<string, string>; count: number }[] = [];
  for (const { machineId, answer } of computers) {
    for (const { id, name, count } of answer?.projects ?? []) {
      // Two projects of one computer that share a name stay two rows.
      const same = choices.find(
        (choice) => choice.name.toLowerCase() === name.toLowerCase() && choice.ids[machineId] === undefined,
      );
      if (same === undefined) choices.push({ name, ids: { [machineId]: id }, count });
      else {
        same.ids[machineId] = id;
        same.count += count;
      }
    }
  }
  return choices.sort((left, right) => right.count - left.count || left.name.localeCompare(right.name));
}

export type LivePages = {
  pages: readonly ListedPage[];
  total: number;
  projects: readonly ProjectChoice[];
  /** The words the pages were found by, folded. */
  terms: readonly string[];
  loading: boolean;
  /** Whether later pages are still to come. */
  more: boolean;
  /** The computers whose pages are not listed. */
  older: readonly string[];
  overSsh: readonly string[];
  silent: readonly string[];
  /** Pages read so far, while a computer still reads them. */
  building: { checked: number; total: number } | null;
  loadMore: () => void;
  refresh: () => void;
};

export function useLivePages(machines: readonly MachineRecord[], filter: LivePagesFilter): LivePages {
  const [computers, setComputers] = useState<readonly Computer[]>([]);
  const [projects, setProjects] = useState<readonly ProjectChoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  /** The newest question; an answer to one before it is dropped. */
  const question = useRef(0);
  const askingMore = useRef(false);
  const latest = useRef({ machines, computers });
  latest.current = { machines, computers };

  const { query, project, answered, starred, video } = filter;
  const ask = useCallback(
    (machine: MachineRecord, offset: number) =>
      askLivePages(machine, {
        query,
        limit: PART,
        offset,
        answered,
        starred,
        video,
        ...(project === null ? {} : { projectId: project.ids[machine.id] ?? '' }),
      }),
    [query, project, answered, starred, video],
  );

  const ids = machines.map((machine) => machine.id).join('\n');
  useEffect(() => {
    const now = ++question.current;
    askingMore.current = false;
    setLoading(true);
    const timer = setTimeout(() => {
      // With a project picked, only the computers that have it.
      const asked = latest.current.machines.filter(
        (machine) => project === null || project.ids[machine.id] !== undefined,
      );
      if (asked.length === 0) {
        if (now !== question.current) return;
        setComputers([]);
        if (project === null) setProjects([]);
        setLoading(false);
        return;
      }
      // Show each computer's pages as soon as it answers instead of holding the whole screen
      // blank behind a single sleeping or slow computer.
      const settled: (Computer | null)[] = asked.map(() => null);
      let remaining = asked.length;
      let hasAppliedFirst = false;
      for (const [index, machine] of asked.entries()) {
        void (async (): Promise<Computer> => {
          const none = { machineId: machine.id, pages: [], answer: null };
          try {
            const answer = await ask(machine, 0);
            return typeof answer === 'string'
              ? { ...none, missing: answer }
              : { machineId: machine.id, pages: answer.pages, answer, missing: null };
          } catch {
            return { ...none, missing: 'silent' };
          }
        })().then((result) => {
          if (now !== question.current) return;
          settled[index] = result;
          remaining -= 1;
          const present = settled.filter((entry): entry is Computer => entry !== null);
          if (!hasAppliedFirst) {
            hasAppliedFirst = true;
            setComputers(present);
          } else {
            // Merge into existing state so a slow computer answering later does not overwrite
            // extra pages already fetched via `loadMore()` for faster computers.
            setComputers((before) => {
              const byId = new Map(before.map((entry) => [entry.machineId, entry]));
              return present.map((entry) =>
                entry.machineId === result.machineId ? result : (byId.get(entry.machineId) ?? entry),
              );
            });
          }
          // The list of projects stays whole while one of them is picked.
          if (project === null) setProjects(projectChoices(present));
          if (remaining === 0 || present.some((entry) => entry.pages.length > 0)) {
            setLoading(false);
          }
        });
      }
    }, TYPING_MS);
    return () => clearTimeout(timer);
    // `machines` changes on every inventory poll; asked again only when the computers or the question change.
  }, [ask, ids, attempt, project]);

  const loadMore = useCallback(() => {
    if (askingMore.current) return;
    const now = question.current;
    const { machines: known, computers: held } = latest.current;
    const wanted = held.filter(hasMore);
    if (wanted.length === 0) return;
    askingMore.current = true;
    const parts = wanted.map(async (computer): Promise<Computer> => {
      const machine = known.find((entry) => entry.id === computer.machineId);
      const part =
        machine === undefined ? 'silent' : await ask(machine, computer.pages.length).catch(() => 'silent' as const);
      return withPart(computer, part);
    });
    void Promise.all(parts).then((found) => {
      if (now !== question.current) return;
      askingMore.current = false;
      const byId = new Map(found.map((computer) => [computer.machineId, computer]));
      setComputers((before) => before.map((computer) => byId.get(computer.machineId) ?? computer));
    });
  }, [ask]);

  const pages = useMemo(() => inOneOrder(computers), [computers]);
  const missing = (why: Missing): string[] =>
    computers.filter((computer) => computer.missing === why).map((computer) => computer.machineId);
  return {
    pages,
    total: computers.reduce((sum, { answer }) => sum + (answer?.total ?? 0), 0),
    projects,
    terms: useMemo(() => [...new Set(computers.flatMap(({ answer }) => answer?.terms ?? []))], [computers]),
    loading,
    more: computers.some(hasMore),
    older: missing('old'),
    overSsh: missing('ssh'),
    silent: missing('silent'),
    building: computers.reduce<LivePages['building']>((sum, { answer }) => {
      const count = answer?.building;
      if (count == null) return sum;
      return { checked: (sum?.checked ?? 0) + count.checked, total: (sum?.total ?? 0) + count.total };
    }, null),
    loadMore,
    refresh: useCallback(() => setAttempt((count) => count + 1), []),
  };
}
