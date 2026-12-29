/**
 * New chats whose first message made a worktree or started a cloud box while another chat was on screen. The app stays
 * on that chat, and the move waits here until the user comes back to the new chat's tab, also when that tab's chat was
 * let go of meanwhile (`WarmChats.tsx`).
 */
const waiting = new Map<string, unknown>();

/** `params`: the core's `openAgentSession` with `inPlace`, which names where the chat goes on. */
export function keepChatMove(sessionKey: string, params: unknown): void {
  waiting.set(sessionKey, params);
}

export function takeChatMove(sessionKey: string): unknown {
  const params = waiting.get(sessionKey);
  waiting.delete(sessionKey);
  return params;
}
