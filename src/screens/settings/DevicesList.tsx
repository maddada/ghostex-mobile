/**
 * Settings › Devices, under the map: every computer saved on this phone once, with its state, its route and the one
 * button it needs. A tap opens the computer's page, which has its name, connection, screen and Remove
 * (machine-form/ComputerPage.tsx).
 *
 * CDXC:RemoteMachines 2026-12-28 DECISION: User, of Settings › Devices: "if we can somehow look at the layout there to
 * make it make more sense and the actions are clearer". They picked one list of the computers, problems first, for the
 * desktop, and the phone draws the same: a computer's buttons no longer wait under the map for the one tapped last.
 * Supersedes 2026-12-24 ("Gone. The picture above it already shows the same computers"): the list now has what the map
 * can't show. The desktop's list: apps/desktop/src/app/native_sidebar/device_checks/mesh_card.rs in the main repository.
 */

import { useIsFocused } from '@react-navigation/native';
import { useMemo, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ComputerNameText } from '../../broadcast/ComputerName';
import { Masked } from '../../broadcast/Masked';
import { Glyph } from '../../chat/native/cards/icons';
import { usePermissionLabels } from '../../components/permissions/usePermissionLabels';
import { LinkIcon, linkStatusColor } from '../../components/sessions/ConnectionsSheet';
import type { ConnectionEntry } from '../../components/sessions/useConnectionEntries';
import { ConnectionsCopy, RemoteScreenCopy } from '../../copy';
import { isDemoMachine } from '../../demo/identity';
import { useInventoryStore } from '../../inventory/store';
import { LINK_STATUS_ORDER } from '../../machines/linkStatus';
import type { MachineRecord } from '../../machines/store';
import { resolveDevicesCardScreenActionKind } from '../../remoteScreen/entryModel';
import { useMachinesScreenEntries } from '../../remoteScreen/useRemoteScreenHealthAndEntry';
import { useAppearance } from '../../theme/useAppearance';
import { SettingsSearchAnchor } from './search/SettingsSearchAnchor';
import { SectionHeader, SettingsGroup, useRowStyle, useSettingsStyles } from './SettingsControls';

type Action = { label: string; accessibilityLabel: string; onPress: () => void };

export function DevicesList({
  entries,
  hidden,
  openScreen,
  openComputer,
}: {
  entries: readonly ConnectionEntry[];
  /** The computers the user turned off on this phone. */
  hidden: readonly MachineRecord[];
  openScreen: (machineId: string) => void;
  openComputer: (machineId: string) => void;
}) {
  const label = usePermissionLabels();
  const retry = useInventoryStore((state) => state.retryMachine);
  const live = useIsFocused();
  const reachable = useMemo(
    () =>
      entries
        .filter(({ machine, status }) => !isDemoMachine(machine) && (status === 'connected' || status === 'slow'))
        .map(({ machine }) => machine),
    [entries],
  );
  const { entriesByMachineId } = useMachinesScreenEntries(reachable, { live });
  const order = useRef<string[]>([]);
  if (entries.length + hidden.length === 0) return null;
  // Problems first when the page opens. While it is open every row keeps its place, and a new one comes last.
  const places = order.current;
  const byStatus = [...entries].sort(
    (a, b) => LINK_STATUS_ORDER.indexOf(a.status) - LINK_STATUS_ORDER.indexOf(b.status),
  );
  for (const { machine } of byStatus) if (!places.includes(machine.id)) places.push(machine.id);
  const sorted = byStatus.sort((a, b) => places.indexOf(a.machine.id) - places.indexOf(b.machine.id));

  function actionFor(entry: ConnectionEntry, name: string): Action | null {
    const id = entry.machine.id;
    if (entry.status === 'failed') {
      return {
        label: entry.retrying ? ConnectionsCopy.retrying : ConnectionsCopy.retry,
        accessibilityLabel: ConnectionsCopy.retryFor(name),
        onPress: () => void retry(id),
      };
    }
    const kind = resolveDevicesCardScreenActionKind(entriesByMachineId[id]);
    if (kind === 'hidden') return null;
    const text = kind === 'setup' ? RemoteScreenCopy.setUpScreen : RemoteScreenCopy.openScreen;
    return {
      label: text,
      accessibilityLabel: `${text}, ${name}`,
      onPress: () => (kind === 'setup' ? openComputer(id) : openScreen(id)),
    };
  }

  return (
    <>
      <SectionHeader title={ConnectionsCopy.yourComputers} />
      <SettingsGroup>
        {sorted.map((entry) => {
          const name = label(entry.machine, false, undefined, true);
          return (
            <DeviceRow
              key={entry.machine.id}
              machineId={entry.machine.id}
              name={name}
              entry={entry}
              action={actionFor(entry, name)}
              onPress={() => openComputer(entry.machine.id)}
            />
          );
        })}
        {hidden.map((machine) => (
          <DeviceRow
            key={machine.id}
            machineId={machine.id}
            name={label(machine, false, undefined, true)}
            onPress={() => openComputer(machine.id)}
          />
        ))}
      </SettingsGroup>
    </>
  );
}

/** One computer; without `entry` it is one the user turned off on this phone, faded. */
function DeviceRow({
  machineId,
  name,
  entry,
  action,
  onPress,
}: {
  machineId: string;
  name: string;
  entry?: ConnectionEntry;
  action?: Action | null;
  onPress: () => void;
}) {
  const appearance = useAppearance();
  const styles = useSettingsStyles();
  const row = useRowStyle();
  const state = entry === undefined ? ConnectionsCopy.offOnThisPhone : ConnectionsCopy.status[entry.status];
  const detail = entry === undefined ? '' : (entry.reason ?? entry.route);
  return (
    <SettingsSearchAnchor label={name}>
      <View style={[row, list.row, entry === undefined && list.faded]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${name}, ${state}`}
          onPress={onPress}
          style={({ pressed }) => [list.main, pressed && list.pressed]}
        >
          {entry === undefined ? (
            <Glyph name="device-desktop" size={20} color={appearance.foreground} />
          ) : (
            <LinkIcon entry={entry} size={20} color={appearance.foreground} />
          )}
          <View style={styles.linkText}>
            <ComputerNameText machineId={machineId} numberOfLines={1} style={styles.linkTitle}>
              {name}
            </ComputerNameText>
            <View style={list.line}>
              {entry === undefined ? null : (
                <View style={[list.dot, { backgroundColor: linkStatusColor(entry.status, appearance) }]} />
              )}
              <Text numberOfLines={1} style={[styles.linkDescription, list.lineText]}>
                {state}
                {detail.length > 0 ? ' · ' : ''}
                <Masked text={detail} />
              </Text>
            </View>
          </View>
          {action ? null : <Glyph name="chevron-right" size={18} color={appearance.mutedGlyph} />}
        </Pressable>
        {action ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={action.accessibilityLabel}
            disabled={entry?.retrying}
            hitSlop={6}
            onPress={action.onPress}
            style={({ pressed }) => [
              list.button,
              { backgroundColor: appearance.neutralFill, opacity: pressed || entry?.retrying ? 0.6 : 1 },
            ]}
          >
            <Text style={[list.buttonText, { color: appearance.foreground }]}>{action.label}</Text>
          </Pressable>
        ) : null}
      </View>
    </SettingsSearchAnchor>
  );
}

const list = StyleSheet.create({
  row: { minHeight: 60, gap: 10 },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  pressed: { opacity: 0.6 },
  faded: { opacity: 0.55 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  lineText: { flexShrink: 1 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  button: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 10 },
  buttonText: { fontSize: 14, fontWeight: '600' },
});
