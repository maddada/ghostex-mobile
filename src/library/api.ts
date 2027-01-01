/**
 * Asks a computer for its Library: the files its agents made for the user, as they lie in its Agents folder
 * (server/src/library/ in the main repo). A file itself is opened through the links that open a chat's files.
 */

import { sessionChatRpc, type RpcAnswer } from '../chat/rust/transport';
import type { MachineRecord } from '../machines/store';

const TIMEOUT_MS = 10_000;
const PICTURES_TIMEOUT_MS = 30_000;
/** Files the computer answers with at a time. */
export const PART = 120;

export const LIBRARY_KINDS = ['pictures', 'films', 'sounds', 'documents', 'livePages', 'otherFiles', 'workingFiles'] as const;
export type LibraryKind = (typeof LIBRARY_KINDS)[number];
export type LibraryGroup = 'day' | 'project' | 'kind' | 'none';
export type LibrarySort = 'newest' | 'oldest' | 'name' | 'size';

export type LibraryQuestion = {
  words: string;
  /** Null: every kind but working files. `removed`: what the user took out of the list, of every kind. */
  kind: LibraryKind | 'removed' | null;
  project: string | null;
  group: LibraryGroup;
  sort: LibrarySort;
};

export type LibraryItem = {
  id: number;
  path: string;
  /** Where it lies: in the Agents folder, in its project, or elsewhere until there is room for a copy. */
  place: 'folder' | 'project' | 'elsewhere';
  kind: LibraryKind;
  name: string;
  project: string;
  projectId: string | null;
  bytes: number;
  at: number;
  /** The file it was copied from. */
  origin: string | null;
  sessionId: string | null;
  chatTitle: string;
  /** The Live page it is a copy of, while that is still there. */
  pageId: string | null;
  mediaId: string | null;
  gone: boolean;
  /** The user took it out of the list. */
  removed: boolean;
};

export type LibraryCount = { key: string; count: number; newest: number };

export type LibraryAnswer = {
  groups: LibraryCount[];
  projects: LibraryCount[];
  /** How many files the user took out of the list. */
  removed: number;
  /** The first files, group after group. */
  items: LibraryItem[];
  visualBase: string;
  /** Chats and pages whose older files still come in. */
  left: number;
  /** Files without a copy, because the disk is too full. */
  waiting: number;
};

/** Why a computer has no answer: its Ghostex is older than the Library, or the phone reaches it only over SSH. */
export type NoLibrary = 'old' | 'ssh';

/** What a Ghostex from before the Library says to its calls. */
const OLD_CODES: readonly (string | null)[] = ['notFound', 'unknownEndpoint', 'methodNotAllowed', 'unsupportedOperation'];

const NO_OBJECT: Readonly<Record<string, unknown>> = {};

function objectOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : NO_OBJECT;
}
const word = (value: unknown): string => (typeof value === 'string' ? value : '');
const some = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);
const number = (value: unknown): number => (typeof value === 'number' ? value : 0);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export function itemOf(entry: unknown): LibraryItem[] {
  const row = objectOf(entry);
  if (typeof row.id !== 'number') return [];
  const kind = LIBRARY_KINDS.find((known) => known === row.kind) ?? 'otherFiles';
  return [
    {
      id: row.id,
      path: word(row.path),
      place: row.place === 'folder' || row.place === 'project' ? row.place : 'elsewhere',
      kind,
      name: word(row.name),
      project: word(row.project),
      projectId: some(row.projectId),
      bytes: number(row.bytes),
      at: number(row.createdMs),
      origin: some(row.origin),
      sessionId: some(row.sessionId),
      chatTitle: word(row.chatTitle),
      pageId: row.pageOpen === true ? some(row.pageId) : null,
      mediaId: some(row.mediaId),
      gone: row.gone === true,
      removed: row.removed === true,
    },
  ];
}

function countsOf(value: unknown, key: 'key' | 'name'): LibraryCount[] {
  return list(value).map((entry) => {
    const row = objectOf(entry);
    return { key: word(row[key]), count: number(row.count), newest: number(row.newestMs) };
  });
}

function paramsOf({ words, kind, project, group, sort }: LibraryQuestion): Record<string, unknown> {
  return {
    words,
    ...(kind === null ? {} : { kind }),
    ...(project === null ? {} : { projects: [project] }),
    group,
    sort: sort === 'newest' || sort === 'oldest' ? 'created' : sort,
    reverse: sort === 'oldest',
  };
}

function refusalOf(answer: RpcAnswer): NoLibrary | null {
  if (answer.error === null) return null;
  if (answer.error.code === 'unsupportedClient') return 'ssh';
  if (OLD_CODES.includes(answer.error.code ?? null)) return 'old';
  throw new Error(answer.error.message);
}

/** Throws when the computer does not answer. */
export async function askLibrary(machine: MachineRecord, question: LibraryQuestion): Promise<LibraryAnswer | NoLibrary> {
  const answer = await sessionChatRpc(machine, 'readLibrary', paramsOf(question), TIMEOUT_MS);
  const refusal = refusalOf(answer);
  if (refusal !== null) return refusal;
  const result = objectOf(answer.result);
  return {
    groups: countsOf(result.groups, 'key'),
    projects: countsOf(result.projects, 'name'),
    removed: number(objectOf(result.kinds).removed),
    items: list(result.items).flatMap(itemOf),
    visualBase: word(result.visualBase),
    left: objectOf(result.oldFiles).done === true ? 0 : number(objectOf(result.oldFiles).left),
    waiting: number(objectOf(result.waiting).count),
  };
}

/** The next files of one group. Throws when the computer does not answer. */
export async function askLibraryPart(
  machine: MachineRecord,
  question: LibraryQuestion,
  groupKey: string,
  offset: number,
): Promise<LibraryItem[]> {
  const params = { ...paramsOf(question), groupKey, offset, limit: PART };
  const answer = await sessionChatRpc(machine, 'readLibraryItems', params, TIMEOUT_MS);
  if (refusalOf(answer) !== null) return [];
  return list(objectOf(answer.result).items).flatMap(itemOf);
}

/** Small pictures as `data:` addresses, by file; a file without one is left out. */
export async function askLibraryPictures(machine: MachineRecord, ids: readonly number[]): Promise<Map<number, string>> {
  const answer = await sessionChatRpc(machine, 'readLibraryPictures', { ids }, PICTURES_TIMEOUT_MS);
  const pictures = new Map<number, string>();
  if (refusalOf(answer) !== null) return pictures;
  for (const [id, entry] of Object.entries(objectOf(objectOf(answer.result).pictures))) {
    const { mime, base64 } = objectOf(entry);
    if (word(base64).length > 0) pictures.set(Number(id), `data:${word(mime)};base64,${word(base64)}`);
  }
  return pictures;
}

/** Throws with the computer's reason when it does not. */
export async function renameLibraryItem(machine: MachineRecord, id: number, name: string): Promise<void> {
  const answer = await sessionChatRpc(machine, 'renameLibraryItem', { id, name }, TIMEOUT_MS);
  if (answer.error !== null) throw new Error(answer.error.message);
}

/** To the Trash; with `keepFile` it only leaves the list. Throws with the computer's reason when it does not. */
export async function deleteLibraryItem(machine: MachineRecord, id: number, keepFile: boolean): Promise<void> {
  const answer = await sessionChatRpc(machine, 'deleteLibraryItems', { ids: [id], keepFiles: keepFile }, TIMEOUT_MS);
  if (answer.error !== null) throw new Error(answer.error.message);
  const [problem] = Object.values(objectOf(objectOf(answer.result).problems));
  if (typeof problem === 'string') throw new Error(problem);
}

/** Lists a file again that was taken out. Throws with the computer's reason when it does not. */
export async function putBackLibraryItem(machine: MachineRecord, id: number): Promise<void> {
  const answer = await sessionChatRpc(machine, 'putBackLibraryItems', { ids: [id] }, TIMEOUT_MS);
  if (answer.error !== null) throw new Error(answer.error.message);
  const [problem] = Object.values(objectOf(objectOf(answer.result).problems));
  if (typeof problem === 'string') throw new Error(problem);
}
