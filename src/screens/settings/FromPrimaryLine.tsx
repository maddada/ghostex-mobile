/**
 * "From Atlas" with a computer icon, on a Settings page whose settings follow the primary computer Atlas
 * (CDXC:SettingsSync 2026-12-05 in ../../settingsSync/primary.ts). Nothing shows while no primary is set or the
 * page's category doesn't follow it.
 */

import { StyleSheet, Text, View } from 'react-native';

import { Glyph } from '../../chat/native/cards/icons';
import { usePrimaryLine, type PhoneSyncCategory } from '../../settingsSync/primary';
import { useAppearance } from '../../theme/useAppearance';

export function FromPrimaryLine({ category }: { category: PhoneSyncCategory }) {
  const appearance = useAppearance();
  const line = usePrimaryLine(category);
  if (line === null) return null;
  return (
    <View style={styles.line} accessibilityRole="text" accessibilityLabel={line}>
      <Glyph name="device-desktop" size={13} color={appearance.muted} />
      <Text style={[styles.text, { color: appearance.muted }]}>{line}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 4, paddingBottom: 6 },
  text: { fontSize: 12.5, flexShrink: 1 },
});
