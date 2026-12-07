/**
 * A Live page's answers (Send answers, Send to agent, Skip all, Archive) that the page sheet took
 * from the page so the sheet closes on the tap: kept in the phone's storage until gxserver took them,
 * posted to the page's `/visual/<id>/answers` right away, tried again while the computer is
 * unreachable or busy, and again whenever the link to that computer comes back or the app starts.
 *
 * CDXC:PendingActions 2026-12-07 DECISION:
 * User: "PLEASE AGAIN MAKE SURE WHEN I CLICK ON THE SEND BUTTON END OF A LIVE PAGE IT CLOSES THE LIVE
 * PAGE INSTANTLY!!". The page hands its answers over (`__ghostexHostSubmit`, pageSheetScript.ts) and the
 * sheet closes at once, instead of waiting for gxserver's reply, which a busy computer gave after more
 * than 15 seconds. The phone shows no pending row (the desktop's sidebar has it); answers gxserver
 * refuses for good say so in a toast. JavaScript only, so it ships over the air.
 * SEE-ALSO: apps/desktop/src/app/pending_actions.rs (the desktop's queue),
 * server/src/visual_pages/theme.rs (`handOff` in the page API's submit).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import { GhostexNative } from '../../../../modules/ghostex-native/src';
import { showToast } from '../../../components/common/appToast';
import type { MachineConnectionTarget } from '../../../machines/credentials';
import { openComputerForward, type ComputerAddress } from '../../../webPreview/machineLinks';
import { localPreviewUrl } from '../../../webPreview/urls';

type PendingAnswers = {
  machine: MachineConnectionTarget;
  page: ComputerAddress;
  pageId: string;
  /** What the page posts to `/answers`: `{"answers": …}`. */
  body: string;
  /** The page's title, for the toast when gxserver refuses them. */
  title: string;
  queuedAt: number;
};

const STORAGE_PREFIX = 'ghostex.pageAnswers.pending.';
/** Answers whose computer was not reached again in this long are let go. */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** Tries while the app runs before it waits for the link to come back or the next app start. */
const TRIES = 6;

const pending = new Map<string, PendingAnswers>();
/** Pages whose answers are being posted now, so a reconnect does not post them twice at once. */
const posting = new Set<string>();

const answersKey = (machineId: string, pageId: string): string => `${machineId}\u0000${pageId}`;
const storageKey = (machineId: string, pageId: string): string =>
  `${STORAGE_PREFIX}${encodeURIComponent(machineId)}.${pageId}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function answersFromValue(value: unknown): PendingAnswers | null {
  if (!isRecord(value) || !isRecord(value.machine) || !isRecord(value.page)) return null;
  const { machine, page } = value;
  if (typeof machine.id !== 'string' || typeof machine.host !== 'string' || typeof machine.username !== 'string')
    return null;
  if (typeof machine.port !== 'number' || typeof page.remotePort !== 'number') return null;
  if ((page.scheme !== 'http' && page.scheme !== 'https') || typeof page.host !== 'string') return null;
  if (typeof page.path !== 'string' || typeof value.pageId !== 'string' || typeof value.body !== 'string') return null;
  if (typeof value.queuedAt !== 'number') return null;
  return {
    machine: machine as MachineConnectionTarget,
    page: page as ComputerAddress,
    pageId: value.pageId,
    body: value.body,
    title: typeof value.title === 'string' ? value.title : '',
    queuedAt: value.queuedAt,
  };
}

/** Each page's storage writes run one after another, so a removal never lands before its write. */
const storageQueue = new Map<string, Promise<void>>();

function queueStorage(key: string, write: () => Promise<void>): void {
  const next = (storageQueue.get(key) ?? Promise.resolve()).then(write).catch(() => undefined);
  storageQueue.set(key, next);
  void next.then(() => {
    if (storageQueue.get(key) === next) storageQueue.delete(key);
  });
}

function remove(entry: PendingAnswers): void {
  const id = answersKey(entry.machine.id, entry.pageId);
  if (pending.get(id) === entry) pending.delete(id);
  const key = storageKey(entry.machine.id, entry.pageId);
  queueStorage(key, () => AsyncStorage.removeItem(key));
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 1, 2, 4, 8, 16 seconds between tries. */
const retryDelay = (tries: number): number => Math.min(1000 * 2 ** Math.max(0, tries - 1), 30_000);

/**
 * Posts one page's kept answers until gxserver took them (or already had them), refused them for
 * good, or the tries ran out (the next connection or app start tries again).
 */
async function deliver(id: string): Promise<void> {
  if (posting.has(id)) return;
  posting.add(id);
  try {
    for (let tries = 1; tries <= TRIES; tries++) {
      const entry = pending.get(id);
      if (entry === undefined) return;
      let status: number | null = null;
      let error = '';
      try {
        const { localPort } = await openComputerForward(entry.machine, entry.page);
        const url = localPreviewUrl(entry.page.scheme, localPort, `/visual/${entry.pageId}/answers`);
        const response = await fetch(url, { method: 'POST', body: entry.body });
        status = response.status;
        const answer: unknown = await response.json().catch(() => null);
        if (isRecord(answer) && typeof answer.error === 'string') error = answer.error;
      } catch {
        status = null;
      }
      // Newer answers for the same page came meanwhile: send those, from the first try.
      if (pending.get(id) !== entry) {
        tries = 0;
        continue;
      }
      // Taken, taken before (409), or the page is gone (404): nothing is left to send.
      if (status !== null && ((status >= 200 && status < 300) || status === 409 || status === 404)) {
        remove(entry);
        return;
      }
      if (status !== null && status < 500 && status !== 408 && status !== 429) {
        remove(entry);
        const why = error || 'Open the page again to send them.';
        showToast(entry.title ? `${entry.title}. ${why}` : why, { error: true, title: 'Answers not sent' });
        return;
      }
      if (tries < TRIES) await wait(retryDelay(tries));
    }
  } finally {
    posting.delete(id);
  }
}

/** The answers kept before this app run, read once and sent. */
const loaded: Promise<void> = (async () => {
  let keys: string[] = [];
  try {
    keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(STORAGE_PREFIX));
  } catch {
    return;
  }
  for (const key of keys) {
    let entry: PendingAnswers | null = null;
    try {
      const raw = await AsyncStorage.getItem(key);
      entry = raw === null ? null : answersFromValue(JSON.parse(raw));
    } catch {
      entry = null;
    }
    if (entry === null || Date.now() - entry.queuedAt > MAX_AGE_MS) {
      queueStorage(key, () => AsyncStorage.removeItem(key));
      continue;
    }
    const id = answersKey(entry.machine.id, entry.pageId);
    if (!pending.has(id)) {
      pending.set(id, entry);
      void deliver(id);
    }
  }
})();

/**
 * Takes a page's answers from the sheet: kept at once (replacing earlier ones for the same page) and
 * posted afterwards. Returns before anything reaches the computer.
 */
export function queuePageAnswers(
  machine: MachineConnectionTarget,
  page: ComputerAddress,
  pageId: string,
  body: string,
  title: string,
): void {
  const entry: PendingAnswers = { machine, page, pageId, body, title, queuedAt: Date.now() };
  const id = answersKey(machine.id, pageId);
  pending.set(id, entry);
  const key = storageKey(machine.id, pageId);
  const raw = JSON.stringify(entry);
  queueStorage(key, () => AsyncStorage.setItem(key, raw));
  void loaded.then(() => deliver(id));
}

GhostexNative.addListener('onConnectionState', (event) => {
  if (event.state !== 'connected') return;
  void loaded.then(() => {
    for (const entry of [...pending.values()]) {
      if (entry.machine.id === event.machineId) void deliver(answersKey(entry.machine.id, entry.pageId));
    }
  });
});
