/**
 * What the phone does about chats before they are opened, while it has nothing else to do:
 *
 * - A few run, so that a tap on one shows its newest text with the screen itself. They run as a chat of a tab that is not
 *   selected does (`WarmChats.tsx`): hidden, their live read going on.
 * - Of many more it keeps the newest rows (`textAhead.ts`), so that a tap shows those at once and the chat starts behind them.
 *
 * CDXC:SessionChat 2026-12-31 WHY: a chat that starts with the tap needs two trips to the chat page and one to the
 * computer, and each waits for Android's main thread, which is busy with the new screen: 0.7 to 0.9 s on an emulator, 1.3 s
 * for the first chat after an app start. A chat that runs already needs none. Its start costs the connection its first
 * read, 54 to 151 KB packed in real chats, and about 20 KB in ten small questions, so only three run, they start one at a
 * time and only where the computer answers, and one gives its place to another at most once a minute. Keeping a chat's rows
 * costs the same first read.
 *
 * CDXC:SessionChat 2027-01-01 WHY: what is asked for can't be taken back, so nothing comes ahead while somebody may be
 * waiting for something (`waitsFor`), nor over a line that didn't prove fast (`lineSpeed.ts`). In doubt nothing does.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';

import { GhostexNative } from '../../../modules/ghostex-native/src';
import { notePersonActive, personQuietIn } from '../../app/personWaits';
import { isCloudBoxMachineId } from '../../cloudBoxes/types';
import { displayStatus } from '../../contract/mobileSummary';
import { isDemoMachineId } from '../../demo/identity';
import { useInventoryStore } from '../../inventory/store';
import { pairingEpoch } from '../../machines/pairingEpoch';
import { enabledMachines, useMachinesStore } from '../../machines/store';
import { linkOwes } from '../../remote/linkActivity';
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
import { doubtLine, lineIsFast, lineRestsFor, tryLine } from './lineSpeed';
import { chatMachineLink, chatWritesEnd } from './machine-link';
import { MAX_AGE_MS, onPaintedChatKept, onPaintedChatsForgotten } from './paintedChat';
import { lastScreenful } from './lastScreenful';
import { keepChatText } from './textAhead';
import { sessionChatRpc, type RpcAnswer } from './transport';
import { wasmCoreBridge } from './wasm-core/bridge';

/** How many chats run. */
const CHATS = 3;
/** So many of them are the ones opened last on this phone; the rest have news or an agent at work. */
const OPENED_LAST = 2;
/** The phone is quiet for this long before a chat starts: no finger on it, and no chat of a screen starts either. */
const QUIET_MS = 2_500;
/**
 * A line is tried for the chats of the list this long after the list came, and after the last touch. Most taps come
 * sooner, and on a slow line even the few messages of a try are in their way. Somebody who comes back to the app, or whose
 * phone connects anew, taps as soon as with a new list.
 */
const TRY_QUIET_MS = 4_000;
/** Something asked of a computer has no answer yet: looked at again so soon. */
const OWED_MS = 500;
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
/** A first read that took this long came over a line that got slower. */
const SLOWER_MS = 1_500;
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

/** The likeliest chat starts first. Then come the rows of all that need them, which take a moment each, then the others that run. */
export function nextWork(
  step: Step | null,
  text: ReturnType<typeof nextText>,
  running: number,
): Step | { text: string } | null {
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
const asked = new Map<string, Asked>();
let timer: ReturnType<typeof setTimeout> | null = null;
let dueAt = 0;
/** The chat whose rows are being read, and what the list said about it when they were asked for. */
let reading: { key: string; activity: string } | null = null;
let awayTimer: ReturnType<typeof setTimeout> | null = null;
let busy = false;
let swappedAt = -Infinity;
/**
 * When a computer's own list came, in place of the one this phone kept, or the wait for a tap began anew. `old`: when the
 * list loaded that was there then, as the next one begins it once more.
 */
const listedAt = new Map<string, { at: number; old?: number | null }>();
let restUntil = 0;
/** Ends the start of a chat that only runs ahead, unless it is the one to be opened. */
let giveWay: ((opened: string) => void) | null = null;

function noteLists(): void {
  for (const [id, { fromCache, loadedAt }] of Object.entries(useInventoryStore.getState().inventoriesByMachineId)) {
    const listed = listedAt.get(id);
    if (fromCache) listedAt.delete(id);
    else if (listed === undefined || (listed.old !== undefined && listed.old !== loadedAt)) {
      listedAt.set(id, { at: Date.now() });
    }
  }
}

/** The person came back to the app, or a computer's connection is a new one. */
function listAnew(ids: Iterable<string>): void {
  const { inventoriesByMachineId } = useInventoryStore.getState();
  for (const id of ids) {
    if (listedAt.has(id)) listedAt.set(id, { at: Date.now(), old: inventoriesByMachineId[id]?.loadedAt ?? null });
  }
}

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

/**
 * How long nothing comes ahead yet because somebody may be waiting for something: a chat or a page that opens, a finger a
 * moment ago, or anything asked of a computer that has no answer, such as the rest of a chat that just opened or a message.
 */
function waitsFor(nowMs: number, quietMs = QUIET_MS): number {
  if (anyRustChatOpening()) return QUIET_MS;
  const owed = enabledMachines(useMachinesStore.getState()).some(
    (machine) => chatMachineLink(machine).current() === 'socket' && linkOwes(machine.id),
  );
  return Math.max(personQuietIn(quietMs, nowMs), owed ? OWED_MS : 0);
}

/** Whether somebody may be waiting for something, or had a finger on the screen less than `quietMs` ago. */
export function somebodyWaits(quietMs: number): boolean {
  return waitsFor(Date.now(), quietMs) > 0;
}

/** How often it is looked whether the person did something meanwhile. */
const WATCH_MS = 100;

/** Whether somebody did something since `began`: a touch, a chat or a page that opens, a message on its way. */
function personActs(machineId: string, began: number): boolean {
  const now = Date.now();
  return personQuietIn(now - began, now) > 0 || anyRustChatOpening() || chatWritesEnd(machineId) !== null;
}

/**
 * What a computer answered about a chat whose rows were not made yet, as somebody did something meanwhile.
 *
 * CDXC:SessionChat 2027-01-02 WHY: making the rows of a long chat keeps the phone busy. A message sent meanwhile took
 * 1.4 s until it stood in its chat, and 0.7 s without that. So it stops for the person, and goes on from this answer
 * once they are quiet: asking again loaded up to 770 KB a second time.
 */
let unread: Unread | null = null;
/** `cut`: as `firstRead` asked for it. */
type Unread = { key: string; activity: string; at: number; epoch: number; cut: unknown; answer: RpcAnswer | null };

/** Has `work` done if nothing else comes ahead now, and lets nothing else start until it is; null otherwise. */
export function inTurn<T>(work: () => Promise<T>): Promise<T> | null {
  if (busy) return null;
  return alone(work).finally(() => later(TEXT_QUIET_MS));
}

/**
 * Brings the kept rows of a chat beside the open one up to date, over a line too slow for more (`besideAhead.ts`): one
 * question for the last screenful, over the connection that is there. Once the person does something it is called off. Null
 * when there is nothing to do, or not yet.
 */
export function keepLastRows(target: RustChatTarget): Promise<void> | null {
  const began = Date.now();
  if (restUntil > began || isBroadcastModeOn()) return null;
  const key = rustChatKey(target);
  const chat = chatsNow().filter((listed) => listed.key === key);
  const due = nextText(chat, noted.textOf, asked, began);
  if (due === null || 'waitMs' in due) return null;
  return inTurn(async () => {
    const { machine } = target;
    const question = { at: began, kept: false };
    asked.set(key, question);
    reading = { key, activity: chat[0]!.activity };
    const off = new AbortController();
    const stopped = (): boolean => {
      if (!off.signal.aborted && personActs(machine.id, began)) off.abort();
      return off.signal.aborted;
    };
    const watch = setInterval(stopped, WATCH_MS);
    try {
      question.kept = await keepChatText(target, {
        stopped,
        ask: (read) => lastScreenful(machine, read, chat[0]!.working, off.signal),
      });
    } finally {
      clearInterval(watch);
      reading = null;
    }
    if (off.signal.aborted) asked.delete(key);
    rested(began);
  });
}

async function step(): Promise<void> {
  if (busy || AppState.currentState !== 'active') return;
  if (wasmCoreBridge.currentPage() === null) return later();
  const now = Date.now();
  if (unread !== null && now - unread.at >= TEXT_AGAIN_MS) unread = null;
  const listed = chatsNow();
  const restOf = (chat: (typeof listed)[number]): number => lineRestsFor(chat.target.machine.id, now);
  // Over a slow line nothing comes ahead, as from a computer out of reach. One that a screen has open costs nothing.
  const chats = listed.map((chat) => (chat.running || restOf(chat) === 0 ? chat : { ...chat, reachable: false }));
  const lineRests = listed.filter((chat) => chat.reachable && !chat.running).map(restOf).filter((ms) => ms > 0);
  const targetOf = (key: string): RustChatTarget => chats.find((chat) => chat.key === key)!.target;
  const upNow = chats.filter((chat) => !chat.asleep);
  const awake = nextStep(upNow, kept, now, swappedAt);
  // One that starts brings its own rows.
  const others = awake !== null && 'start' in awake ? chats.filter((chat) => chat.key !== awake.start) : chats;
  // Broadcast mode keeps no rows (`paintedChat.ts`).
  const text = isBroadcastModeOn() ? null : nextText(others, noted.textOf, asked, now);
  const next = nextWork(awake, text, kept.size);
  if (next === null || 'waitMs' in next) {
    const waitMs = Math.min(next?.waitMs ?? Infinity, ...lineRests);
    return Number.isFinite(waitMs) ? later(Math.max(waitMs, QUIET_MS)) : undefined;
  }
  // The chat that is asked for ahead. One is ended to make room only once the one it is for could start.
  const ahead =
    'text' in next
      ? next.text
      : 'start' in next
        ? next.open === true ? null : next.start
        : next.swap === true
          ? upNow.slice(0, CHATS).find((chat) => chat.reachable && !kept.has(chat.key))!.key
          : null;
  if (ahead !== null) {
    const waitMs = Math.max(waitsFor(now), restUntil - now);
    if (waitMs > 0) return later(waitMs);
    const target = targetOf(ahead);
    if (!lineIsFast(target.machine.id, now)) {
      const listedMs = now - (listedAt.get(target.machine.id)?.at ?? now);
      const earlyMs = Math.max(TRY_QUIET_MS - listedMs, personQuietIn(TRY_QUIET_MS, now));
      if (earlyMs > 0) return later(earlyMs);
      await alone(() => tryLine(target, () => waitsFor(Date.now()) > 0));
      if (!lineIsFast(target.machine.id, Date.now())) rested(now);
      return later(TEXT_QUIET_MS);
    }
  }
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
  const { activity } = chats.find((chat) => chat.key === next.text)!;
  reading = { key: next.text, activity };
  const target = targetOf(next.text);
  const { machine } = target;
  const epoch = pairingEpoch(machine.id);
  const goesOn = unread?.key === next.text && unread.activity === activity && unread.epoch === epoch;
  const read: Unread = goesOn ? unread! : { key: next.text, activity, at: now, epoch, cut: null, answer: null };
  // Before the work: if its chat is opened or forgotten meanwhile, what comes late is not kept.
  unread = read;
  const ask = async (params: Record<string, unknown>): Promise<RpcAnswer> => {
    if (read.answer !== null && read.cut === params.cutToolOutputs) return read.answer;
    read.cut = params.cutToolOutputs;
    return (read.answer = await sessionChatRpc(machine, 'readSessionChat', params));
  };
  let gaveWay = false;
  const stopped = (): boolean => (gaveWay ||= personActs(machine.id, now));
  await alone(async () => {
    const askedAt = Date.now();
    const answered = (): void => {
      if (Date.now() - askedAt > SLOWER_MS) doubtLine(machine.id);
    };
    question.kept = await keepChatText(target, { answered, stopped, ask });
  });
  // It was not the computer's fault, so it doesn't wait as after one that is too slow.
  if (gaveWay) asked.delete(next.text);
  if (unread === read && (!gaveWay || read.answer?.error !== null)) unread = null;
  reading = null;
  rested(now);
  later(TEXT_QUIET_MS);
}

function rested(began: number): void {
  const now = Date.now();
  restUntil = now + Math.min((now - began) * REST, MAX_REST_MS);
}

/** One thing at a time: a change of the list meanwhile starts nothing beside it. */
async function alone<T>(work: () => Promise<T>): Promise<T> {
  busy = true;
  try {
    return await work();
  } finally {
    busy = false;
  }
}

function end(key: string): void {
  kept.get(key)?.release?.();
  kept.delete(key);
}

function endAll(): void {
  unread = null;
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
    notePersonActive();
    giveWay?.(key);
    // It keeps its own rows from now on.
    if (unread?.key === key) unread = null;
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
    unread = null;
    saveNoted();
  });
  AppState.addEventListener('change', (state) => {
    if (awayTimer !== null) clearTimeout(awayTimer);
    awayTimer = state === 'background' ? setTimeout(endAll, AWAY_MS) : null;
    if (state === 'active') listAnew([...listedAt.keys()]);
    later();
  });
  GhostexNative.addListener('onConnectionState', ({ machineId, state }) => {
    if (state === 'connected') listAnew([machineId]);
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
    useInventoryStore.subscribe(() => {
      noteLists();
      later();
    });
    useMachinesStore.subscribe(() => later());
    noteLists();
    later();
  });
}
