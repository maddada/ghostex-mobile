/**
 * Agent replies in a bubble (`chatLook.agentBubble`, gx-chat-core `transcript/chat_look.rs`): a turn's final reply
 * (an id in `finalIds`) draws its words inside a bubble shaped like your message bubble, on a neutral grey so it
 * reads apart from your bubble's blue; its thinking, tool calls and cards stay outside it. Port of desktop
 * `agent_reply_bubble.rs`, with its tones.
 *
 * CDXC:SessionChat 2026-12-09 SEE-ALSO:
 * packages/gx-chat-core/src/transcript/chat_look.rs (the user decision), packages/gx-chat-core/visual/agent-reply-bubble.json (the
 * tones below), apps/desktop/src/app/native_chat/agent_reply_bubble.rs (the desktop draws the same bubble).
 */

import type { ReactNode } from 'react';
import { View } from 'react-native';

import { GhostexUiScale } from '../../../theme/palette';
import { useHasScreenArtBackdrop } from '../../../theme/ScreenArtBackdrop';
import { stepTowardHex } from '../../../theme/sidebarAppearance';
import type { ChatLook } from '../../rust/document';
import type { TranscriptTheme } from './theme';

/** `packages/gx-chat-core/visual/agent-reply-bubble.json`. */
const BUBBLE = {
  padding: 12,
  lift: { dark: 0.045, light: 0.045 },
  glassWash: { dark: 0.07, light: 0.05 },
};

/** Agent replies in a bubble is on. */
export function agentBubble(look: ChatLook): boolean {
  return look.agentBubble === true;
}

/** The bubble's fill: a step off the chat background, or a see-through wash while the theme's artwork shows behind the chat. */
function bubbleFill(theme: TranscriptTheme, art: boolean): string {
  if (art) {
    return theme.light ? `rgba(0,0,0,${BUBBLE.glassWash.light})` : `rgba(255,255,255,${BUBBLE.glassWash.dark})`;
  }
  return stepTowardHex(theme.background, !theme.light, theme.light ? BUBBLE.lift.light : BUBBLE.lift.dark);
}

/** `children` (a reply's words) inside the agent reply bubble, across the reply's column. */
export function AgentReplyBubble({ theme, children }: { theme: TranscriptTheme; children: ReactNode }) {
  const art = useHasScreenArtBackdrop(theme.light);
  return (
    <View
      style={{
        alignSelf: 'stretch',
        minWidth: 0,
        borderRadius: GhostexUiScale.chat,
        padding: BUBBLE.padding,
        backgroundColor: bubbleFill(theme, art),
      }}
    >
      {children}
    </View>
  );
}
