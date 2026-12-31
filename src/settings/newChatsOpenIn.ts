/**
 * New chats open in (`sessionChatDetailedView`): the view a chat with no view of its own opens in, Summary, Normal or
 * Detailed. Saved as the computer saves it (`packages/settings-catalog/src/new_chats_open_in.rs` in the main repo):
 * `false` is Normal, `true` is Detailed and Summary is the word, so an app from before Summary reads Normal.
 */
export type ChatViewLevel = 'summary' | 'normal' | 'detailed';
export type NewChatsOpenIn = boolean | 'summary';

export const NEW_CHATS_OPEN_IN_OPTIONS: readonly { value: ChatViewLevel; label: string }[] = [
  { value: 'summary', label: 'Summary' },
  { value: 'normal', label: 'Normal' },
  { value: 'detailed', label: 'Detailed' },
];

/** The view a saved value names. */
export function newChatsView(saved: NewChatsOpenIn): ChatViewLevel {
  if (saved === 'summary') return 'summary';
  return saved ? 'detailed' : 'normal';
}

/** What the settings hold for `view`. */
export function savedNewChatsView(view: ChatViewLevel): NewChatsOpenIn {
  return view === 'summary' ? 'summary' : view === 'detailed';
}

/** A stored value of any age; `fallback` for anything the setting does not take. */
export function readNewChatsOpenIn(value: unknown, fallback: boolean): NewChatsOpenIn {
  return value === 'summary' || typeof value === 'boolean' ? value : fallback;
}

/**
 * The switch under the View menu's three views, Always use this view: `on` while New chats open in is this chat's
 * view, `opensIn` what a tap makes it (off goes back to Normal). Null in a Normal chat while the setting says Normal,
 * where there is nothing to change. The desktop's is `always_use_view_row` in `native_chat/actions.rs`.
 *
 * CDXC:SessionChat 2026-12-30 DECISION:
 * User (Q3691): "add toggle in the picker to always use a view setting", and of the phone (Q3765): "Yes, on the phone too".
 */
export function alwaysUseView(level: ChatViewLevel, saved: NewChatsOpenIn): { on: boolean; opensIn: ChatViewLevel } | null {
  const on = newChatsView(saved) === level;
  if (on && level === 'normal') return null;
  return { on, opensIn: on ? 'normal' : level };
}
