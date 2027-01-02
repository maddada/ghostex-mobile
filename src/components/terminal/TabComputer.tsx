/**
 * The computer a terminal runs on, at the front of its tab: its icon and, on the selected tab, a small arrow that opens
 * the list of computers (`terminal/terminalComputers.ts`, where the user's decision is). Nothing with one computer.
 */

import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { MachinePickerSheet } from '../../chat/native/composer/MachinePickerSheet';
import { PanesCopy } from '../../copy';
import { t } from '../../i18n';
import { useInventoryStore } from '../../inventory/store';
import { enabledMachines, machineNameById, useMachinesStore } from '../../machines/store';
import type { TerminalTab } from '../../terminal/sessions';
import { isTerminalTab, openTerminalOn, terminalComputers, type TerminalComputer } from '../../terminal/terminalComputers';
import { GhostexPalette } from '../../theme/palette';
import { ComputerIcon } from '../common/computerSearch';
import { showAlert } from '../common/dialog/alert';
import { ChevronDownIcon } from './icons';

export function TabComputer({ tab, selected, color }: { tab: TerminalTab; selected: boolean; color: string }) {
  const several = useMachinesStore((state) => enabledMachines(state).length > 1);
  // Its row says whether an agent runs in it, and comes after the tab.
  const terminal = useInventoryStore((state) => state.inventoriesByMachineId[tab.machineId] !== undefined && isTerminalTab(tab));
  const offline = useInventoryStore((state) => (state.inventoriesByMachineId[tab.machineId]?.lastError ?? null) !== null);
  const [computers, setComputers] = useState<TerminalComputer[] | null>(null);
  const [starting, setStarting] = useState(false);
  if (!several || !terminal) return null;

  const icon = <ComputerIcon machineId={tab.machineId} size={14} color={offline ? GhostexPalette.DANGER : color} />;
  if (!selected) return icon;
  const pick = (computer: TerminalComputer): void => {
    setComputers(null);
    if (computer.machineId === tab.machineId || starting) return;
    setStarting(true);
    void openTerminalOn(tab, computer)
      .catch((error: unknown) => {
        const why = error instanceof Error ? error.message : String(error);
        showAlert(PanesCopy.newTerminalFailed, why, [{ text: 'OK' }]);
      })
      .finally(() => setStarting(false));
  };
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t('Run on')}: ${machineNameById(tab.machineId)}`}
        accessibilityState={{ busy: starting, expanded: computers !== null }}
        hitSlop={{ top: 10, bottom: 10, left: 12, right: 6 }}
        style={({ pressed }) => [styles.button, pressed || starting ? styles.pressed : null]}
        onPress={() => setComputers(terminalComputers(tab))}
      >
        {icon}
        <View style={styles.arrow}>
          <ChevronDownIcon size={10} color={color} />
        </View>
      </Pressable>
      <MachinePickerSheet
        visible={computers !== null}
        machines={computers ?? []}
        currentMachineId={tab.machineId}
        noteOf={(machine) => {
          const home = computers?.find((entry) => entry.machineId === machine.machineId)?.home === true;
          return home && machine.machineId !== tab.machineId ? t('Opens in home folder') : null;
        }}
        onClose={() => setComputers(null)}
        onPick={(machine) => {
          const computer = computers?.find((entry) => entry.machineId === machine.machineId);
          if (computer !== undefined) pick(computer);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  button: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  pressed: { opacity: 0.5 },
  arrow: { opacity: 0.7 },
});
