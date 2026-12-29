/**
 * Who sent an Inbox item: "From", the agent's logo and the chat's name, on the item's card. A tap
 * opens that chat where the item was sent, without starting its agent. The same is in the item's
 * long-press menu (Go to and its name).
 * SEE-ALSO: the main repo's packages/gx-chat-core/src/extras/inbox_sender.rs (CDXC:Coordinators
 * 2026-12-28 DECISION, the user's words) and apps/desktop/src/app/native_chat/item_sender.rs.
 */

import { Pressable, Text } from 'react-native';

import { PROSE_SIZE, themedStyles } from '../transcript/theme';
import { AgentMark } from './agentMark';
import { obj, str, type JsonRecord } from './json';

export function SenderLine({ row, onOpen }: { row: JsonRecord | null; onOpen: (command: JsonRecord) => void }) {
  const styles = useStyles();
  const sender = obj(row?.sender);
  if (sender === null) return null;
  // An item of this chat says so and opens nothing.
  const open = sender.own === false || sender.own === undefined ? obj(row?.openThread) : null;
  const agent = str(sender, 'agent');
  return (
    <Pressable
      accessibilityRole={open !== null ? 'button' : 'text'}
      accessibilityLabel={open !== null ? `Open the chat: ${str(sender, 'title')}` : undefined}
      disabled={open === null}
      hitSlop={8}
      onPress={() => open !== null && onOpen(open)}
      style={({ pressed }) => [styles.from, pressed && { opacity: 0.6 }]}
    >
      <Text style={styles.word}>From</Text>
      {agent.length > 0 ? <AgentMark icon={agent} size={13} /> : null}
      <Text style={[styles.name, open !== null && styles.link]} numberOfLines={1}>
        {str(sender, 'title')}
      </Text>
    </Pressable>
  );
}

const useStyles = themedStyles((P) => ({
  from: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  word: { flexShrink: 0, fontSize: PROSE_SIZE - 1, color: P.muted },
  name: { flexShrink: 1, minWidth: 0, fontSize: PROSE_SIZE - 1, color: P.muted },
  link: { color: P.cardMuted, textDecorationLine: 'underline' },
}));
