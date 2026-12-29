/**
 * The session menu's line under the chat's full name: the computer the chat runs on, which its row no longer shows
 * (components/sessions/ChatRow.tsx). While that computer can't be reached the line says so, and its tap opens the card
 * with Try again (AwayCard.tsx).
 */

import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useWasmMaskedText } from '../../broadcast/wasmMask';
import { useAway, useCannotReach } from '../../components/sessions/AwayMark';
import { ComputerIconGlyph } from '../../components/sessions/ComputerIconGlyph';
import { ChevronRightGlyph, LaptopOffGlyph } from '../../components/sessions/icons';
import { machineShortName } from '../../components/sessions/machineNotice';
import { useComputerTabIcon } from '../../machines/computerIcons';
import { PLAIN_COMPUTER } from '../../machines/computerLook';
import type { MachineRecord } from '../../machines/store';
import { useAppearance } from '../../theme/useAppearance';

export function SessionMenuComputer({
  machine,
  onAway,
}: {
  machine: MachineRecord;
  onAway: () => void;
}) {
  const look = useComputerTabIcon(machine.id) ?? PLAIN_COMPUTER;
  const away = useAway(machine.id);
  const cannotReach = useCannotReach(machine.id);
  // An unnamed computer reads as its address.
  const text = useWasmMaskedText(away ? cannotReach : machineShortName(machine));
  const color = useAppearance().foreground;
  const icon = away ? <LaptopOffGlyph size={15} color={color} /> : <ComputerIconGlyph look={look} size={15} color={color} />;
  const words = (
    <Text style={[styles.text, { color }]} numberOfLines={2}>
      {text}
    </Text>
  );
  return away ? (
    <Pressable
      accessibilityRole="button"
      hitSlop={{ top: 10, bottom: 10, left: 14, right: 14 }}
      onPress={onAway}
      style={({ pressed }) => [styles.line, pressed ? styles.pressed : null]}
    >
      {icon}
      {words}
      <ChevronRightGlyph size={13} color={color} />
    </Pressable>
  ) : (
    <View style={styles.line}>
      {icon}
      {words}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 3 },
  text: { flexShrink: 1, fontSize: 14, lineHeight: 19 },
  pressed: { opacity: 0.6 },
});
