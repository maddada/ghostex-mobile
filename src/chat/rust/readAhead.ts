/**
 * The last few chats run on this phone before they are opened, so that a tap on one shows its newest text with the
 * screen itself. They run as a chat of a tab that is not selected does (`WarmChats.tsx`): hidden, their live read going
 * on. What they showed last is kept like that of every chat (`paintedChat.ts`), for the next start of the app.
 *
 * CDXC:SessionChat 2026-12-31 WHY: a chat that starts with the tap needs two trips to the chat page and one to the
 * computer, and each waits for Android's main thread, which is busy with the new screen: 0.7 to 0.9 s on an emulator, 1.5 s for
 * the first chat after an app start. A chat that runs already needs none. Its start costs the connection about 30 KB in
 * eleven small questions, so only three run, they start one at a time while the phone has nothing else to do and only
 * where the computer answers, and one gives its place to a newer one at most once a minute.
 */

import { AppState } from 'react-native';

import { useInventoryStore } from '../../inventory/store';
import { attachSessionKey } from '../../terminal/sessions';
import { useMachinesStore } from '../../machines/store';
import { isDemoMachineId } from '../../demo/identity';
import { isCloudBoxMachineId } from '../../cloudBoxes/types';
import { sessionOpensInChatView } from '../../screens/terminal-screen/session-lookups';
import { acquireRustChatHost, anyRustChatStarting, rustChatKey, type RustChatTarget } from './host';
import { chatMachineLink } from './machine-link';
import { wasmCoreBridge } from './wasm-core/bridge';

/** How many chats, the most recently active first. */
const CHATS = 3;
/** The phone is quiet for this long before a chat starts: no chat of a screen starts either. */
const QUIET_MS = 2_500;
/** A chat whose text doesn't come ends, and is not tried again before `AGAIN_MS`. */
const GIVE_UP_MS = 8_000;
const AGAIN_MS = 3 * 60_000;
/** One chat gives its place to a newer one at most this often: with many agents at work the order changes all the time. */
const SWAP_MS = 60_000;
/** The app is out of sight for this long before the chats end: a short look at another app keeps them. */
const AWAY_MS = 60_000;

/** `release` is null for a chat that could not run: it only holds its place, so that it isn't tried again and again. */
type Kept = { since: number; release: (() => void) | null };

/** What to do next about the chats that run (`kept`), of `wanted` with the newest first: end one, start one, or nothing. */
export function nextStep(
  wanted: readonly { key: string; reachable: boolean }[],
  kept: ReadonlyMap<string, Kept>,
  nowMs: number,
  swappedAt: number,
): { end: string; swap?: true } | { start: string } | { waitMs: number } | null {
  const place = (key: string): number => wanted.findIndex((chat) => chat.key === key);
  for (const [key, { since, release }] of kept) {
    // Gone or asleep, or it could not run and is tried again.
    if (place(key) === -1 || (release === null && nowMs - since >= AGAIN_MS)) return { end: key };
  }
  // One that runs stays when its computer is out of reach for a while; one is started only where it can answer.
  const start = wanted.slice(0, CHATS).find((chat) => chat.reachable && !kept.has(chat.key));
  if (start === undefined) return null;
  if (kept.size < CHATS) return { start: start.key };
  const waitMs = swappedAt + SWAP_MS - nowMs;
  if (waitMs > 0) return { waitMs };
  return { end: [...kept.keys()].reduce((last, key) => (place(key) > place(last) ? key : last)), swap: true };
}

/**
 * The chats a tap may open now, newest first. A sleeping one says nothing new, and its computer is left alone. So is a
 * Cloud Box, which a chat that runs would keep from going to sleep.
 */
function chatsNow(): { key: string; reachable: boolean; target: RustChatTarget }[] {
  const { machines } = useMachinesStore.getState();
  const { inventoriesByMachineId } = useInventoryStore.getState();
  const chats: { key: string; reachable: boolean; activity: string; target: RustChatTarget }[] = [];
  for (const machine of machines) {
    const inventory = inventoriesByMachineId[machine.id];
    if (inventory?.summary == null || isDemoMachineId(machine.id) || isCloudBoxMachineId(machine.id)) continue;
    const reachable = !inventory.fromCache && chatMachineLink(machine).current() === 'socket';
    for (const session of inventory.summary.sessions) {
      if (session.isSleeping || session.agentbox !== undefined) continue;
      if (!sessionOpensInChatView(attachSessionKey(machine.id, session.sessionId), session)) continue;
      const activity = session.lastActiveAt || session.lastInteractionAt || session.updatedAt;
      const target = { machine, projectId: session.projectId, sessionId: session.sessionId };
      chats.push({ key: rustChatKey(target), reachable, activity, target });
    }
  }
  return chats.sort((left, right) => (left.activity < right.activity ? 1 : left.activity > right.activity ? -1 : 0));
}

const kept = new Map<string, Kept>();
let timer: ReturnType<typeof setTimeout> | null = null;
let awayTimer: ReturnType<typeof setTimeout> | null = null;
let starting = false;
let swappedAt = -Infinity;

function later(ms = QUIET_MS): void {
  if (starting || timer !== null || AppState.currentState !== 'active') return;
  timer = setTimeout(() => {
    timer = null;
    void step();
  }, ms);
}

async function step(): Promise<void> {
  if (AppState.currentState !== 'active') return;
  if (wasmCoreBridge.currentPage() === null || anyRustChatStarting()) return later();
  const chats = chatsNow();
  const next = nextStep(chats, kept, Date.now(), swappedAt);
  if (next === null) return;
  if ('waitMs' in next) return later(Math.max(next.waitMs, QUIET_MS));
  if ('end' in next) {
    if (next.swap) swappedAt = Date.now();
    end(next.end);
  } else {
    starting = true;
    try {
      await start(next.start, chats.find(({ key }) => key === next.start)!.target);
    } finally {
      starting = false;
    }
  }
  later();
}

function end(key: string): void {
  kept.get(key)?.release?.();
  kept.delete(key);
}

function endAll(): void {
  for (const key of [...kept.keys()]) end(key);
}

async function start(key: string, target: RustChatTarget): Promise<void> {
  const { host, release, rest } = acquireRustChatHost(target, true);
  const entry: Kept = { since: Date.now(), release };
  kept.set(key, entry);
  const there = await new Promise<boolean>((resolve) => {
    let stop = (): void => undefined;
    const done = (value: boolean): void => {
      clearTimeout(limit);
      stop();
      resolve(value);
    };
    const limit = setTimeout(() => done(false), GIVE_UP_MS);
    const look = (): void => {
      if (host.live()) done(true);
      else if (host.getState().status === 'failed') done(false);
    };
    stop = host.subscribe(look);
    look();
  });
  if (there) return rest();
  entry.release = null;
  release();
}

export function initChatReadAhead(): void {
  useInventoryStore.subscribe(() => later());
  AppState.addEventListener('change', (state) => {
    if (awayTimer !== null) clearTimeout(awayTimer);
    awayTimer = state === 'background' ? setTimeout(endAll, AWAY_MS) : null;
    later();
  });
  // The page can only start over, and give its memory back, once no chat runs in it.
  wasmCoreBridge.onGrown(() => {
    for (const entry of kept.values()) {
      entry.release?.();
      Object.assign(entry, { since: Date.now(), release: null });
    }
  });
  later();
}
