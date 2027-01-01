/**
 * Copies of Live pages kept on the phone, so a page shows at once while it loads (`SavedPageCover.tsx`), for pages whose
 * card has no picture: one just made, or from a computer that makes none. With a picture that stands there instead.
 *
 * Such a page whose card stands on the screen of an open chat is fetched once, as text: nothing of it is drawn and none of its
 * code runs before the reader opens it. When it opens, the copy is drawn with Ghostex's own page kit alone ({@link
 * savedPageHtml}) until the page itself stands over it. Pages opened before keep their copy, and a fresh one is fetched
 * once their card is seen again.
 *
 * One page at a time, over a connection that is there already, and nothing while the app is in the background, a page is
 * open or Broadcast mode is on. The copies are in memory only and go when the phone runs low on it.
 */

import { AppState } from 'react-native';

import { onPreparedPageInvalidated } from '../inbox/pagesAhead';
import type { MachineConnectionTarget } from '../machines/credentials';
import { isBroadcastModeOn } from '../settingsSync/broadcastMode';
import { useSyncedEntriesStore } from '../settingsSync/syncedEntries';
import { passiveVisualPageForward, type ComputerAddress } from '../webPreview/machineLinks';
import { localPreviewUrl } from '../webPreview/urls';
import { withViewerQueries } from './viewerQueries';

/** How long a card stands on the screen before its page is fetched, so scrolling past costs nothing (a row just drawn
 * counts as on the screen for its first 600 ms, `transcript/rowsOnScreen.ts`). */
const STANDS_MS = 900;
const TIMEOUT_MS = 10_000;
/** A page that could not be had is left alone this long. */
const LEFT_OUT_MS = 60_000;
/** In letters: a page with more keeps no copy, and the copies together stay under this. */
const LARGEST = 3_000_000;
const ALL = 8_000_000;

export type SavedPage = { html: string; /** The phone's address of its computer, `http://127.0.0.1:<port>`. */ origin: string };
type Kept = SavedPage & { stale: boolean };
type Wanted = { machine: MachineConnectionTarget; page: ComputerAddress; since: number };

/** The oldest first. */
const kept = new Map<string, Kept>();
const wanted = new Map<string, Wanted>();
const leftOut = new Map<string, number>();
const titles = new Map<string, string>();
let fetching: { key: string; stop: AbortController } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let openPages = 0;

const keyOf = (machineId: string, pageId: string): string => `${machineId}\u0000${pageId}`;
const resting = (): boolean => openPages > 0 || AppState.currentState !== 'active' || isBroadcastModeOn();

function keep(key: string, page: SavedPage): void {
  kept.delete(key);
  if (page.html.length > LARGEST) {
    leftOut.set(key, Number.POSITIVE_INFINITY);
    return;
  }
  kept.set(key, { ...page, stale: false });
  let all = 0;
  for (const one of kept.values()) all += one.html.length;
  for (const [old, one] of kept) {
    if (all <= ALL) break;
    all -= one.html.length;
    kept.delete(old);
  }
}

async function fetchPage({ machine, page }: Wanted, stop: AbortController): Promise<SavedPage | null> {
  const forward = await passiveVisualPageForward(machine, page);
  if (forward === null || stop.signal.aborted) return null;
  const origin = localPreviewUrl(page.scheme, forward.localPort, '');
  const response = await fetch(`${origin}${withViewerQueries(page.path).split('#')[0]}`, { signal: stop.signal });
  if (!response.ok) return null;
  const html = await response.text();
  return html.includes(KIT_STARTS) ? { html, origin } : null;
}

/** Fetches the page of the card that came on the screen last, then the next one. */
function next(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (fetching !== null || resting()) return;
  const now = Date.now();
  let wait = Number.POSITIVE_INFINITY;
  for (const [key, want] of [...wanted].reverse()) {
    if (kept.get(key)?.stale === false || (leftOut.get(key) ?? 0) > now) continue;
    wait = Math.min(wait, want.since + STANDS_MS - now);
    if (want.since + STANDS_MS > now) continue;
    const stop = new AbortController();
    const mine = { key, stop };
    fetching = mine;
    const late = setTimeout(() => stop.abort(), TIMEOUT_MS);
    void fetchPage(want, stop)
      .catch(() => null)
      .then((page) => {
        clearTimeout(late);
        // Stopped because its card left or a page opened: it is asked for again when its card is there.
        if (fetching !== mine) return;
        fetching = null;
        if (page !== null && !isBroadcastModeOn()) keep(key, page);
        else leftOut.set(key, Date.now() + LEFT_OUT_MS);
        next();
      });
    return;
  }
  if (Number.isFinite(wait)) timer = setTimeout(next, Math.max(50, wait));
}

function stopFetching(key?: string): void {
  if (fetching === null || (key !== undefined && fetching.key !== key)) return;
  const { stop } = fetching;
  fetching = null;
  stop.abort();
}

/** A page's card is on the screen of the chat the reader sees. The answer says that it left, or that its picture came. */
export function pageCardOnScreen(
  machine: MachineConnectionTarget,
  pageId: string,
  page: ComputerAddress,
  title: string,
  withoutPicture: boolean,
): () => void {
  const key = keyOf(machine.id, pageId);
  titles.set(key, title);
  if (!withoutPicture) return () => undefined;
  const want = { machine, page, since: Date.now() };
  wanted.delete(key);
  wanted.set(key, want);
  next();
  return () => {
    if (wanted.get(key) !== want) return;
    wanted.delete(key);
    stopFetching(key);
    next();
  };
}

/** The title on the page's card, for its sheet until the page says its own. */
export function pageCardTitle(machineId: string, pageId: string): string {
  return titles.get(keyOf(machineId, pageId)) ?? '';
}

/** The copy of a page, to show while it loads. */
export function savedPage(machineId: string, pageId: string): SavedPage | null {
  if (isBroadcastModeOn()) return null;
  return kept.get(keyOf(machineId, pageId)) ?? null;
}

/**
 * The reader opened a page: nothing is fetched beside it. The answer says that it closed. Its copy is an old one then, good
 * until its card comes on the screen anew.
 */
export function pageOpened(machineId: string, pageId: string): () => void {
  openPages += 1;
  stopFetching();
  return () => {
    openPages -= 1;
    const key = keyOf(machineId, pageId);
    const copy = kept.get(key);
    if (copy !== undefined) {
      copy.stale = true;
      // Not at once: opened and closed a few times, a page is not fetched each time.
      wanted.delete(key);
    }
    next();
  };
}

// Answered, taken back or put back: what the copy shows is not so any more.
onPreparedPageInvalidated((machineId, pageId) => {
  const key = keyOf(machineId, pageId);
  kept.delete(key);
  leftOut.delete(key);
  stopFetching(key);
  next();
});
let broadcast = isBroadcastModeOn();
useSyncedEntriesStore.subscribe(() => {
  if (broadcast === isBroadcastModeOn()) return;
  broadcast = !broadcast;
  kept.clear();
  titles.clear();
  stopFetching();
  next();
});
AppState.addEventListener('change', (state) => {
  if (state !== 'active') stopFetching();
  next();
});
AppState.addEventListener('memoryWarning', () => kept.clear());

/** Where Ghostex's own part of a served page starts and ends (server/src/visual_pages/builtin.rs in the Ghostex repo). */
const KIT_STARTS = '<!--gx-builtin-->';
const KIT_ENDS = '<!--/gx-builtin-->';

/**
 * The copy as it is drawn: in `theme`, with only the scripts of Ghostex's page kit, which lays its questions and tables
 * out. The policy put before everything else lets no other script of the page run, and nothing leaves the page.
 */
export function savedPageHtml(page: SavedPage, theme: 'light' | 'dark', nonce: string): string {
  const start = page.html.indexOf(KIT_STARTS);
  const end = page.html.indexOf(KIT_ENDS, start);
  const kit = page.html.slice(start, end).replaceAll('<script>', `<script nonce="${nonce}">`);
  // Nothing from the internet either: the page itself asks for that a moment later, in its own closed place (the sandbox
  // its computer sends with it, which a page drawn from text has not).
  const policy =
    `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; font-src data:; ` +
    `img-src data: blob: ${page.origin}/visual/; form-action 'none'; base-uri 'none'`;
  // The page reads its look from its address, which a page drawn from text does not have on every phone.
  const look =
    `<script nonce="${nonce}">(function(d){d.setAttribute("data-gx-theme","${theme}");d.setAttribute("data-gx-theme-menu","");` +
    'd.setAttribute("data-gx-floating","");d.setAttribute("data-gx-controls","right");})(document.documentElement)</script>';
  return (
    `${page.html.slice(0, start)}<meta http-equiv="Content-Security-Policy" content="${policy}">${look}` +
    `${kit}${page.html.slice(end)}`
  );
}
