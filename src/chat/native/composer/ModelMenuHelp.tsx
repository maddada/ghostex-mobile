/**
 * What the model menu's icons are called, over the menu while its ⓘ is open. Desktop:
 * `native_modal_kit/icons_and_keys.rs` (which holds the user's decision), whose box also lists the
 * hotkeys a phone doesn't have. A tap anywhere on the menu puts it away.
 */

import { Pressable, StyleSheet, Text, View } from 'react-native';

import { t } from '../../../i18n';
import { themedStyles, useTranscriptTheme } from '../transcript/theme';
import { Glyph, ModeGlyph } from './icons';
import type { ModelSheetMode } from './ModelMenuSheet';

export function ModelMenuHelp({
  lineTop,
  mode,
  fast,
  canRefresh,
  canAddAgent,
  onClose,
}: {
  /** Where the slider's line starts in the menu: the box stands right above it. */
  lineTop: number;
  mode: ModelSheetMode | null;
  fast: boolean;
  canRefresh: boolean;
  canAddAgent: boolean;
  onClose: () => void;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const tone = P.ink(0.64);
  const icons = [
    mode ? { name: t('Mode'), glyph: <ModeGlyph mode={mode.look.mode} color={mode.look.color} /> } : null,
    fast ? { name: t('Fast'), glyph: <Glyph name="bolt" size={18} color={tone} /> } : null,
    { name: t('Favorite'), glyph: <Glyph name="star" size={18} color={tone} /> },
    canRefresh ? { name: t('Fetch models'), glyph: <Glyph name="refresh" size={18} color={tone} /> } : null,
    canAddAgent ? { name: t('Add agents'), glyph: <Glyph name="plus" size={18} color={tone} /> } : null,
  ].filter((icon) => icon !== null);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t('Close')} onPress={onClose} style={StyleSheet.absoluteFill}>
      <View style={[styles.above, { height: lineTop }]}>
        <View accessibilityLiveRegion="polite" style={styles.box}>
          {icons.map(({ name, glyph }) => (
            <View key={name} style={styles.icon}>
              <View style={styles.glyph}>{glyph}</View>
              <Text style={styles.name}>{name}</Text>
            </View>
          ))}
        </View>
      </View>
    </Pressable>
  );
}

const useStyles = themedStyles((P) => ({
  above: { justifyContent: 'flex-end', alignItems: 'flex-end', paddingHorizontal: 8, paddingBottom: 6 },
  box: {
    width: 288,
    maxWidth: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: P.menuBorder,
    backgroundColor: P.menu,
    boxShadow: '0 10px 28px rgba(0, 0, 0, 0.35)',
  },
  icon: { width: '50%', minHeight: 34, flexDirection: 'row', alignItems: 'center', gap: 10, paddingRight: 8 },
  glyph: { width: 20, alignItems: 'center' },
  name: { flexShrink: 1, color: P.menuForeground, fontSize: 14 },
}));
