/** The Library of every computer that answers, read a part at a time as the list scrolls. */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { MachineRecord } from '../machines/store';
import { askLibrary, askLibraryPart, type LibraryCount, type LibraryQuestion } from './api';
import { hasMore, projectsOf, sectionsOf, withFirst, withPart, type Computer, type Section } from './order';

/** Between the last letter and the question. */
const TYPING_MS = 80;

export type Library = {
  /** What the list answers. While another question is on its way it is still the one before. */
  listed: LibraryQuestion | null;
  sections: readonly Section[];
  total: number;
  projects: readonly LibraryCount[];
  /** How many files the user took out of the list. */
  removed: number;
  visualBase: (machineId: string) => string;
  loading: boolean;
  /** Whether later files are still to come. */
  more: boolean;
  /** The computers whose files are not listed. */
  older: readonly string[];
  overSsh: readonly string[];
  silent: readonly string[];
  /** Chats and pages whose older files still come in. */
  left: number;
  /** Files without a copy, by computer. */
  waiting: readonly { machineId: string; count: number }[];
  loadMore: () => void;
  refresh: () => void;
};

/** The computers with the question they answered: their groups and their order are that question's. */
type Answered = { computers: readonly Computer[]; question: LibraryQuestion | null };

/** `question` is null until it is known what the user picked last time. */
export function useLibrary(machines: readonly MachineRecord[], question: LibraryQuestion | null): Library {
  const [{ computers, question: listed }, setAnswered] = useState<Answered>({ computers: [], question: null });
  const [projects, setProjects] = useState<readonly LibraryCount[]>([]);
  const [asking, setAsking] = useState(true);
  const [attempt, setAttempt] = useState(0);
  /** The newest question; an answer to one before it is dropped. */
  const asked = useRef(0);
  const waiting = useRef(true);
  const askingMore = useRef(false);
  /** The end of the list was reached while a question was on its way. */
  const wantsMore = useRef(false);
  const latest = useRef({ machines, computers });
  latest.current = { machines, computers };

  const ids = machines.map((machine) => machine.id).join('\n');
  useEffect(() => {
    if (question === null) return;
    const now = ++asked.current;
    askingMore.current = false;
    waiting.current = true;
    setAsking(true);
    const timer = setTimeout(() => {
      const answers = latest.current.machines.map(async (machine): Promise<Computer> => {
        const none = { machineId: machine.id, answer: null, read: {} };
        try {
          const answer = await askLibrary(machine, question);
          return typeof answer === 'string' ? { ...none, missing: answer } : withFirst(machine.id, answer);
        } catch {
          return { ...none, missing: 'silent' };
        }
      });
      void Promise.all(answers).then((found) => {
        if (now !== asked.current) return;
        waiting.current = false;
        setAnswered({ computers: found, question });
        setProjects(projectsOf(found));
        setAsking(false);
      });
    }, TYPING_MS);
    return () => clearTimeout(timer);
    // `machines` changes on every inventory poll; asked again only when the computers or the question change.
  }, [question, ids, attempt]);

  const sections = useMemo(
    () => (listed === null ? [] : sectionsOf(computers, listed.group, listed.sort)),
    [computers, listed],
  );
  const open = sections.find((section) => !section.whole)?.key;

  const loadMore = useCallback(() => {
    // The next answer has other groups or another order, so nothing more is read for this one.
    if (waiting.current || listed !== question) {
      wantsMore.current = true;
      return;
    }
    if (askingMore.current || open === undefined || listed === null) return;
    const now = asked.current;
    const { machines: known, computers: held } = latest.current;
    askingMore.current = true;
    const parts = held
      .filter((computer) => hasMore(computer, open))
      .map(async (computer): Promise<Computer> => {
        const machine = known.find((entry) => entry.id === computer.machineId);
        const part =
          machine === undefined
            ? null
            : await askLibraryPart(machine, listed, open, computer.read[open]?.length ?? 0).catch(() => null);
        return withPart(computer, open, part);
      });
    void Promise.all(parts).then((found) => {
      if (now !== asked.current) return;
      askingMore.current = false;
      const byId = new Map(found.map((computer) => [computer.machineId, computer]));
      setAnswered((before) => ({
        ...before,
        computers: before.computers.map((computer) => byId.get(computer.machineId) ?? computer),
      }));
    });
  }, [open, listed, question]);

  // The list scrolls only once it has something to show.
  const empty = sections.every((section) => section.items.length === 0);
  useEffect(() => {
    if (waiting.current || listed !== question || !(empty || wantsMore.current)) return;
    wantsMore.current = false;
    loadMore();
  }, [empty, loadMore, computers, listed, question]);

  const missing = (why: Computer['missing']): string[] =>
    computers.filter((computer) => computer.missing === why).map((computer) => computer.machineId);
  return {
    listed,
    sections,
    total: computers.reduce(
      (sum, { answer }) => sum + (answer?.groups ?? []).reduce((files, { count }) => files + count, 0),
      0,
    ),
    projects,
    removed: computers.reduce((sum, { answer }) => sum + (answer?.removed ?? 0), 0),
    visualBase: useCallback(
      (machineId) =>
        latest.current.computers.find((computer) => computer.machineId === machineId)?.answer?.visualBase ?? '',
      [],
    ),
    loading: asking || listed !== question,
    more: open !== undefined,
    older: missing('old'),
    overSsh: missing('ssh'),
    silent: missing('silent'),
    left: computers.reduce((sum, { answer }) => sum + (answer?.left ?? 0), 0),
    waiting: computers.flatMap(({ machineId, answer }) =>
      answer !== null && answer.waiting > 0 ? [{ machineId, count: answer.waiting }] : [],
    ),
    loadMore,
    refresh: useCallback(() => setAttempt((count) => count + 1), []),
  };
}
