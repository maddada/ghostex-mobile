/**
 * What the phone does about chats before they are opened, while it has nothing else to do:
 *
 * - A few run, so that a tap on one shows its newest text with the screen itself. They run as a chat of a tab that is not
 *   selected does (`WarmChats.tsx`): hidden, their live read going on.
 * - Of many more it keeps the newest rows (`textAhead.ts`), so that a tap shows those at once and the chat starts behind them.
 *
 * CDXC:SessionChat 2026-12-31 WHY: a chat that starts with the tap needs two trips to the chat page and one to the
 * computer, and each waits for Android's main thread, which is busy with the new screen: 0.7 to 0.9 s on an emulator, 1.3 s
 * for the first chat after an app start. A chat that runs already needs none. Its start costs the connection about 30 KB in
 * eleven small questions, so only three run, they start one at a time and only where the computer answers, and one gives
 * its place to another at most once a minute. Keeping a chat's rows costs one question of 3 to 9 KB.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';

import { isCloudBoxMachineId } from '../../cloudBoxes/types';
import { displayStatus } from '../../contract/mobileSummary';
import { isDemoMachineId } from '../../demo/identity';
import { useInventoryStore } from '../../inventory/store';
import { enabledMachines, useMachinesStore } from '../../machines/store';
import { sessionOpensInChatView } from '../../screens/terminal-screen/session-lookups';
import { attachSessionKey } from '../../terminal/sessions';
import {
  acquireRustChatHost,
  anyRustChatStarting,
  onRustChatSeen,
  runningRustChatHost,
  rustChatKey,
  type RustChatTarget,
} from './host';
import { chatMachineLink } from './machine-link';
import { onPaintedChatKept } from './paintedChat';
import { keepChatText } from './textAhead';
import { wasmCoreBridge } from './wasm-core/bridge';

/** How many chats run. */
const CHATS = 3;
/** So many of them are the ones opened last on this phone; the rest have news or an agent at work. */
const OPENED_LAST = 2;
/** The phone is quiet for this long before a chat starts: no chat of a screen starts either. */
const QUIET_MS = 2_500;
/** A chat whose text doesn't come ends, and is not tried again before `AGAIN_MS`. */
const GIVE_UP_MS = 8_000;
const AGAIN_MS = 3 * 60_000;
/** One chat gives its place to another at most this often: with many agents at work the order changes all the time. */
const SWAP_MS = 60_000;
/** The app is out of sight for this long before the chats end: a short look at another app keeps them. */
const AWAY_MS = 60_000;
/** Of how many chats the rows are kept: about two screens of the list. */
const TEXTS = 24;
/** The rows of one chat are read again at most this often, however much its agent writes. */
const TEXT_AGAIN_MS = 5 * 60_000;
const TEXT_QUIET_MS = 1_000;

/** A chat of the list, as far as the choice depends on it. */
export type ListedChat = {
  key: string;
  /** Its computer answers over a connection that is up. */
  reachable: boolean;
  asleep: boolean;
  /** Its agent is done or asks for something, and nobody has looked yet. */
  news: boolean;
  working: boolean;
  /** When something last happened in it. */
  activity: string;
  /** A screen has it open, so that keeping it costs nothing. */
  running: boolean;
};

/**
 * The chats in the order in which a tap on them is likely: the ones opened last on this phone (`opened`, newest first),
 * then those with news, then those at work, then the others opened before, then the rest, each by activity.
 */
export function likelyFirst<Chat extends ListedChat>(
  chats: readonly Chat[],
  opened: readonly string[],
  kept: ReadonlyMap<string, unknown>,
): Chat[] {
  const known = new Set(chats.map((chat) => chat.key));
  const before = opened.filter((key) => known.has(key));
  const rank = (chat: Chat): number => {
    const place = before.indexOf(chat.key);
    if (place !== -1 && place < OPENED_LAST) return place;
    if (chat.news) return OPENED_LAST;
    // Agents at work take turns at being the latest: one that runs stays before the others.
    if (chat.working) return OPENED_LAST + (kept.has(chat.key) ? 1 : 2);
    return place === -1 ? Number.MAX_SAFE_INTEGER : OPENED_LAST + 3 + place;
  };
  const ranked = chats.map((chat) => ({ chat, rank: rank(chat) }));
  ranked.sort((left, right) => left.rank - right.rank || right.chat.activity.localeCompare(left.chat.activity));
  return ranked.map(({ chat }) => chat);
}

/** `release` is null for a chat that could not run: it only holds its place, so that it isn't tried again and again. */
type Kept = { since: number; release: (() => void) | null };

/** What to do next about the chats that run (`kept`), of `wanted` in the order of `likelyFirst`: end one, start one, or nothing. */
export function nextStep(
  wanted: readonly Pick<ListedChat, 'key' | 'reachable' | 'running'>[],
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
  const waitMs = start.running ? 0 : swappedAt + SWAP_MS - nowMs;
  if (waitMs > 0) return { waitMs };
  const last = [...kept.keys()].reduce((least, key) => (place(key) > place(least) ? key : least));
  return start.running ? { end: last } : { end: last, swap: true };
}

/**
 * The next chat whose rows are to be read, of `wanted` in the order of `likelyFirst`: something happened in it since
 * they were kept (`textOf`: the activity they show), and it was not read (`readAt`) just before.
 */
export function nextText(
  wanted: readonly Pick<ListedChat, 'key' | 'reachable' | 'running' | 'activity'>[],
  textOf: ReadonlyMap<string, string>,
  readAt: ReadonlyMap<string, number>,
  nowMs: number,
): string | null {
  const due = (key: string): boolean => nowMs - (readAt.get(key) ?? -Infinity) >= TEXT_AGAIN_MS;
  const next = wanted
    .slice(0, TEXTS)
    .find((chat) => chat.reachable && !chat.running && textOf.get(chat.key) !== chat.activity && due(chat.key));
  return next?.key ?? null;
}

/**
 * The chats a tap may open now. Without those of a computer that is switched off in the app, which is left alone, and
 * those in a Cloud Box: a chat that runs would keep it from going to sleep, and a question would wake it.
 */
function chatsNow(): (ListedChat & { target: RustChatTarget })[] {
  const machines = enabledMachines(useMachinesStore.getState());
  const { inventoriesByMachineId } = useInventoryStore.getState();
  const chats: (ListedChat & { target: RustChatTarget })[] = [];
  for (const machine of machines) {
    const inventory = inventoriesByMachineId[machine.id];
    if (inventory?.summary == null || isDemoMachineId(machine.id) || isCloudBoxMachineId(machine.id)) continue;
    const reachable = !inventory.fromCache && chatMachineLink(machine).current() === 'socket';
    for (const session of inventory.summary.sessions) {
      if (session.agentbox !== undefined) continue;
      if (!sessionOpensInChatView(attachSessionKey(machine.id, session.sessionId), session)) continue;
      const target = { machine, projectId: session.projectId, sessionId: session.sessionId };
      const status = displayStatus(session);
      chats.push({
        key: rustChatKey(target),
        reachable,
        asleep: session.isSleeping,
        news: status === 'attention' || status === 'done',
        working: status === 'working',
        activity: session.lastActiveAt || session.lastInteractionAt || session.updatedAt,
        running: runningRustChatHost(target) !== null,
        target,
      });
    }
  }
  return likelyFirst(chats, noted.opened, kept);
}

/** What the phone remembers for the next start: chats by key, no words of them. */
const NOTED_KEY = 'ghostex.chatsAhead.v1';
const MAX_OPENED = 8;
const MAX_TEXTS = 200;
const noted = { opened: [] as string[], textOf: new Map<string, string>() };

async function loadNoted(): Promise<void> {
  try {
    const stored = JSON.parse((await AsyncStorage.getItem(NOTED_KEY)) ?? '{}') as { opened?: unknown; textOf?: unknown };
    const strings = (value: unknown): string[] =>
      Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
    // A chat opened while this was read comes first.
    noted.opened = [...new Set([...noted.opened, ...strings(stored.opened)])].slice(0, MAX_OPENED);
    for (const [key, activity] of Array.isArray(stored.textOf) ? (stored.textOf as unknown[]).map(strings) : []) {
      if (key !== undefined && activity !== undefined && !noted.textOf.has(key)) noted.textOf.set(key, activity);
    }
  } catch {
    // Unreadable: the texts are read once more.
  }
}

let saving: ReturnType<typeof setTimeout> | null = null;
function saveNoted(): void {
  saving ??= setTimeout(() => {
    saving = null;
    // A removed computer's chats go with it.
    const ids = new Set(useMachinesStore.getState().machines.map((machine) => machine.id));
    const here = (key: string): boolean => ids.has((JSON.parse(key) as string[])[0] ?? '');
    const textOf = [...noted.textOf].filter(([key]) => here(key)).slice(-MAX_TEXTS);
    const value = JSON.stringify({ opened: noted.opened.filter(here), textOf });
    void AsyncStorage.setItem(NOTED_KEY, value).catch(() => undefined);
  }, 2_000);
}

const kept = new Map<string, Kept>();
const readAt = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
let awayTimer: ReturnType<typeof setTimeout> | null = null;
let busy = false;
let swappedAt = -Infinity;

function later(ms = QUIET_MS): void {
  if (busy || timer !== null || AppState.currentState !== 'active') return;
  timer = setTimeout(() => {
    timer = null;
    void step();
  }, ms);
}

async function step(): Promise<void> {
  if (AppState.currentState !== 'active') return;
  if (wasmCoreBridge.currentPage() === null || anyRustChatStarting()) return later();
  const chats = chatsNow();
  const targetOf = (key: string): RustChatTarget => chats.find((chat) => chat.key === key)!.target;
  const next = nextStep(chats.filter((chat) => !chat.asleep), kept, Date.now(), swappedAt);
  if (next !== null && 'end' in next) {
    if (next.swap) swappedAt = Date.now();
    end(next.end);
    return later();
  }
  if (next !== null && 'start' in next) {
    await alone(() => start(next.start, targetOf(next.start)));
    return later();
  }
  const text = nextText(chats, noted.textOf, readAt, Date.now());
  if (text !== null) {
    readAt.set(text, Date.now());
    await alone(() => keepChatText(targetOf(text)));
    return later(TEXT_QUIET_MS);
  }
  if (next !== null) later(Math.max(next.waitMs, QUIET_MS));
}

/** One thing at a time: a change of the list meanwhile starts nothing beside it. */
async function alone(work: () => Promise<unknown>): Promise<void> {
  busy = true;
  try {
    await work();
  } finally {
    busy = false;
  }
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
  onRustChatSeen((key) => {
    if (noted.opened[0] === key) return;
    noted.opened = [key, ...noted.opened.filter((other) => other !== key)].slice(0, MAX_OPENED);
    saveNoted();
    later();
  });
  onPaintedChatKept((key) => {
    const chat = chatsNow().find((listed) => listed.key === key);
    if (chat === undefined) return;
    // The newest last, so that the oldest go first.
    noted.textOf.delete(key);
    noted.textOf.set(key, chat.activity);
    saveNoted();
  });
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
  void loadNoted().then(() => {
    useInventoryStore.subscribe(() => later());
    useMachinesStore.subscribe(() => later());
    later();
  });
}
