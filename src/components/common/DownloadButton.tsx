/**
 * The phone's one Download button: the same sign on a sound, a file card and a Media Gen item, turning while the file is
 * on its way. Desktop: apps/desktop/src/app/helpers/download_button.rs in the main repo.
 */

import { ActivityIndicator, Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { SaveFileCopy } from '../../copy/savePhoneFile';
import { useSavingFiles } from '../../files/savePhoneFile';
import { DownloadGlyph } from '../sessions/icons';

/** What a Download button saves: the file's key (`savePhoneFile.ts`), and what a press does. */
export type FileDownload = { key: string; name: string; start: () => void };

export function DownloadButton({
  download,
  color,
  size = 20,
  style,
}: {
  download: FileDownload;
  color: string;
  size?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const saving = useSavingFiles((files) => files[download.key] === true);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={SaveFileCopy.downloadNamed(download.name)}
      accessibilityState={{ busy: saving }}
      disabled={saving}
      onPress={download.start}
      hitSlop={6}
      style={({ pressed }) => [styles.button, style, pressed && styles.pressed]}
    >
      {saving ? <ActivityIndicator size="small" color={color} /> : <DownloadGlyph size={size} color={color} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.6 },
});
