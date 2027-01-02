/**
 * The tray's machine chip list: the computers that have the draft's project. One that can't be
 * reached keeps its row, dimmed and not pressable (gx-core `default_machine` never starts there). A
 * started chat's list (the where pill's sheet, `chatMove.ts`) also names the computers without the
 * project, dimmed the same way.
 */

import { FlatList, Pressable, Text, View } from 'react-native';

import { ComputerIcon, useComputerSearch } from '../../../components/common/computerSearch';
import { useSheetMount } from '../../../components/common/useSheetMount';
import type { UnifiedChoiceMachine } from '../../../contract/unified/choices';
import { themedStyles, useTranscriptTheme } from '../transcript/theme';
import { Sheet } from './Sheet';
import { ComputerNameText } from '../../../broadcast/ComputerName';

type MachinePickerSheetProps = {
  visible: boolean;
  machines: UnifiedChoiceMachine[];
  currentMachineId: string | null;
  title?: string;
  /** What a computer that can be picked says of itself. */
  noteOf?: (machine: UnifiedChoiceMachine) => string | null;
  onClose: () => void;
  onPick: (machine: UnifiedChoiceMachine) => void;
};

export function MachinePickerSheet(props: MachinePickerSheetProps) {
  const { mounted, done } = useSheetMount(props.visible);
  return mounted ? <MachinePickerSheetBody {...props} onAfterClose={done} /> : null;
}

function MachinePickerSheetBody({
  visible,
  machines,
  currentMachineId,
  title = 'Run on',
  noteOf,
  onClose,
  onPick,
  onAfterClose,
}: MachinePickerSheetProps & { onAfterClose: () => void }) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const search = useComputerSearch(machines.length, visible);
  return (
    <Sheet visible={visible} onClose={onClose} onAfterClose={onAfterClose} title={title} maxHeight="50%">
      {search.field === null ? null : <View style={styles.search}>{search.field}</View>}
      <FlatList
        keyboardShouldPersistTaps="handled"
        data={machines.filter((machine) => search.matches(machine.label))}
        keyExtractor={(machine) => machine.machineId}
        renderItem={({ item }) => {
          const on = item.machineId === currentMachineId;
          const missing = item.projectId.length === 0;
          const away = missing || !item.connected;
          const note = away ? (missing ? "Project isn't there" : 'Not connected') : noteOf?.(item);
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={item.label}
              accessibilityState={{ disabled: away, selected: on }}
              disabled={away}
              onPress={() => onPick(item)}
              style={({ pressed }) => [styles.row, pressed ? styles.pressed : null, away ? styles.away : null]}
            >
              <ComputerIcon machineId={item.machineId} size={16} color={P.muted} />
              <ComputerNameText machineId={item.machineId} numberOfLines={1} style={[styles.label, on ? styles.labelOn : null]}>
                {item.label}
              </ComputerNameText>
              {note ? <Text style={styles.note}>{note}</Text> : null}
            </Pressable>
          );
        }}
      />
    </Sheet>
  );
}

const useStyles = themedStyles((P) => ({
  search: { paddingHorizontal: 12, paddingBottom: 8 },
  row: { minHeight: 44, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  pressed: { backgroundColor: P.border },
  away: { opacity: 0.45 },
  label: { flex: 1, minWidth: 0, color: P.muted, fontSize: 14 },
  labelOn: { color: P.primary, fontWeight: '600' },
  note: { color: P.muted, fontSize: 12 },
}));
