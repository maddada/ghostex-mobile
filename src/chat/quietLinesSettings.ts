/**
 * What a phone with a choice of its own (`chatQuietView` in the settings) tells the chat core about the quiet lines: the
 * work between two replies folds into one line, the running turn's too until it is tapped. A phone without one sends
 * nothing, and each chat follows its computer's Expand the last turn. A core from before 2026-12-30 reads
 * `coordinators`, `chats` and `calm` too; the user's decision is in gx-chat-core `transcript/quiet_view.rs`.
 */
export const QUIET_LINES = { coordinators: true, chats: true, expandLast: false, calm: false } as const;
export type QuietLines = typeof QUIET_LINES;
