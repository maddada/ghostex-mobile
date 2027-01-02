import { useIsFocused, useNavigation } from '@react-navigation/native';
import { useContext, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';

import { assignChatTile, chatTileGroups, defaultChatTiles } from '../../chat/native/composer/chatMenuTiles';
import { Glyph, hasGlyph } from '../../chat/native/composer/icons';
import { TILES_ICONS_ONLY_FONT_SCALE } from '../../chat/native/composer/MenuSheet';
import { ANSWER_TOUCH } from '../../chat/native/cards/AnswerGuard';
import { useConfirmInPlace } from '../../components/common/confirmInPlace';
import {
  useContentTop,
  useFoldDivisions,
  useHeaderPlacement,
  useTwoColumns,
} from '../../components/common/verticalBar/VerticalBarArea';
import { ChevronLeftIcon } from '../../components/terminal/icons';
import { ChatMenuCopy as copy, DuoChromeCopy } from '../../copy';
import { useInventoryStore } from '../../inventory/store';
import { isMachineEnabled, useMachinesStore } from '../../machines/store';
import { sessionMenuIcon } from '../../session-menu/glyphs';
import { entryIcon, sessionMenuLayoutNow, useSessionMenuLayout } from '../../session-menu/layout';
import { useSettingsStore, useWordsInUse } from '../../settings/store';
import { GhostexRadii, GhostexStrokeWidth } from '../../theme/palette';
import { READABLE_COLUMN, SettingsPageEdgesContext, SettingsPageScrollView } from './SettingsControls';
import { useAppearanceHeader } from './useAppearanceHeader';

const known = (id: string): id is keyof typeof copy.labels => Object.hasOwn(copy.labels, id);
const label = (id: string) => (known(id) ? copy.labels[id] : copy.unavailable);

function summaries(
  machines: ReturnType<typeof useMachinesStore.getState>['machines'],
  inventories: ReturnType<typeof useInventoryStore.getState>['inventoriesByMachineId'],
) {
  return machines.filter(isMachineEnabled).map((machine) => inventories[machine.id]?.summary);
}

// WHY: Wait for an explicitly empty division list to keep the outer header off the inner display.
export function useEditorBand() {
  const placement = useHeaderPlacement();
  const divisions = useFoldDivisions();
  const split = useTwoColumns();
  const large = useWindowDimensions().fontScale >= TILES_ICONS_ONLY_FONT_SCALE;
  return placement.kind === 'band' && divisions?.length === 0 && !split && !large ? placement.frame : null;
}

export default function CustomizeMenuPage() {
  const appearance = useAppearanceHeader();
  const navigation = useNavigation();
  const focused = useIsFocused();
  const confirm = useConfirmInPlace(focused);
  const layout = useSessionMenuLayout();
  const machines = useMachinesStore((s) => s.machines);
  const computers = useInventoryStore(useShallow((s) => summaries(machines, s.inventoriesByMachineId)));
  const saved = useSettingsStore((s) => s.settings.chatMenuTiles);
  const slots = saved ?? defaultChatTiles(layout);
  const [selected, select] = useState<number | null>(null);
  const [height, setHeight] = useState(0);
  const [head, setHead] = useState(0);
  const { fontScale } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const placement = useHeaderPlacement();
  const top = useContentTop();
  const split = useContext(SettingsPageEdgesContext) !== null;
  const band = useEditorBand();
  const backHere = band !== null || split || placement.kind === 'top';
  const large = fontScale >= TILES_ICONS_ONLY_FONT_SCALE;
  // Keep the grid still only when the list has room for two controls below it.
  const pinned = head > 0 && height - bottom - head >= 2 * 44 * fontScale;
  const backAbove = !band && (large || (height > 0 && head > 0 && !pinned));
  const ink = { color: appearance.foreground };
  const pressedFill = { backgroundColor: appearance.neutralFillPressed };
  const reset = confirm.isArmed('reset');
  useWordsInUse();

  const choose = (id: string) => {
    confirm.disarm();
    if (!focused || selected === null) return;
    const source = sessionMenuLayoutNow();
    const available = summaries(
      useMachinesStore.getState().machines,
      useInventoryStore.getState().inventoriesByMachineId,
    );
    if (!chatTileGroups(source, available).some((group) => group.ids.includes(id))) return;
    const { settings, setSetting } = useSettingsStore.getState();
    const current = settings.chatMenuTiles ?? defaultChatTiles(source);
    const next = assignChatTile(current, selected, id);
    if (next !== current) setSetting('chatMenuTiles', next);
  };

  const back = backHere ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={DuoChromeCopy.back}
      style={({ pressed }) => [styles.back, pressed && { ...pressedFill, borderRadius: GhostexRadii.control }]}
      onPress={() => {
        confirm.disarm();
        navigation.goBack();
      }}
    >
      <ChevronLeftIcon size={22} color={ink.color} />
    </Pressable>
  ) : null;
  const frame = band && { marginLeft: band.x, width: band.width, paddingTop: band.y, minHeight: top };
  const titleRow = (
    <View style={[styles.titleRow, large && styles.stack, band && styles.band, frame]}>
      {large ? null : backAbove && backHere ? <View style={styles.back} /> : back}
      <Text accessibilityRole="header" style={[styles.title, ink, band && styles.bandTitle]}>
        {copy.title}
      </Text>
      <Pressable
        {...ANSWER_TOUCH}
        accessibilityRole="button"
        accessibilityLabel={reset ? `${copy.reset}. ${copy.confirm}` : copy.reset}
        onPress={() => confirm.press('reset', () => useSettingsStore.getState().setSetting('chatMenuTiles', undefined))}
        style={({ pressed }) => [styles.reset, { backgroundColor: appearance.neutralFill }, pressed && pressedFill]}
      >
        <Text style={[styles.bold, ink]}>{reset ? copy.confirm : copy.reset}</Text>
      </Pressable>
    </View>
  );
  return (
    <SafeAreaView
      edges={placement.kind === 'top' ? ['top'] : []}
      style={[styles.page, { backgroundColor: appearance.page, paddingTop: placement.kind === 'rail' ? top : 0 }]}
    >
      {backAbove ? back : null}
      {band ? titleRow : null}
      <SettingsPageScrollView
        onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}
        stickyHeaderIndices={pinned ? [0] : undefined}
        contentContainerStyle={[READABLE_COLUMN, { paddingBottom: bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
      >
        <View
          onLayout={({ nativeEvent }) => setHead(nativeEvent.layout.height)}
          style={[styles.head, { backgroundColor: appearance.background, borderColor: appearance.border }]}
        >
          {band ? null : titleRow}
          {[0, 4].map((start) => (
            <View key={start} style={styles.row}>
              {slots.slice(start, start + 4).map((id, offset) => {
                const index = start + offset;
                const name = label(id);
                const icon =
                  id === 'expand' ? 'maximize' : id === 'terminalView' ? 'terminal-2' : entryIcon(layout, id);
                return (
                  <Pressable
                    key={index}
                    accessibilityRole="button"
                    accessibilityState={{ selected: selected === index }}
                    accessibilityLabel={copy.position(index + 1, name)}
                    onPress={() => {
                      confirm.disarm();
                      select(index);
                    }}
                    style={({ pressed }) => [
                      styles.tile,
                      {
                        backgroundColor: appearance.panel,
                        borderColor: selected === index ? appearance.accent : 'transparent',
                      },
                      pressed && styles.pressed,
                    ]}
                  >
                    {!known(id) ? (
                      <Text style={[styles.caption, ink]}>{index + 1}</Text>
                    ) : hasGlyph(icon) ? (
                      <Glyph name={icon} size={18} color={ink.color} />
                    ) : (
                      sessionMenuIcon(icon, { size: 18, color: ink.color })
                    )}
                    {large ? null : <Text style={[styles.caption, ink]}>{name}</Text>}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
        <View style={styles.body}>
          {slots.map((id, index) =>
            (large && selected === index) || !known(id) ? (
              <Text key={index} style={[styles.bold, ink]}>
                {index + 1} · {label(id)}
              </Text>
            ) : null,
          )}
          {selected === null ? (
            <Text style={[styles.guide, { color: appearance.muted }]}>{copy.guide}</Text>
          ) : (
            chatTileGroups(layout, computers).map(({ key, title, ids }) => (
              <View key={key} style={styles.group}>
                <Text accessibilityRole="header" style={[styles.groupTitle, { color: appearance.muted }]}>
                  {title}
                </Text>
                <View style={styles.choices}>
                  {ids.map((id) => {
                    const at = slots.indexOf(id);
                    const active = at === selected;
                    const swap = at >= 0 && !active;
                    return (
                      <Pressable
                        key={id}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        accessibilityLabel={label(id)}
                        accessibilityHint={swap ? copy.swap(at + 1) : undefined}
                        onPress={() => choose(id)}
                        style={({ pressed }) => [
                          styles.choice,
                          {
                            backgroundColor: active ? appearance.primaryFill : appearance.neutralFill,
                            borderColor: active ? ink.color : appearance.border,
                          },
                          pressed && (active ? { backgroundColor: appearance.primaryFillPressed } : pressedFill),
                        ]}
                      >
                        <Text
                          style={[styles.caption, { color: active ? ink.color : appearance.muted, fontWeight: '600' }]}
                        >
                          {label(id)}
                          {swap ? ` · ${at + 1}` : ''}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ))
          )}
        </View>
      </SettingsPageScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  back: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' },
  head: { gap: 6, paddingHorizontal: 12, paddingBottom: 10, borderBottomWidth: GhostexStrokeWidth },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, flexWrap: 'wrap' },
  stack: { flexDirection: 'column', alignItems: 'stretch' },
  band: { flexWrap: 'nowrap', paddingVertical: 0 },
  bandTitle: { textAlign: 'left' },
  title: { flexGrow: 1, flexShrink: 1, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  reset: {
    maxWidth: '100%',
    flexShrink: 1,
    minHeight: 44,
    paddingHorizontal: 12,
    justifyContent: 'center',
    borderRadius: GhostexRadii.control,
  },
  bold: { fontSize: 14, fontWeight: '600', textAlign: 'center' },
  row: { flexDirection: 'row', gap: 6 },
  tile: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    paddingVertical: 8,
    paddingHorizontal: 3,
    borderWidth: 2,
    borderRadius: GhostexRadii.card,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  pressed: { opacity: 0.7 },
  caption: { fontSize: 12, textAlign: 'center' },
  body: { padding: 16, gap: 16 },
  guide: { fontSize: 12 },
  group: { gap: 8 },
  groupTitle: { fontSize: 13, fontWeight: '600' },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  choice: {
    minHeight: 44,
    minWidth: 44,
    maxWidth: '100%',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 22,
    borderWidth: GhostexStrokeWidth,
  },
});
