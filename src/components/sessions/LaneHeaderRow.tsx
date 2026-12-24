/**
 * A lane of the list in Ghostex Flow's layout (contract/flowLanes.ts), drawn in the header box a project has: the
 * crown of the coordinator it stands for, gold while it has one, the lane's name and one stack of status dots. A tap
 * opens the coordinator, the crown folds the lane, and a long press opens the lane's menu, as the desktop's lane header
 * does (native_sidebar/flow/lane_header.rs). Without a coordinator a tap anywhere folds it.
 */

import { useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type ViewInstance } from 'react-native';

import { useWasmMaskedText } from '../../broadcast/wasmMask';
import { LaneCopy } from '../../copy';
import type { SectionStatusCounts } from '../../contract/grouping';
import type { MenuAnchor } from './ContextMenu';
import { ChevronRightGlyph, CoordinatorGlyph, PlusGlyph } from './icons';
import { ds, inkStyleSheets, inkWash, ROW_RADIUS, SelectedCardOutline, TOUCH_ROW_HEIGHT, useSidebarInk } from './rows';
import { SectionActiveRing, SectionStatusDots } from './SectionKindLabelRow';

export function LaneHeaderRow({
  title,
  hasLead,
  gold,
  collapsed,
  active,
  holdsActive,
  status,
  ringColor,
  onOpen,
  onToggle,
  onMenu,
  children,
}: {
  title: string;
  /** It stands for a chat, which a tap opens. */
  hasLead: boolean;
  /** That chat is a coordinator. */
  gold: boolean;
  collapsed: boolean;
  /** Its coordinator is the open chat. */
  active: boolean;
  /** Closed, with the open chat in it. */
  holdsActive: boolean;
  status: SectionStatusCounts;
  /** The surface behind the row, which overlapping status dots' rings are drawn in. */
  ringColor: string;
  onOpen: () => void;
  onToggle: () => void;
  onMenu: (anchor: MenuAnchor) => void;
  /** Open: what starts a chat here. */
  children?: ReactNode;
}) {
  const rowRef = useRef<ViewInstance | null>(null);
  const ink = useSidebarInk();
  const styles = laneInkStyles(ink);
  const shownTitle = useWasmMaskedText(title);
  const highlighted = active || holdsActive;
  return (
    <View
      ref={rowRef}
      style={[styles.row, highlighted ? styles.rowActive : null]}
    >
      {highlighted ? <SelectedCardOutline /> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: !collapsed }}
        accessibilityLabel={collapsed ? `Show ${shownTitle}'s chats` : `Hide ${shownTitle}'s chats`}
        hitSlop={{ left: ds(4), top: 0, bottom: 0 }}
        style={styles.crown}
        onPress={onToggle}
      >
        <ChevronRightGlyph size={ds(12)} color={ink.muted} rotated={!collapsed} />
        <CoordinatorGlyph size={ds(16)} color={gold ? ink.mainCrown : ink.muted} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={shownTitle}
        accessibilityHint={hasLead ? 'Opens its coordinator' : undefined}
        style={({ pressed }) => [styles.name, pressed && !highlighted ? styles.pressed : null]}
        onPress={hasLead ? onOpen : onToggle}
        onLongPress={() =>
          rowRef.current?.measureInWindow((x, y, width, height) => onMenu({ x, y, width, height }))
        }
      >
        <Text style={styles.title} numberOfLines={1}>
          {shownTitle}
        </Text>
        {holdsActive ? <SectionActiveRing /> : null}
        <SectionStatusDots status={status} ringColor={ringColor} />
      </Pressable>
      {collapsed ? null : children}
    </View>
  );
}

/** New lane, over the lanes. */
export function NewLaneRow({ onPress }: { onPress: () => void }) {
  const ink = useSidebarInk();
  const styles = laneInkStyles(ink);
  return (
    <Pressable
      accessibilityRole="button"
      style={({ pressed }) => [styles.newLane, pressed ? styles.pressed : null]}
      onPress={onPress}
    >
      <PlusGlyph size={ds(16)} color={ink.muted} />
      <Text style={[styles.title, { color: ink.muted }]} numberOfLines={1}>
        {LaneCopy.newLane}
      </Text>
    </Pressable>
  );
}

const laneInkStyles = inkStyleSheets((ink) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      height: TOUCH_ROW_HEIGHT,
      marginLeft: -ds(15),
      marginRight: ds(3),
      paddingRight: ds(6),
      borderRadius: ds(ROW_RADIUS),
    },
    rowActive: { backgroundColor: ink.selected },
    crown: {
      height: TOUCH_ROW_HEIGHT,
      flexDirection: 'row',
      alignItems: 'center',
      gap: ds(5),
      paddingLeft: ds(3),
      paddingRight: ds(5),
    },
    name: {
      flex: 1,
      minWidth: 0,
      height: TOUCH_ROW_HEIGHT,
      flexDirection: 'row',
      alignItems: 'center',
      gap: ds(8),
      paddingLeft: ds(4),
      borderRadius: ds(ROW_RADIUS),
    },
    pressed: { backgroundColor: inkWash(ink, 0.06) },
    newLane: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: ds(9),
      height: TOUCH_ROW_HEIGHT,
      marginHorizontal: ds(3),
      paddingLeft: ds(18),
      borderRadius: ds(ROW_RADIUS),
    },
    title: {
      flexShrink: 1,
      flexGrow: 1,
      minWidth: 0,
      color: ink.text,
      fontSize: ds(15.55),
      fontWeight: '300',
      lineHeight: ds(20),
    },
  }),
);
