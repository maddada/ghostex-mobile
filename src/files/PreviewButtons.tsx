/**
 * A file preview's buttons (`previewActions` in `rowMenu.ts`) as the source and document previews show them: the
 * entries their header and, on the iPhone Duo, the side bar draw, and the header's row of them.
 */

import { StyleSheet, View } from 'react-native';

import HeaderButton from '../components/common/HeaderButton';
import type { RailEntry } from '../components/common/verticalBar/VerticalBarArea';
import { CopyGlyph, DownloadGlyph, MessagePlusGlyph } from '../components/sessions/icons';
import { RefreshIcon } from '../components/terminal/icons';
import { DocsCopy } from '../copy';
import { SaveFileCopy } from '../copy/savePhoneFile';
import { GhostexPalette } from '../theme/palette';
import type { PreviewAction } from './rowMenu';

/** What each button does; null where the preview does not offer it. */
export type PreviewHandlers = {
  copyPath: () => void;
  addToSessionContext: (() => void) | null;
  download: () => void;
  reload: () => void;
};

/** The entries for `actions`, in their order. Download is dimmed while the file is `downloading`. */
export function previewEntries(
  actions: readonly PreviewAction[],
  handlers: PreviewHandlers,
  { copyPathLabel, downloading }: { copyPathLabel: string; downloading: boolean },
): RailEntry[] {
  return actions.flatMap((action): RailEntry[] => {
    switch (action) {
      case 'copyPath':
        return [
          {
            key: 'copy-path',
            label: copyPathLabel,
            icon: (size: number) => <CopyGlyph size={size} color={GhostexPalette.FOREGROUND} />,
            onPress: handlers.copyPath,
          },
        ];
      case 'addToSessionContext':
        return handlers.addToSessionContext === null
          ? []
          : [
              {
                key: 'context',
                label: DocsCopy.addToSessionContext,
                icon: (size: number) => <MessagePlusGlyph size={size} color={GhostexPalette.FOREGROUND} />,
                onPress: handlers.addToSessionContext,
              },
            ];
      case 'download':
        return [
          {
            key: 'download',
            label: SaveFileCopy.download,
            icon: (size: number) => <DownloadGlyph size={size} color={GhostexPalette.FOREGROUND} />,
            onPress: handlers.download,
            disabled: downloading,
          },
        ];
      case 'reload':
        return [
          {
            key: 'reload',
            label: DocsCopy.reload,
            icon: (size: number) => <RefreshIcon size={size} color={GhostexPalette.FOREGROUND} />,
            onPress: handlers.reload,
          },
        ];
    }
  });
}

/** The entries as the navigation header's buttons (`headerRight`); the Reload glyph is drawn a point larger. */
export function PreviewHeaderButtons({ entries }: { entries: readonly RailEntry[] }) {
  return (
    <View style={styles.row}>
      {entries.map((entry) => (
        <HeaderButton
          key={entry.key}
          label={entry.label}
          onPress={entry.onPress}
          active={entry.selected}
          disabled={entry.disabled}
          icon={entry.icon(entry.key === 'reload' ? 18 : 17)}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
