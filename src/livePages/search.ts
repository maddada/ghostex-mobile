/**
 * Asks a computer for its Live pages (`/api/searchLivePages`, server/src/page_search/ in the main repo): found by the
 * words on them, the user's typed answers and their videos, newest first without words. The search (src/search/) and
 * the Live pages screen both ask through here.
 */

import { sessionChatRpc } from '../chat/rust/transport';
import type { MachineRecord } from '../machines/store';

const TIMEOUT_MS = 8_000;

export type Only = 'yes' | 'no' | null;

export type LivePagesQuestion = {
  query: string;
  limit: number;
  offset?: number;
  projectId?: string;
  answered?: Only;
  starred?: Only;
  video?: boolean;
};

export type LivePage = {
  id: string;
  title: string;
  at: number;
  project: string;
  answered: boolean;
  waiting: boolean;
  starred: boolean;
  video: boolean;
  /** How well it matches; every computer scores alike, 0 without words. */
  score: number;
  /** The words it was found by when they are not in its title, and whether they are the user's own. */
  snippet: string;
  fromAnswers: boolean;
};

export type LivePagesProject = { id: string; name: string; count: number };

export type LivePagesAnswer = {
  pages: LivePage[];
  /** How many there are in all. */
  total: number;
  /** The projects with Live pages; a picked one does not narrow them. */
  projects: LivePagesProject[];
  /** The words the pages were found by, folded: related ones and a corrected one too. */
  terms: string[];
  /** Pages read so far and in all, while the computer still reads them. */
  building: { checked: number; total: number } | null;
  /** Whether some pages may be missing, because it still reads them. */
  partial: boolean;
  visualBase: string;
};

const NO_OBJECT: Readonly<Record<string, unknown>> = {};

function objectOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : NO_OBJECT;
}
const word = (value: unknown): string => (typeof value === 'string' ? value : '');
const count = (value: unknown): number => (typeof value === 'number' ? value : 0);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function pageOf(entry: unknown): LivePage[] {
  const row = objectOf(entry);
  const id = word(row.id);
  if (id.length === 0) return [];
  const at = Date.parse(word(row.createdAt));
  return [
    {
      id,
      title: word(row.title),
      at: Number.isNaN(at) ? 0 : at,
      project: word(row.project),
      answered: row.answered === true,
      waiting: row.waiting === true,
      starred: row.starred === true,
      video: row.video === true,
      score: count(row.score),
      snippet: word(row.snippet),
      fromAnswers: row.from === 'answers',
    },
  ];
}

/** Why a computer has no answer: its Ghostex is older than this search, or the phone reaches it only over SSH. */
export type NoPageSearch = 'old' | 'ssh';

/** What a Ghostex from before this search says to its call. */
const OLD_CODES: readonly (string | null)[] = ['notFound', 'unknownEndpoint', 'methodNotAllowed', 'unsupportedOperation'];

/** Throws when the computer does not answer, or cannot look through its pages now. */
export async function askLivePages(
  machine: MachineRecord,
  { query, limit, offset, projectId, answered, starred, video }: LivePagesQuestion,
): Promise<LivePagesAnswer | NoPageSearch> {
  const params = {
    query,
    limit,
    ...(offset === undefined ? {} : { offset }),
    ...(projectId === undefined ? {} : { projectId }),
    ...(answered == null ? {} : { answered }),
    ...(starred == null ? {} : { starred }),
    ...(video === true ? { video: 'yes' } : {}),
  };
  const answer = await sessionChatRpc(machine, 'searchLivePages', params, TIMEOUT_MS);
  if (answer.error !== null) {
    // The SSH bridge does not take this call: the answer says which pages are starred, which agents may not read.
    if (answer.error.code === 'unsupportedClient') return 'ssh';
    if (OLD_CODES.includes(answer.error.code ?? null)) return 'old';
    throw new Error(answer.error.message);
  }
  const result = objectOf(answer.result);
  const index = objectOf(result.index);
  return {
    pages: list(result.pages).flatMap(pageOf),
    total: count(result.total),
    projects: list(result.projects).flatMap((entry) => {
      const row = objectOf(entry);
      return word(row.id).length === 0 ? [] : [{ id: word(row.id), name: word(row.name), count: count(row.count) }];
    }),
    terms: list(result.terms).filter((term): term is string => typeof term === 'string'),
    building:
      index.ready === false && count(index.total) > 0
        ? { checked: count(index.checked), total: count(index.total) }
        : null,
    partial: index.ready === false,
    visualBase: word(result.visualBase),
  };
}
