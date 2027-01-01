/**
 * Which chats have their Work panel open, and the way back to it (`WorkPanelFrame.tsx`, drawn by `WorkDock`).
 *
 * CDXC:Coordinators 2026-12-31 DECISION: User, of the phone's Work sheet: "it needs to stay open while I'm dealing with
 * the different ones here", "it takes over the whole screen, even up to the tabs", "the actual look of it and everything
 * should be just like the inbox. It's like an expanded inbox". So the panel is the whole Inbox over the whole screen,
 * with what is for the agent under it, and only its own ×, a back on it or a swipe down at its top closes it. A row that
 * leads into a chat puts it aside, and one back brings it up again where it was. Supersedes the phone's Work sheet of
 * two-line cards, which closed on every open.
 * SEE-ALSO: apps/desktop/src/app/native_chat/work_cards/panel_inbox.rs in the main repo (the computer's panel).
 */
import { create } from 'zustand';

import { str } from '../cards/json';

export type WorkPanels = {
  /** The open panels by their chat's session key; `aside` while the chat under it is looked at. */
  panels: Readonly<Record<string, { aside: boolean }>>;
  /** The chats a panel's row opened, and the chat whose panel that was. */
  openedFrom: Readonly<Record<string, string>>;
};

export const useWorkPanels = create<WorkPanels>(() => ({ panels: {}, openedFrom: {} }));

function without<T>(record: Readonly<Record<string, T>>, drop: (key: string, value: T) => boolean): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([key, value]) => !drop(key, value)));
}

/** Opens a chat's panel, or brings it up again. */
export function openWorkPanel(chat: string): void {
  if (useWorkPanels.getState().panels[chat] === undefined) places.delete(chat);
  useWorkPanels.setState(({ panels }) => ({ panels: { ...panels, [chat]: { aside: false } } }));
}

export function closeWorkPanel(chat: string): void {
  useWorkPanels.setState(({ panels, openedFrom }) => ({
    panels: without(panels, (key) => key === chat),
    openedFrom: without(openedFrom, (_, panel) => panel === chat),
  }));
}

/** The chat under an open panel is to be seen: the panel waits, with its place. */
export function putWorkPanelAside(chat: string): void {
  useWorkPanels.setState(({ panels }) =>
    panels[chat] === undefined ? {} : { panels: { ...panels, [chat]: { aside: true } } },
  );
}

/** A row of `panel`'s panel opened the chat `opened`. */
export function openedFromWorkPanel(opened: string, panel: string): void {
  if (opened === panel) return;
  useWorkPanels.setState(({ openedFrom }) => ({ openedFrom: { ...openedFrom, [opened]: panel } }));
}

/** The chat is no longer on the way back to a panel. */
export function forgetWayToWorkPanel(chat: string): void {
  useWorkPanels.setState(({ openedFrom }) => ({ openedFrom: without(openedFrom, (key) => key === chat) }));
}

export type WorkPanelBack = { kind: 'close' | 'raise' | 'return'; panel: string };

/**
 * What one back does on `chat` while a panel is in it: closes the open one, brings the one put aside up again, or goes
 * back to the panel the chat was opened from. Null: back does what it does without a panel. `chatShown` false while the
 * tab shows its terminal, which has no panel over it.
 */
export function workPanelBack(
  { panels, openedFrom }: WorkPanels,
  chat: string | null,
  openTabs: readonly string[],
  chatShown = true,
): WorkPanelBack | null {
  if (chat === null) return null;
  const own = panels[chat];
  if (own !== undefined && chatShown) return { kind: own.aside ? 'raise' : 'close', panel: chat };
  const from = openedFrom[chat];
  return from !== undefined && panels[from] !== undefined && openTabs.includes(from)
    ? { kind: 'return', panel: from }
    : null;
}

/** Runs one back (`workPanelBack`); `select` brings the panel's chat to the front. */
export function runWorkPanelBack(back: WorkPanelBack, from: string, select: (chat: string) => void): void {
  if (back.kind === 'close') return closeWorkPanel(back.panel);
  openWorkPanel(back.panel);
  if (back.kind === 'return') {
    forgetWayToWorkPanel(from);
    select(back.panel);
  }
}

/** The commands whose answer is in the chat under the panel: a message there, a question's form, the chat box. */
const INTO_THE_CHAT = new Set([
  'showInChat',
  'jumpToQuestion',
  'jumpToWorkCard',
  'sentHistoryJump',
  'insertBoardReference',
  'appendToDraft',
  'previousQuestion',
]);

export function leadsIntoChat(command: unknown): boolean {
  const type = str(command, 'type');
  return INTO_THE_CHAT.has(type) || (type === 'beingBuilt' && str(command, 'op') === 'jump');
}

/** Where each open panel's list is scrolled to, for a panel whose chat was let go of meanwhile (`WarmChats.tsx`). */
const places = new Map<string, number>();
export function noteWorkPanelPlace(chat: string, y: number): void {
  places.set(chat, y);
}
export function workPanelPlace(chat: string): number {
  return useWorkPanels.getState().panels[chat] === undefined ? 0 : (places.get(chat) ?? 0);
}
