/**
 * The small pictures of Live pages in lists (the search's rows, the Live pages screen's cards). A picture is asked for
 * once its row is on the screen, made small by its computer (`width`), a few at a time, and kept while the app runs.
 * The bigger pictures on a chat's page cards have their own store (chat/native/transcript/pageThumbnails.ts).
 */

import { create } from 'zustand';

import { sessionChatRpc } from '../chat/rust/transport';
import type { MachineRecord } from '../machines/store';

/** Pixels across: a row's picture and a card's. */
export type PictureWidth = 192 | 480;

type Picture = { uri: string | null };

const TIMEOUT_MS = 20_000;
/** At most this many pictures are asked of one computer at a time. */
const AT_ONCE = 4;
/** A picture its computer is still making is asked for again this often, and this many times. */
const AGAIN_MS = 3_000;
const TRIES = 5;
/** Kept at most; the ones asked for first go first. */
const KEPT = 400;

const usePictures = create<{ byKey: Readonly<Record<string, Picture>> }>()(() => ({ byKey: {} }));

type Job = { key: string; machine: MachineRecord; pageId: string; width: PictureWidth; light: boolean; tries: number };

const known = new Set<string>();
const waiting = new Map<string, Job[]>();
const running = new Map<string, number>();

function keep(key: string, uri: string | null): void {
  usePictures.setState(({ byKey }) => {
    const next = { ...byKey, [key]: { uri } };
    const keys = Object.keys(next);
    for (const old of keys.slice(0, Math.max(0, keys.length - KEPT))) {
      delete next[old];
      known.delete(old);
    }
    return { byKey: next };
  });
}

async function fetchPicture(job: Job): Promise<void> {
  const answer = await sessionChatRpc(
    job.machine,
    'readVisualPageThumbnail',
    { pageId: job.pageId, theme: job.light ? 'light' : 'dark', acceptWebp: true, width: job.width },
    TIMEOUT_MS,
  );
  const result = (answer.result ?? {}) as Record<string, unknown>;
  const data = typeof result.png === 'string' ? result.png : '';
  if (answer.error === null && data.length > 0) {
    keep(job.key, `data:image/${result.format === 'webp' ? 'webp' : 'png'};base64,${data}`);
  }
  // Not reached: the row asks again when it comes back on the screen.
  if (answer.error !== null) known.delete(job.key);
  else if (result.pictureComing === true && job.tries < TRIES) {
    setTimeout(() => enqueue({ ...job, tries: job.tries + 1 }), AGAIN_MS);
  } else if (data.length === 0) keep(job.key, null);
}

function next(machineId: string): void {
  const jobs = waiting.get(machineId);
  const busy = running.get(machineId) ?? 0;
  if (jobs === undefined || jobs.length === 0 || busy >= AT_ONCE) return;
  // What came on the screen last is what is being looked at.
  const job = jobs.pop()!;
  running.set(machineId, busy + 1);
  void fetchPicture(job)
    .catch(() => known.delete(job.key))
    .finally(() => {
      running.set(machineId, (running.get(machineId) ?? 1) - 1);
      next(machineId);
    });
}

function enqueue(job: Job): void {
  const jobs = waiting.get(job.machine.id) ?? [];
  jobs.push(job);
  waiting.set(job.machine.id, jobs);
  next(job.machine.id);
}

export function pictureKey(machineId: string, pageId: string, width: PictureWidth, light: boolean): string {
  return `${machineId}:${pageId}:${width}:${light ? 'light' : 'dark'}`;
}

export function askForPicture(machine: MachineRecord, pageId: string, width: PictureWidth, light: boolean): void {
  const key = pictureKey(machine.id, pageId, width, light);
  if (known.has(key)) return;
  known.add(key);
  enqueue({ key, machine, pageId, width, light, tries: 1 });
}

/** Its picture; null while there is none. */
export function usePicture(key: string | null): string | null {
  return usePictures((state) => (key === null ? null : (state.byKey[key]?.uri ?? null)));
}
