/**
 * The chat core as the host drives it: the Rust core as WebAssembly in the hidden WebView
 * (`wasm-core/`). Every call answers through a promise.
 * SEE-ALSO: wasm-core/bridge.ts (CDXC:SessionChat 2026-10-28 DECISION).
 */

import type { ChatCoreEffect, ChatCoreError, ChatCoreQuery } from './core-types';
import type { ChatFrame } from './document';
import { wasmCoreBridge } from './wasm-core/bridge';
import { createWasmChatCore } from './wasm-core/wasmChatCore';

/** One event's effects, or why the core refused it. */
export type HandledEvent = { ok: true; effects: ChatCoreEffect[] } | { ok: false; error: ChatCoreError };

/** What the host has ready for the core to ask: the events that answer an effect, and stored records by `recordName`. */
export type StoredAnswers = {
  readComposerBoot?: string[];
  readRetainedSnapshot?: string[];
  records?: Record<string, string | null>;
};

/** The page's name for a stored record (`storedAnswer` in chat-core.html). */
export const recordName = (key: { store: string; suffix: string }): string => `${key.store}\u0000${key.suffix}`;

export interface ChatCoreBackend {
  /**
   * Applies events in order and answers with the frame after them, in one trip to the page. What the core asks for on the
   * way and `stored` holds is answered there; the rest is in the effects, and the frame is null while a read is among
   * them. Posts before it returns when the page and this chat's core are ready.
   */
  settle(
    events: readonly string[],
    contextJson: string,
    stored: StoredAnswers,
    lastRevision: number | null,
    nowMs: number,
    along: boolean,
  ): Promise<{ handled: HandledEvent[]; frame: ChatFrame | null; lead: number; left: number }>;
  /** Null when the page takes this chat's messages now, else settles once it does. */
  starting(): Promise<unknown> | null;
  /** Drains the frame envelope (`frame` in `core-types.ts`). */
  frame(lastRevision: number | null, nowMs: number): Promise<ChatFrame>;
  /** One of the core's pure helpers, parsed. */
  query(name: ChatCoreQuery, args: readonly unknown[]): Promise<unknown>;
  /** Every core in the WebView is gone (a crash or a reload): rebuild the chat. */
  onLost(listener: () => void): () => void;
  /**
   * The core owes an answer for too long: its page counts as stopped, as when it crashed, so
   * every core in it is lost (`onLost`) and the page starts again.
   */
  stalled(): void;
  dispose(): void;
}

/** A fresh core for one chat. Throws a `ChatCoreError` `unavailable` when it cannot run. */
export function createChatCoreBackend(): ChatCoreBackend {
  return createWasmChatCore();
}

/** Reloads a failed chat-core page so a chat can try starting again. */
export function retryChatCoreBackend(): void {
  wasmCoreBridge.retry();
}
