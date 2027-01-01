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
import { roundTrip } from '../../machines/connectionHealth';
import { enabledMachines, useMachinesStore } from '../../machines/store';
import { sessionOpensInChatView } from '../../screens/terminal-screen/session-lookups';
import { isBroadcastModeOn } from '../../settingsSync/broadcastMode';
import { attachSessionKey } from '../../terminal/sessions';
import {
  acquireRustChatHost,
  anyRustChatOpening,
  onRustChatSeen,
  runningRustChatHost,
  rustChatKey,
  type RustChatTarget,
} from './host';
import { chatMachineLink } from './machine-link';
import { MAX_AGE_MS, onPaintedChatKept, onPaintedChatsForgotten } from './paintedChat';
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
/** With news in it, a chat is the one to be tapped, and its agent has stopped writing. */
const NEWS_AGAIN_MS = 20_000;
const TEXT_QUIET_MS = 300;
/**
 * After each chat or its rows, so many times as long as that took nothing is asked for.
 *
 * CDXC:SessionChat 2026-12-31 WHY: on a slow phone the chats one might open took the time of the one that was opened. Ten
 * seconds after the start they were all being read, and the tapped chat waited 2.5 to 5 seconds for its first answer.
 * What takes long, for the phone's sake or the line's, now leaves most of the time to whoever uses it, and a tap ends it
 * (`giveWay`).
 */
const REST = 4;
const MAX_REST_MS = 60_000;
/**
 * What is on its way can't be taken back, so the chat somebody taps waits behind it. A line that would take longer than
 * this for a whole chat brings none ahead, and the rows of one chat a minute. The rows are the smaller piece (3 to 9 KB),
 * so they are what tries a line nothing is known of.
 */
const WHOLE_CHAT_MS = 500;
const WHOLE_CHAT_BYTES = 30_000;
/** An answer's text is about this many times larger than what travels. */
const PACKED = 4;
/** Below this size an answer's time says more about the computer than about the line. */
const LEAST_BYTES = 3_000;
/** A line that was fast is taken for that so long; a slow one is tried again after its rest. */
const FAST_FOR_MS = 5 * 60_000;

type Line = 'fast' | 'slow' | 'unknown';
/**
 * How a computer's line did last. `slow`: how many times in a row, as the first may have been the computer reading a long
 * chat. `wayMs`: the way there and back when it was tried.
 */
const lines = new Map<string, { at: number; slow: number; wayMs: number }>();

/** The way there and back, by the second of two questions: the first may have to open what the second and the rows go over. */
async function wayOf(machine: RustChatTarget['machine']): Promise<number> {
  if ((await roundTrip(machine)) === null) return 0;
  return (await roundTrip(machine)) ?? 0;
}

function lineOf(machineId: string, nowMs: number): Line {
  const line = lines.get(machineId);
  if (line === undefined || nowMs - line.at >= (line.slow > 0 ? MAX_REST_MS : FAST_FOR_MS)) return 'unknown';
  return line.slow === 0 ? 'fast' : line.slow === 1 ? 'unknown' : 'slow';
}

/** Whether a line brings a whole chat in time, by an answer of `size` characters that took `tookMs`, `roundTripMs` of it the way there and back. */
export function fastLine(size: number, tookMs: number, roundTripMs: number): boolean {
  if (size === 0) return false;
  return (Math.max(0, tookMs - roundTripMs) * WHOLE_CHAT_BYTES) / Math.max(size / PACKED, LEAST_BYTES) <= WHOLE_CHAT_MS;
}
/** A chat that was opened is kept this soon, even when it is left again at once. */
const SEEN_MS = 100;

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

/** `open`: a screen has the chat to start, so that keeping it costs nothing and can't wait: the screen may leave it at once. */
type Step = { end: string; swap?: true } | { start: string; open?: true } | { waitMs: number };

/** What to do next about the chats that run (`kept`), of `wanted` in the order of `likelyFirst`: end one, start one, or nothing. */
export function nextStep(
  wanted: readonly Pick<ListedChat, 'key' | 'reachable' | 'running'>[],
  kept: ReadonlyMap<string, Kept>,
  nowMs: number,
  swappedAt: number,
): Step | null {
  const place = (key: string): number => wanted.findIndex((chat) => chat.key === key);
  for (const [key, { since, release }] of kept) {
    // Gone or asleep, or it could not run and is tried again.
    if (place(key) === -1 || (release === null && nowMs - since >= AGAIN_MS)) return { end: key };
  }
  // One that runs stays when its computer is out of reach for a while; one is started only where it can answer.
  const start = wanted.slice(0, CHATS).find((chat) => chat.reachable && !kept.has(chat.key));
  if (start === undefined) {
    const again = [...kept.values()].filter(({ release }) => release === null).map(({ since }) => since + AGAIN_MS - nowMs);
    return again.length > 0 ? { waitMs: Math.min(...again) } : null;
  }
  if (kept.size < CHATS) return start.running ? { start: start.key, open: true } : { start: start.key };
  const waitMs = start.running ? 0 : swappedAt + SWAP_MS - nowMs;
  if (waitMs > 0) return { waitMs };
  const last = [...kept.keys()].reduce((least, key) => (place(key) > place(least) ? key : least));
  return start.running ? { end: last } : { end: last, swap: true };
}

/** What a chat's kept rows show, by when it last did something, and since when they are kept. */
type KeptText = { activity: string; at: number };
/** When a chat's rows were asked for, and whether they could be kept: a computer that is too slow for it isn't asked soon again. */
type Asked = { at: number; kept: boolean };

/**
 * The next chat whose rows are to be read, of `wanted` in the order of `likelyFirst`: something happened in it since
 * they were kept (`textOf`), or they are about to be cleared away for their age, and it was not read (`asked`) just before.
 */
export function nextText(
  wanted: readonly Pick<ListedChat, 'key' | 'reachable' | 'running' | 'activity' | 'news'>[],
  textOf: ReadonlyMap<string, KeptText>,
  asked: ReadonlyMap<string, Asked>,
  nowMs: number,
): { text: string } | { waitMs: number } | null {
  const dueIn = ({ key, news }: Pick<ListedChat, 'key' | 'news'>): number => {
    const { at, kept: came } = asked.get(key) ?? { at: -Infinity, kept: false };
    return at + (news && came ? NEWS_AGAIN_MS : TEXT_AGAIN_MS) - nowMs;
  };
  const shown = ({ key, activity }: Pick<ListedChat, 'key' | 'activity'>): boolean => {
    const text = textOf.get(key);
    return text?.activity === activity && nowMs - text.at < MAX_AGE_MS / 2;
  };
  const old = wanted.slice(0, TEXTS).filter((chat) => chat.reachable && !chat.running && !shown(chat));
  const next = old.find((chat) => dueIn(chat) <= 0);
  if (next !== undefined) return { text: next.key };
  return old.length > 0 ? { waitMs: Math.min(...old.map(dueIn)) } : null;
}

/**
 * The likeliest chat starts first. Then come the rows of all that need them, which take a moment each, then the others that
 * run. `line` is that of `starts`, the chat a start or a swap is for, whose own rows try it when no others are due.
 */
export function nextWork(
  step: Step | null,
  text: ReturnType<typeof nextText>,
  running: number,
  line: Line = 'fast',
  starts: string | null = null,
): Step | { text: string } | null {
  const costly = step !== null && ('start' in step ? step.open !== true : 'end' in step && step.swap === true);
  if (costly && line !== 'fast') {
    if (text !== null && 'text' in text) return text;
    return line === 'slow' || starts === null ? { waitMs: MAX_REST_MS } : { text: starts };
  }
  if (text === null || (step !== null && 'end' in step)) return step;
  if (step !== null && 'start' in step && ('waitMs' in text || running === 0 || step.open === true)) return step;
  if (step !== null && 'waitMs' in step && 'waitMs' in text) return { waitMs: Math.min(step.waitMs, text.waitMs) };
  return text;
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
      // The computer notes who reads a new chat, and only closes an empty one by itself that nobody else ever opened.
      if (session.isDraft === true) continue;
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
const noted = { opened: [] as string[], textOf: new Map<string, KeptText>() };

async function loadNoted(): Promise<void> {
  try {
    const stored = JSON.parse((await AsyncStorage.getItem(NOTED_KEY)) ?? '{}') as { opened?: unknown; textOf?: unknown };
    const strings = (value: unknown): string[] =>
      Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
    // A chat opened while this was read comes first.
    noted.opened = [...new Set([...noted.opened, ...strings(stored.opened)])].slice(0, MAX_OPENED);
    for (const [key, text] of Array.isArray(stored.textOf) ? (stored.textOf as [string, KeptText][]) : []) {
      if (typeof text?.activity === 'string' && typeof text.at === 'number' && !noted.textOf.has(key)) noted.textOf.set(key, text);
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
const likelyListeners = new Set<() => void>();
const likelyChanged = (): void => likelyListeners.forEach((listener) => listener());

/**
 * The chats a tap is likeliest to open, awake or asleep, of those whose newest rows this phone keeps: they can be drawn
 * before their computer is asked for anything (`preparedChats.ts`).
 */
export function likelyChats(count: number): RustChatTarget[] {
  return chatsNow()
    .filter((chat) => noted.textOf.has(chat.key))
    .slice(0, count)
    .map((chat) => chat.target);
}

/** Told when that may have changed. */
export function onLikelyChats(listener: () => void): () => void {
  likelyListeners.add(listener);
  return () => void likelyListeners.delete(listener);
}
const asked = new Map<string, Asked>();
let timer: ReturnType<typeof setTimeout> | null = null;
let dueAt = 0;
/** The chat whose rows are being read, and what the list said about it when they were asked for. */
let reading: { key: string; activity: string } | null = null;
let awayTimer: ReturnType<typeof setTimeout> | null = null;
let busy = false;
let swappedAt = -Infinity;
let restUntil = 0;
/** Ends the start of a chat that only runs ahead, unless it is the one to be opened. */
let giveWay: ((opened: string) => void) | null = null;

function later(ms = QUIET_MS): void {
  if (busy || AppState.currentState !== 'active') return;
  const at = Date.now() + ms;
  if (timer !== null) {
    // What is due sooner doesn't wait for what is due later (`SWAP_MS`).
    if (dueAt <= at) return;
    clearTimeout(timer);
  }
  dueAt = at;
  timer = setTimeout(() => {
    timer = null;
    void step();
  }, ms);
}

async function step(): Promise<void> {
  if (AppState.currentState !== 'active') return;
  likelyChanged();
  if (wasmCoreBridge.currentPage() === null) return later();
  const chats = chatsNow();
  const targetOf = (key: string): RustChatTarget => chats.find((chat) => chat.key === key)!.target;
  const now = Date.now();
  const awake = nextStep(chats.filter((chat) => !chat.asleep), kept, now, swappedAt);
  // One that starts brings its own rows.
  const others = awake !== null && 'start' in awake ? chats.filter((chat) => chat.key !== awake.start) : chats;
  // Broadcast mode keeps no rows (`paintedChat.ts`).
  const text = isBroadcastModeOn() ? null : nextText(others, noted.textOf, asked, now);
  const starts = chats.slice(0, CHATS).find((chat) => chat.reachable && !chat.asleep && !kept.has(chat.key)) ?? null;
  // In Broadcast mode no rows are read that could try a line.
  const line = starts === null || isBroadcastModeOn() ? 'fast' : lineOf(starts.target.machine.id, now);
  const next = nextWork(awake, text, kept.size, line, starts?.key);
  if (next === null) return;
  if ('waitMs' in next) return later(Math.max(next.waitMs, QUIET_MS));
  // A chat of a screen that opens comes first. Ending one to make room waits as well: the start it is for would.
  const works =
    'text' in next || ('start' in next && next.open !== true) || ('end' in next && next.swap === true);
  if (works && anyRustChatOpening()) return later();
  if (works && restUntil > now) return later(restUntil - now);
  if ('end' in next) {
    if (next.swap) swappedAt = Date.now();
    end(next.end);
    return later(SEEN_MS);
  }
  if ('start' in next) {
    await alone(() => start(next.start, targetOf(next.start)));
    if (next.open !== true) rested(now);
    // The first one is followed by the rows of the others.
    return later(kept.size === 1 ? TEXT_QUIET_MS : QUIET_MS);
  }
  const question = { at: now, kept: false };
  asked.set(next.text, question);
  // What the agent writes from here on may be missing from the answer.
  reading = { key: next.text, activity: chats.find((chat) => chat.key === next.text)!.activity };
  let gaveWay = false;
  const stopped = (): boolean => (gaveWay ||= anyRustChatOpening());
  const target = targetOf(next.text);
  const { id } = target.machine;
  await alone(async () => {
    const wayMs = lineOf(id, now) === 'fast' ? lines.get(id)!.wayMs : await wayOf(target.machine);
    if (stopped()) return;
    const askedAt = Date.now();
    const answered = (size: number): void => {
      const at = Date.now();
      const slow = fastLine(size, at - askedAt, wayMs) ? 0 : (lines.get(id)?.slow ?? 0) + 1;
      lines.set(id, { at, slow, wayMs });
    };
    question.kept = await keepChatText(target, { answered, stopped });
  });
  // It was not the computer's fault, so it doesn't wait as after one that is too slow.
  if (gaveWay) asked.delete(next.text);
  reading = null;
  rested(lineOf(id, Date.now()) === 'slow' ? -Infinity : now);
  later(TEXT_QUIET_MS);
}

function rested(began: number): void {
  const now = Date.now();
  restUntil = now + Math.min((now - began) * REST, MAX_REST_MS);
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
  const there = await new Promise<boolean | null>((resolve) => {
    let stop = (): void => undefined;
    const done = (value: boolean | null): void => {
      clearTimeout(limit);
      giveWay = null;
      stop();
      resolve(value);
    };
    giveWay = (opened) => {
      if (opened !== key) done(null);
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
  // Without a place of its own (`release` null) it starts again once the other one is open.
  if (there === null) kept.delete(key);
  entry.release = null;
  release();
}

export function initChatReadAhead(): void {
  onRustChatSeen((key) => {
    giveWay?.(key);
    later(SEEN_MS);
    if (noted.opened[0] === key) return;
    noted.opened = [key, ...noted.opened.filter((other) => other !== key)].slice(0, MAX_OPENED);
    saveNoted();
  });
  onPaintedChatKept((key) => {
    const chat = chatsNow().find((listed) => listed.key === key);
    if (chat === undefined) return;
    // The newest last, so that the oldest go first.
    noted.textOf.delete(key);
    noted.textOf.set(key, { activity: reading?.key === key ? reading.activity : chat.activity, at: Date.now() });
    saveNoted();
  });
  // Removed, or paired again and maybe another computer.
  onPaintedChatsForgotten((machineId) => {
    for (const key of [...noted.textOf.keys()]) if ((JSON.parse(key) as string[])[0] === machineId) noted.textOf.delete(key);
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
    later();
  });
  void loadNoted().then(() => {
    useInventoryStore.subscribe(() => later());
    useMachinesStore.subscribe(() => later());
    later();
  });
}
