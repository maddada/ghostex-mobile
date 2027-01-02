/**
 * The list of computers in Sort & Filter › Computers and in a project's menu › Computers, and the two places that say
 * some are hidden: the line above the projects and "2 of 3" after a project's name.
 *
 * CDXC:RemoteMachines 2027-01-01 SEE-ALSO: ./shownComputers.ts (the choice), packages/gx-core/src/sidebar_menu/
 * computers.rs (the desktop's list, which this one is alike with). Only stands on every row: a phone has no pointer
 * to bring it out.
 */

import { useState, type ReactElement, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { ComputerNameText } from '../../broadcast/ComputerName';
import { computerLook, useComputerIconsStore } from '../../machines/computerIcons';
import { SidebarPalette } from '../../theme/palette';
import { useAppearance } from '../../theme/useAppearance';
import { ComputerIconGlyph } from './ComputerIconGlyph';
import { ChecksGlyph, ChevronRightGlyph, FilterGlyph, SquareMinusGlyph, SwitchHorizontalGlyph, XGlyph } from './icons';
import { useSidebarInk } from './rows';
import { CheckGlyph } from './unified/glyphs';
import { mostUrgentWait, type ComputerWait, type ListedComputer } from './shownComputers';

/** A list this long gets a search field. */
const MANY_COMPUTERS = 8;

export type ComputerRow = ListedComputer & { label: string; connected: boolean };

const WAIT_COLOR: Record<ComputerWait, string> = {
  approval: SidebarPalette.ROW_FAILED,
  question: SidebarPalette.ROW_QUESTION,
  attention: SidebarPalette.ROW_ATTENTION,
};

/** "2 of 25", or "All". */
export function computersShown(rows: readonly ListedComputer[]): string {
  const shown = rows.filter((row) => !row.hidden).length;
  return shown === rows.length ? 'All' : `${shown} of ${rows.length}`;
}

function WaitDot({ wait }: { wait: ComputerWait | null }) {
  return wait === null ? null : <View style={[styles.dot, { backgroundColor: WAIT_COLOR[wait] }]} />;
}

function ComputerIcon({ machineId, color }: { machineId: string; color: string }) {
  const facts = useComputerIconsStore((state) => state.facts[machineId]);
  return <View style={styles.icon}>{facts === undefined ? null : <ComputerIconGlyph look={computerLook(facts)} size={16} color={color} />}</View>;
}

/** The list; `onChange` hides and shows computers by their ids. */
export function ComputersMenu({
  rows,
  onChange,
}: {
  rows: readonly ComputerRow[];
  onChange: (hide: readonly string[], show: readonly string[]) => void;
}) {
  const appearance = useAppearance();
  const [typed, setTyped] = useState('');
  const [offlineOpen, setOfflineOpen] = useState(false);
  const ids = rows.map((row) => row.machineId);
  const shown = rows.filter((row) => !row.hidden).map((row) => row.machineId);
  const hidden = rows.filter((row) => row.hidden).map((row) => row.machineId);
  const query = typed.trim().toLowerCase();
  const found = rows.filter((row) => row.label.toLowerCase().includes(query));
  const away = found.filter((row) => !row.connected);
  const tool = (label: string, icon: ReactElement, disabled: boolean, onPress: () => void): ReactNode => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tool,
        pressed ? { backgroundColor: appearance.cardActive } : null,
        disabled ? styles.disabled : null,
      ]}
    >
      {icon}
    </Pressable>
  );
  const line = (row: ComputerRow): ReactNode => (
    <View key={row.machineId} style={styles.line}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: !row.hidden }}
        onPress={() => (row.hidden ? onChange([], [row.machineId]) : onChange([row.machineId], []))}
        style={({ pressed }) => [styles.row, pressed ? { backgroundColor: appearance.cardActive } : null]}
      >
        <ComputerIcon machineId={row.machineId} color={appearance.foreground} />
        <ComputerNameText
          machineId={row.machineId}
          numberOfLines={1}
          style={[styles.label, { color: appearance.foreground }, row.connected ? null : styles.away]}
        >
          {row.label}
        </ComputerNameText>
        <WaitDot wait={row.hidden ? row.wait : null} />
        <View style={styles.check}>{row.hidden ? null : <CheckGlyph size={14} color={appearance.foreground} />}</View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Show only ${row.label}`}
        disabled={shown.length === 1 && !row.hidden}
        onPress={() => onChange(ids.filter((id) => id !== row.machineId), [row.machineId])}
        style={({ pressed }) => [
          styles.only,
          pressed ? { backgroundColor: appearance.cardActive } : null,
          shown.length === 1 && !row.hidden ? styles.disabled : null,
        ]}
      >
        <Text style={[styles.onlyText, { color: appearance.muted }]}>Only</Text>
      </Pressable>
    </View>
  );
  return (
    <View>
      {rows.length < MANY_COMPUTERS ? null : (
        <TextInput
          accessibilityLabel="Search"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardAppearance={appearance.light ? 'light' : 'dark'}
          onChangeText={setTyped}
          placeholder="Search"
          placeholderTextColor={appearance.muted}
          style={[
            styles.search,
            { backgroundColor: appearance.input, borderColor: appearance.border, color: appearance.foreground },
          ]}
          value={typed}
        />
      )}
      <View style={styles.tools}>
        {tool('Select all', <ChecksGlyph size={18} color={appearance.foreground} />, hidden.length === 0, () =>
          onChange([], ids),
        )}
        {tool('Deselect all', <SquareMinusGlyph size={18} color={appearance.foreground} />, shown.length === 0, () =>
          onChange(ids, []),
        )}
        {tool('Invert the selection', <SwitchHorizontalGlyph size={18} color={appearance.foreground} />, false, () =>
          onChange(shown, hidden),
        )}
      </View>
      {found.filter((row) => row.connected).map(line)}
      {found.length === 0 ? <Text style={[styles.none, { color: appearance.muted }]}>No computer found</Text> : null}
      {away.length === 0 ? null : query.length > 0 ? (
        away.map(line)
      ) : (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: offlineOpen }}
            onPress={() => setOfflineOpen(!offlineOpen)}
            style={({ pressed }) => [styles.row, pressed ? { backgroundColor: appearance.cardActive } : null]}
          >
            <View style={styles.icon}>
              <ChevronRightGlyph size={14} color={appearance.muted} rotated={offlineOpen} />
            </View>
            <Text style={[styles.label, { color: appearance.muted }]}>Offline</Text>
            <WaitDot wait={offlineOpen ? null : mostUrgentWait(away.map((row) => (row.hidden ? row.wait : null)))} />
            <Text style={[styles.onlyText, { color: appearance.muted }]}>{away.length}</Text>
          </Pressable>
          {offlineOpen ? away.map(line) : null}
        </>
      )}
    </View>
  );
}

/** The line above the projects while computers are hidden: a tap opens the list, its X shows them all. */
export function ComputersLine({
  rows,
  onOpen,
  onShowAll,
}: {
  rows: readonly ListedComputer[];
  onOpen: () => void;
  onShowAll: () => void;
}) {
  const ink = useSidebarInk();
  const wait = mostUrgentWait(rows.map((row) => (row.hidden ? row.wait : null)));
  const text = `${computersShown(rows)} computers`;
  return (
    <View style={[styles.bar, { backgroundColor: ink.light ? 'rgba(38,38,38,0.06)' : 'rgba(200,205,213,0.08)' }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={wait === null ? text : `${text}. A hidden chat needs you`}
        onPress={onOpen}
        style={styles.barOpen}
      >
        <FilterGlyph size={16} color={ink.muted} />
        <Text style={[styles.barText, { color: ink.text }]} numberOfLines={1}>
          {text}
        </Text>
        <WaitDot wait={wait} />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Show every computer" onPress={onShowAll} style={styles.barEnd}>
        <XGlyph size={16} color={ink.muted} />
      </Pressable>
    </View>
  );
}

/** "2 of 3" after the name of a project that hides some of its computers. */
export function ProjectComputers({
  rows,
  title,
  onOpen,
}: {
  rows: readonly ListedComputer[] | undefined;
  title: string;
  onOpen: () => void;
}) {
  const ink = useSidebarInk();
  if (rows === undefined || !rows.some((row) => row.hidden)) return null;
  const text = computersShown(rows);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}: ${text} computers`}
      hitSlop={10}
      onPress={onOpen}
      style={styles.count}
    >
      <WaitDot wait={mostUrgentWait(rows.map((row) => (row.hidden ? row.wait : null)))} />
      <Text style={[styles.onlyText, { color: ink.muted }]}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  dot: { width: 8, height: 8, borderRadius: 4 },
  icon: { width: 20, alignItems: 'center', justifyContent: 'center' },
  search: {
    marginHorizontal: 4,
    marginBottom: 6,
    height: 40,
    paddingHorizontal: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    fontSize: 15,
  },
  tools: { flexDirection: 'row', gap: 4, paddingHorizontal: 4, paddingBottom: 4 },
  tool: { width: 44, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  disabled: { opacity: 0.35 },
  line: { flexDirection: 'row', alignItems: 'center' },
  row: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  label: { flex: 1, minWidth: 0, fontSize: 14, lineHeight: 19 },
  away: { opacity: 0.6 },
  check: { width: 16, alignItems: 'center' },
  only: { height: 44, paddingHorizontal: 10, justifyContent: 'center', borderRadius: 8 },
  onlyText: { fontSize: 12, lineHeight: 17 },
  none: { paddingHorizontal: 12, paddingVertical: 12, fontSize: 13 },
  bar: { flexDirection: 'row', alignItems: 'center', borderRadius: 10, marginBottom: 8 },
  barOpen: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 12 },
  barText: { flexShrink: 1, fontSize: 14, lineHeight: 19 },
  barEnd: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  count: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 0 },
});
