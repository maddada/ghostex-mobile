/**
 * Ghostex AI's one row outside the project list's own rows: `ChiefRow` above the list of a computer without a home
 * project, and `ChiefPlaceholderRow` before its first open. With a home project its row is a `ChatRow` with the flower
 * (ProjectList.tsx). A tap opens the chat (contract/chief.ts, CDXC:Chief 2026-12-28 there).
 */

import { Pressable, StyleSheet, Text, View } from 'react-native';

import { CHIEF_LABEL, chiefCounts, chiefHasDot as hasDot, type ChiefRowModel } from '../../contract/chief';
import type { GhostexSession } from '../../contract/mobileSummary';
import { SessionsMenuCopy } from '../../copy/sessionsMenu';
import { FlowerGlyph } from './icons';
import { AwayDim, useAway, useAwayValue } from './AwayMark';
import { CHAT_ROW_HEIGHT, LIST_ARROW, LIST_GAP, LIST_ICON, LIST_MARGIN } from './ChatRow';
import { inkStyleSheets, inkWash, useSidebarInk } from './rows';
import StatusDotStack from './StatusDotStack';

export { CHIEF_LABEL, CHIEF_NAME } from '../../contract/chief';

export default function ChiefRow({
  row,
  onOpen,
  onPickAgent,
  onMenu,
}: {
  row: ChiefRowModel;
  /** Opens Ghostex AI's chat. */
  onOpen: (row: ChiefRowModel & { session: GhostexSession }) => void;
  /** Its first open. */
  onPickAgent: (machineId: string) => void;
  /** Long press: New Chat, Earlier Chats, Change Agent. */
  onMenu: (row: ChiefRowModel) => void;
}) {
  const ink = useSidebarInk();
  const styles = chiefStyles(ink);
  const away = useAwayValue(row.machineId, useAway(row.machineId));
  const { session } = row;
  const counts = session === null ? null : chiefCounts(session);
  return (
    <View style={styles.block}>
      <AwayDim machineId={row.machineId}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={CHIEF_LABEL}
          accessibilityValue={away}
          onPress={() => (session === null ? onPickAgent(row.machineId) : onOpen({ ...row, session }))}
          onLongPress={() => onMenu(row)}
          style={({ pressed }) => [styles.header, pressed ? styles.pressed : null]}
        >
          <View style={styles.icon}>
            <FlowerGlyph size={LIST_ICON} color={ink.muted} />
          </View>
          <Text numberOfLines={1} style={styles.title}>
            {CHIEF_LABEL}
          </Text>
          {session === null ? <Text style={styles.hint}>{SessionsMenuCopy.askAnything}</Text> : null}
          {counts !== null && hasDot(counts) ? <StatusDotStack {...counts} ringColor={ink.chipCard} /> : null}
        </Pressable>
      </AwayDim>
    </View>
  );
}

const chiefStyles = inkStyleSheets((ink) =>
  StyleSheet.create({
    /** From edge to edge, like the project list under it (the page pads 12). */
    block: { marginTop: 6, marginHorizontal: -12 },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: CHAT_ROW_HEIGHT,
      // Its icon stands under the projects' icons, which have an arrow before them.
      paddingLeft: LIST_MARGIN + LIST_ARROW + LIST_GAP,
      paddingRight: LIST_MARGIN,
      gap: LIST_GAP,
    },
    pressed: { backgroundColor: inkWash(ink, 0.06) },
    icon: { width: LIST_ICON, alignItems: 'center' },
    title: { flex: 1, minWidth: 0, color: ink.selectedText, fontSize: 17, lineHeight: 22, fontWeight: '600' },
    hint: { color: ink.muted, fontSize: 14, lineHeight: 19 },
    /** In the list, as the opened row's name (`ChatRow`). */
    listTitle: { flex: 1, minWidth: 0, color: ink.selectedText, fontSize: 17, lineHeight: 22 },
  }),
);

/** The list's Ghostex AI row before its first open: a tap starts it on the computer's default agent. */
export function ChiefPlaceholderRow({ onPress, onLongPress }: { onPress: () => void; onLongPress: () => void }) {
  const ink = useSidebarInk();
  const styles = chiefStyles(ink);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${CHIEF_LABEL}: ask anything`}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [styles.header, pressed ? styles.pressed : null]}
    >
      <View style={styles.icon}>
        <FlowerGlyph size={LIST_ICON} color={ink.muted} />
      </View>
      <Text numberOfLines={1} style={styles.listTitle}>
        {CHIEF_LABEL}
      </Text>
      <Text style={styles.hint}>{SessionsMenuCopy.askAnything}</Text>
    </Pressable>
  );
}
