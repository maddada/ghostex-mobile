/**
 * Reads the last few chats while the phone has nothing else to do, so that a tap on one shows its newest text with the
 * screen itself, also right after the next start of the app: each runs without a screen until its text is there, and
 * leaves what every chat leaves that was on screen (`paintedChat.ts`, the retained transcript).
 *
 * CDXC:SessionChat 2026-12-31 WHY: rows of a chat never shown on this phone need the chat page, whose start takes seconds
 * right after an app start, and a trip over Android's main thread, which is busy with the new screen. A read costs the
 * computer a few milliseconds and the connection less than 10 KB, so only three are read, one at a time, only over a
 * connection that is up, and again only once a chat has something new.
 */

import { AppState } from 'react-native';

import { useInventoryStore } from '../../inventory/store';
import { attachSessionKey } from '../../terminal/sessions';
import { useMachinesStore } from '../../machines/store';
import { isDemoMachineId } from '../../demo/identity';
import { sessionOpensInChatView } from '../../screens/terminal-screen/session-lookups';
import { acquireRustChatHost, anyRustChatStarting, runningRustChatHost, rustChatKey, type RustChatTarget } from './host';
import { chatMachineLink } from './machine-link';
import { wasmCoreBridge } from './wasm-core/bridge';

/** How many chats, the most recently active first. */
const CHATS = 3;
/** The phone is quiet for this long before a chat is read: no new list, no chat that starts. */
const QUIET_MS = 2_500;
/** A chat whose text doesn't come is left alone until its next activity. */
const GIVE_UP_MS = 8_000;
/** A chat that keeps working is read again no sooner than this. */
const AGAIN_MS = 3 * 60_000;

export type AheadChat = { key: string; activity: string; working: boolean };

/** The next chat to read of the `chats` (newest first), or null: the ones not read since their last activity. */
export function nextToRead<T extends AheadChat>(
  chats: readonly T[],
  read: ReadonlyMap<string, { activity: string; at: number }>,
  nowMs: number,
): T | null {
  for (const chat of chats.slice(0, CHATS)) {
    const last = read.get(chat.key);
    if (last === undefined) return chat;
    if (last.activity !== chat.activity && (!chat.working || nowMs - last.at >= AGAIN_MS)) return chat;
  }
  return null;
}

/** The chats a tap may open now, newest first. A sleeping one says nothing new, and its computer is left alone. */
function chatsNow(): (AheadChat & { target: RustChatTarget })[] {
  const { machines } = useMachinesStore.getState();
  const { inventoriesByMachineId } = useInventoryStore.getState();
  const chats: (AheadChat & { target: RustChatTarget })[] = [];
  for (const machine of machines) {
    const inventory = inventoriesByMachineId[machine.id];
    if (inventory?.summary == null || inventory.fromCache || isDemoMachineId(machine.id)) continue;
    if (chatMachineLink(machine).current() !== 'socket') continue;
    for (const session of inventory.summary.sessions) {
      if (session.isSleeping || !sessionOpensInChatView(attachSessionKey(machine.id, session.sessionId), session)) continue;
      const target = { machine, projectId: session.projectId, sessionId: session.sessionId };
      const activity = session.lastActiveAt || session.lastInteractionAt || session.updatedAt;
      chats.push({ key: rustChatKey(target), activity, working: session.activity === 'working', target });
    }
  }
  return chats.sort((left, right) => (left.activity < right.activity ? 1 : left.activity > right.activity ? -1 : 0));
}

const read = new Map<string, { activity: string; at: number }>();
let timer: ReturnType<typeof setTimeout> | null = null;
let reading = false;

function later(): void {
  if (reading || timer !== null || AppState.currentState !== 'active') return;
  timer = setTimeout(() => {
    timer = null;
    void readNext();
  }, QUIET_MS);
}

async function readNext(): Promise<void> {
  if (AppState.currentState !== 'active' || wasmCoreBridge.currentPage() === null || anyRustChatStarting()) return later();
  const next = nextToRead(chatsNow(), read, Date.now());
  if (next === null) return;
  read.set(next.key, { activity: next.activity, at: Date.now() });
  // On screen, or left a moment ago: it keeps its own text.
  if (runningRustChatHost(next.target) === null) {
    reading = true;
    try {
      await runUntilThere(next.target);
    } finally {
      reading = false;
    }
  }
  later();
}

async function runUntilThere(target: RustChatTarget): Promise<void> {
  const { host, release } = acquireRustChatHost(target);
  await new Promise<void>((resolve) => {
    let stop = (): void => undefined;
    const done = setTimeout(resolve, GIVE_UP_MS);
    const look = (): void => {
      if (!host.live() && host.getState().status !== 'failed') return;
      clearTimeout(done);
      stop();
      resolve();
    };
    stop = host.subscribe(look);
    look();
  });
  release();
}

export function initChatReadAhead(): void {
  useInventoryStore.subscribe(later);
  AppState.addEventListener('change', later);
  later();
}
