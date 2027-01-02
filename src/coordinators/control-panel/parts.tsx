/** What the Control panel's pages are made of. */

import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type TextStyle } from 'react-native';

import { t } from '../../i18n';
import type { MachineConnectionTarget } from '../../machines/credentials';
import { HereLine } from '../../screens/settings/CoordinatorWorkKinds';
import { useSettingsStyles } from '../../screens/settings/SettingsControls';
import { useAppearance } from '../../theme/useAppearance';
import { textAt, type CoordinatorDraft, type PageId, type Panel, type TextPath } from '../controlPanel';
import type { ControlPanelStore, PanelState } from '../controlPanelStore';

/** What opens over the four pages. */
export type Part =
  /** The coordinator's own suggestion, with what it would change. */
  | { type: 'suggestion'; id: string }
  /** A long text, with the whole page to write in. */
  | { type: 'text'; path: TextPath; label: string }
  /** The playbook as the coordinator and its threads read it. */
  | { type: 'read' };

export type PageProps = {
  machine: MachineConnectionTarget;
  store: ControlPanelStore;
  state: PanelState;
  panel: Panel;
  draft: CoordinatorDraft;
  /** It isn't started yet. */
  fresh: boolean;
  /** Its project's name, '' when this phone doesn't know it. */
  project: string;
  go: (page: PageId) => void;
  open: (part: Part) => void;
  close: () => void;
};

/** A part's name with one muted line under it, and a button at its right. */
export function Heading({ title, note, children }: { title: string; note?: string; children?: ReactNode }) {
  const styles = useSettingsStyles();
  return (
    <View style={local.heading}>
      <View style={local.headingText}>
        <Text accessibilityRole="header" style={[styles.sectionHeader, local.title]}>
          {t(title)}
        </Text>
        {note === undefined ? null : <Text style={[styles.linkDescription, local.note]}>{t(note)}</Text>}
      </View>
      {children}
    </View>
  );
}

/** A button that is only its words. */
export function QuietAction({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  const { muted } = useAppearance();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [local.quiet, pressed || disabled ? local.dim : null]}
    >
      <Text style={[local.quietText, { color: muted }]}>{t(label)}</Text>
    </Pressable>
  );
}

export function Actions({ children }: { children: ReactNode }) {
  return <View style={local.actions}>{children}</View>;
}

/** A row of a card, and under it that it isn't what Settings has, when `back` is the way there. */
export function OwnRow({ back, settings, children }: { back: (() => void) | null; settings?: string; children: ReactNode }) {
  return (
    <View>
      {children}
      {back === null ? null : (
        <View style={local.here}>
          <HereLine settings={settings} onUseSettings={back} />
        </View>
      )}
    </View>
  );
}

/**
 * The box of one of the panel's texts. What is typed counts at once and is saved when the user leaves the box. It shows
 * the typed words as they are, also where the panel stores them another way (an emptied part is Ghostex's again), until
 * something else changes the text.
 */
export function PanelText({
  store,
  panel,
  draft,
  path,
  label,
  placeholder,
  style,
}: Pick<PageProps, 'store' | 'panel' | 'draft'> & {
  path: TextPath;
  label: string;
  placeholder: string;
  style?: StyleProp<TextStyle>;
}) {
  const appearance = useAppearance();
  const [typed, setTyped] = useState<{ text: string; stored: string } | null>(null);
  const stored = textAt(panel, draft, path);
  return (
    <TextInput
      multiline
      accessibilityLabel={label}
      keyboardAppearance={appearance.light ? 'light' : 'dark'}
      placeholder={t(placeholder)}
      placeholderTextColor={appearance.muted}
      style={[local.text, { color: appearance.foreground }, style]}
      value={typed?.stored === stored ? typed.text : stored}
      onBlur={() => {
        setTyped(null);
        store.save();
      }}
      onChangeText={(text) => {
        store.type(path, text);
        const { draft: next } = store.getState();
        setTyped({ text, stored: next === null ? text : textAt(panel, next, path) });
      }}
    />
  );
}

const local = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14, paddingRight: 4 },
  headingText: { flex: 1, gap: 2 },
  title: { marginTop: 0, fontWeight: '600' },
  note: { paddingHorizontal: 4 },
  quiet: { minHeight: 32, justifyContent: 'center', paddingHorizontal: 12 },
  quietText: { fontSize: 14 },
  dim: { opacity: 0.5 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: 8 },
  here: { marginTop: -6, paddingHorizontal: 12, paddingBottom: 10 },
  text: { fontSize: 14, lineHeight: 20, padding: 0, textAlignVertical: 'top' },
});
