/**
 * The session tabs' chats, kept warm: the selected tab's chat and the chats of the few tabs selected before it stay
 * mounted, so going back to one of them (a tap on its tab, a swipe on the transcript) shows it at once, where it was
 * scrolled, with only the events that came in meanwhile applied.
 *
 * CDXC:SessionChat 2026-11-12 DECISION:
 * User: with several session tabs open, swiping or tapping between them "reloads each chat from scratch every time:
 * blank/loading, re-fetch, re-render, scroll jump"; switching is to be instant, chats kept warm. Before this, the
 * terminal screen keyed its one chat by the selected tab, so every switch unmounted the chat and the last holder of its
 * Rust core disposed it (the core, its live read, its transcript); the next visit started a new core, read the
 * retained transcript, waited for the computer's first answer and drew the list again from its newest rows. Now the
 * last {@link WARM_CHAT_LIMIT} chats by recency stay mounted: the selected one as before, the others parked
 * (`NativeChatScreen`'s `parked`): at full size behind it, drawing nothing and taking no touches, their core told they
 * are hidden (clocks held, the document assembled at most once a second), their loops stopped (`chatShown.ts`), their
 * live read still running. The least recently selected beyond the limit closes, as every chat closed before, which
 * bounds what the warm ones hold; a closed tab's chat closes at once.
 *
 * CDXC:SessionChat 2027-01-01 DECISION: User, of swiping between tabs: "I want it to be very smooth and ready". The
 * chats of the two tabs right beside the selected one are mounted before anybody goes there (`useChatsAhead`), parked
 * like the others, and a swipe shows them beside it (`chatPager.tsx`). They count within the same limit, before the
 * ones selected earlier.
 *
 * CDXC:SessionChat 2027-01-01 WHY: one exception from that, chosen by the agent who leads this work, not by the user: over
 * a line known to be slow the two are mounted but don't load, as a message would wait seconds behind them
 * (`besideAhead.ts`). A swipe shows the rows the phone keeps of them there, or their title, and they start once their tab
 * is selected.
 *
 * SEE-ALSO: src/screens/TerminalScreen.tsx (what each chat is given), src/chat/rust/host.ts (`setShown`, one host per
 * chat), src/screens/terminal-screen/chatsBeside.ts (which chats may be mounted ahead).
 */

import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import type { PanGesture } from 'react-native-gesture-handler';

import type { MachineConnectionTarget } from '../../machines/credentials';
import { besideMayLoad, lineIsSlow } from '../rust/besideAhead';
import { anyRustChatOpening, rustChatKey } from '../rust/host';
import { ChatPagerView, ChatSheet, type ChatPager } from './chatPager';

/** How many chats stay mounted: the selected tab's, the two beside it and the ones selected just before it. */
export const WARM_CHAT_LIMIT = 4;

/** How long the chat on screen has been open, and how long no finger was on it, before one beside it is mounted. */
const SETTLED_MS = 700;
const UNTOUCHED_MS = 400;
const LOOK_MS = 100;
/** How often it is looked whether the line is fast enough, and whether a slow one got faster. */
const LOOK_LINE_MS = 250;
const LOOK_SLOW_MS = 1_000;

/** One tab's chat: which chat it is, as the selected tab last gave it. */
export type WarmChatTarget = {
  /** The tab's session key, the chat's identity here. */
  sessionKey: string;
  machine: MachineConnectionTarget;
  projectId: string;
  sessionId: string;
};

/** The tab before or after the selected one. */
export type TabBeside = {
  sessionKey: string;
  /** Its chat, or null where its terminal shows. */
  chat: WarmChatTarget | null;
  /** Whether that chat may be mounted before anybody goes there. */
  ahead: boolean;
};

type Props = {
  /** The selected tab, whatever it shows. */
  selectedKey: string | null;
  /** The selected tab's chat, or null while it has none (a terminal-only tab, a chat shown in a pane). */
  active: WarmChatTarget | null;
  /** Whether that is a new chat nobody wrote in: no text of it is to come, so the ones beside it don't wait for any. */
  activeIsNew: boolean;
  /** Whether that chat is on screen, rather than mounted for later behind its terminal. */
  shown: boolean;
  /** The next tab first, then the one before. */
  beside: readonly TabBeside[];
  /** The session keys of the open tabs: a chat whose tab closed goes at once. */
  openKeys: readonly string[];
  /** A chat that must not be mounted here (it is shown in a pane, which holds its own screen of it). */
  excludeKey?: string | null;
  limit?: number;
  pager: ChatPager;
  pan: PanGesture;
  /** When a finger last touched the text, and whether a swipe began. */
  finger: Finger;
  /**
   * Draws one chat: `parked` for every chat but the selected one. The element must be the same memoized component for a
   * chat parked or not, so that selecting it again keeps it mounted and a parked one is not drawn again with the screen.
   * Until it `starts`, a parked one only shows its saved rows.
   */
  render: (target: WarmChatTarget, parked: boolean, starts: boolean) => ReactNode;
  /** What a swipe shows of a tab beside whose chat is not mounted. */
  renderEmpty: (tab: TabBeside) => ReactNode;
};

/** What `useChatPager` tells of the finger: `at` since when nothing of it came, `swipe` for a swipe that just began. */
export type Finger = { at: number; swipe: (() => void) | null };

type Entry = { target: WarmChatTarget; order: number };

/**
 * Which of the chats beside may be mounted now, and which mounted ones may not start yet. One after the other, once the
 * chat on screen stands still and no finger is on it; at once when a swipe begins that would show one.
 *
 * CDXC:SessionChat 2027-01-01 WHY: they waited for the first answer of the computer to the chat on screen, so that
 * nothing takes its time. A swipe within two seconds after an opening showed an empty place. Drawing them from their
 * saved rows asks the computer for nothing, so only their start waits for that now, and for a line that isn't slow.
 */
function useChatsAhead(
  activeKey: string | null,
  shown: boolean,
  beside: readonly TabBeside[],
  openKeys: readonly string[],
  finger: Finger,
  newChat: string | null,
  /** The chat when it is mounted already. */
  mounted: (sessionKey: string) => WarmChatTarget | undefined,
): { ahead: readonly string[]; waiting: readonly string[] } {
  const [ready, setReady] = useState<readonly string[]>([]);
  // Mounted ahead and not started. Also once its tab is no longer beside the selected one: it stays mounted for a while.
  const [waiting, setWaiting] = useState<readonly string[]>([]);
  const wanted = shown ? beside.filter((tab) => tab.chat !== null && tab.ahead) : [];
  const next = wanted.find((tab) => !ready.includes(tab.sessionKey))?.sessionKey ?? null;
  const all = wanted.map((tab) => tab.sessionKey).join('\n');
  const waits = waiting.join('\n');
  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = Date.now();
  }, [activeKey, shown]);
  useEffect(() => {
    if (next === null && waits === '') return undefined;
    const besides = all.split('\n');
    const add = (more: readonly string[]): void => {
      const fresh = more.filter((key) => mounted(key) === undefined);
      if (fresh.length > 0) setWaiting((keys) => [...new Set([...keys, ...fresh])]);
      setReady((keys) => [...new Set([...keys, ...more])]);
    };
    /** One that isn't mounted any more is not waited for. */
    const mayStart = (key: string): boolean => {
      const chat = mounted(key);
      return chat === undefined || (besides.includes(key) ? besideMayLoad(chat) : !lineIsSlow(chat));
    };
    let timer: ReturnType<typeof setTimeout>;
    const look = (): void => {
      timer = setTimeout(look, LOOK_MS);
      const now = Date.now();
      if (AppState.currentState !== 'active' || now - shownAt.current < SETTLED_MS) return;
      if (now - finger.at < UNTOUCHED_MS) return;
      if (next !== null) return startTransition(() => add([next]));
      if (anyRustChatOpening(newChat)) return;
      const behind = waits.split('\n');
      const isBeside = (key: string): boolean => besides.includes(key);
      const start = [...behind.filter(isBeside), ...behind.filter((key) => !isBeside(key))].find(mayStart);
      if (start !== undefined) return setWaiting((keys) => keys.filter((key) => key !== start));
      // It is the line they wait for.
      const slow = behind.every((key) => lineIsSlow(mounted(key)!));
      clearTimeout(timer);
      timer = setTimeout(look, slow ? LOOK_SLOW_MS : LOOK_LINE_MS);
    };
    timer = setTimeout(look, LOOK_MS);
    const swipe = (): void => add(besides);
    finger.swipe = swipe;
    return () => {
      clearTimeout(timer);
      if (finger.swipe === swipe) finger.swipe = null;
    };
  }, [next, waits, all, finger, newChat, mounted]);
  const openOnes = ready.filter((key) => wanted.some((tab) => tab.sessionKey === key));
  if (openOnes.length !== ready.length) setReady(openOnes);
  const stillWaiting = waiting.filter((key) => key !== activeKey && openKeys.includes(key));
  if (stillWaiting.length !== waiting.length) setWaiting(stillWaiting);
  return { ahead: openOnes, waiting: stillWaiting };
}

/** The chats that stay mounted, most wanted first: the selected tab's, those beside it, then the ones selected last. */
export function warmEntries(
  before: readonly Entry[],
  active: WarmChatTarget | null,
  beside: readonly WarmChatTarget[],
  keep: (sessionKey: string) => boolean,
  limit: number,
  nextOrder: () => number,
): { entries: Entry[]; recent: Entry[] } {
  const known = new Map(before.map((entry) => [entry.target.sessionKey, entry]));
  const entryOf = (target: WarmChatTarget): Entry => ({
    target,
    order: known.get(target.sessionKey)?.order ?? nextOrder(),
  });
  const entries: Entry[] = active !== null && keep(active.sessionKey) ? [entryOf(active)] : [];
  const has = (key: string): boolean => entries.some((entry) => entry.target.sessionKey === key);
  for (const target of beside) {
    if (!keep(target.sessionKey) || has(target.sessionKey)) continue;
    entries.push(known.get(target.sessionKey) ?? entryOf(target));
  }
  for (const entry of before) if (keep(entry.target.sessionKey) && !has(entry.target.sessionKey)) entries.push(entry);
  const mounted = entries.slice(0, Math.max(1, limit));
  // By when each was last selected, which the ones beside don't change.
  const first = mounted.filter((entry) => entry.target.sessionKey === active?.sessionKey);
  const earlier = before.flatMap((entry) =>
    mounted.filter((kept) => kept.target.sessionKey === entry.target.sessionKey && !first.includes(kept)),
  );
  const fresh = mounted.filter((entry) => !first.includes(entry) && !earlier.includes(entry));
  return { entries: mounted, recent: [...first, ...earlier, ...fresh] };
}

export default function WarmChats({
  active,
  activeIsNew,
  selectedKey,
  shown,
  beside,
  openKeys,
  excludeKey = null,
  limit = WARM_CHAT_LIMIT,
  pager,
  pan,
  finger,
  render,
  renderEmpty,
}: Props) {
  const newChat = activeIsNew && active !== null ? rustChatKey(active) : null;
  // Worked out during render, so a selected chat is mounted (or shown) in the same commit as the tab change; the same
  // inputs always give the same list.
  const recent = useRef<Entry[]>([]);
  const isMounted = useCallback(
    (key: string) => recent.current.find(({ target }) => target.sessionKey === key)?.target,
    [],
  );
  const activeKey = active?.sessionKey ?? null;
  const { ahead, waiting } = useChatsAhead(activeKey, shown, beside, openKeys, finger, newChat, isMounted);
  const order = useRef(0);
  const open = new Set(openKeys);
  const warm = new Set(recent.current.map((entry) => entry.target.sessionKey));
  const { entries, recent: byRecency } = warmEntries(
    recent.current,
    active,
    beside.flatMap(({ sessionKey, chat }) =>
      chat !== null && (ahead.includes(sessionKey) || warm.has(sessionKey)) ? [chat] : [],
    ),
    (key) => key !== excludeKey && (open.has(key) || key === active?.sessionKey),
    limit,
    () => order.current++,
  );
  // Only once it is drawn: a chat that is mounted ahead may be given up half way for something the user did.
  useLayoutEffect(() => {
    recent.current = byRecency;
  });

  // In a fixed order (first mounted first), so a switch moves no native view.
  const mounted = [...entries].sort((left, right) => left.order - right.order);
  const swipes = shown && openKeys.length > 1;
  const empty = !swipes
    ? []
    : beside.filter(
        (tab) => tab.chat === null || !entries.some((entry) => entry.target.sessionKey === tab.sessionKey),
      );
  return (
    <ChatPagerView pager={pager} pan={pan} enabled={swipes}>
      {empty.map((tab) => (
        <ChatSheet key={`empty:${tab.sessionKey}`} pager={pager} sessionKey={tab.sessionKey} active={false}>
          {renderEmpty(tab)}
        </ChatSheet>
      ))}
      {mounted.map(({ target }) => {
        const key = target.sessionKey;
        const selected = key === active?.sessionKey;
        // The chat of a tab that shows its terminal now stays warm, but a swipe to that tab doesn't show it.
        // Nor does the selected tab itself once it has no chat to show: its terminal stands there.
        const hidden = empty.some((tab) => tab.sessionKey === key) || (active === null && key === selectedKey);
        return (
          <ChatSheet key={key} pager={pager} sessionKey={key} active={selected} hidden={hidden}>
            {render(target, !selected, !waiting.includes(key))}
          </ChatSheet>
        );
      })}
    </ChatPagerView>
  );
}
