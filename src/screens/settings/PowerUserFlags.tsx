/**
 * The Power User Flags fold at the end of a Settings page, as on the computer: the page's rarely needed rows under one
 * line of muted text with a chevron. It starts closed; a Settings search result inside it opens it.
 *
 * CDXC:Settings 2027-01-02 DECISION: User, on Show short session IDs: "Pls put this on phone and on pc to be last
 * setting under power user flags on both and move other similar settings down there in power user flags". So the rows
 * for how the sessions list looks on this phone are in this fold, and Show short session IDs is the last one.
 * SEE-ALSO: apps/desktop/src/app/window/settings_modal/fields/advanced.rs (`power_user_flags_fold_header`).
 */

import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Glyph } from '../../chat/native/cards/icons';
import { t } from '../../i18n';
import { useAppearance } from '../../theme/useAppearance';
import { SettingsSection } from './SectionBoundary';
import { SettingsGroup } from './SettingsControls';
import { SettingsSearchAnchor, useSettingsSearchFocus } from './search/SettingsSearchAnchor';

const TITLE = 'Power User Flags';

/** `section` is the fold's name in settingsSearchIndex.ts. */
export function PowerUserFlags({ section, children }: { section: string; children: ReactNode }) {
  const appearance = useAppearance();
  const focus = useSettingsSearchFocus();
  const landed = focus?.section === section;
  const [open, setOpen] = useState(landed);
  useEffect(() => {
    if (landed) setOpen(true);
  }, [focus, landed]);
  return (
    <SettingsSection name={section}>
      <View style={styles.fold}>
        <SettingsSearchAnchor kind="header" label={TITLE}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            accessibilityLabel={t(TITLE)}
            onPress={() => setOpen(!open)}
            style={({ pressed }) => [styles.line, pressed && styles.pressed]}
          >
            <Text style={[styles.title, { color: appearance.muted }]}>{t(TITLE)}</Text>
            <Glyph name={open ? 'chevron-down' : 'chevron-right'} size={14} color={appearance.mutedGlyph} />
          </Pressable>
        </SettingsSearchAnchor>
      </View>
      {open ? <SettingsGroup>{children}</SettingsGroup> : null}
    </SettingsSection>
  );
}

const styles = StyleSheet.create({
  fold: { alignItems: 'flex-start', marginTop: 4 },
  line: { alignItems: 'center', flexDirection: 'row', gap: 4, minHeight: 44, paddingHorizontal: 4 },
  pressed: { opacity: 0.6 },
  title: { fontSize: 14 },
});
