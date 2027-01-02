/**
 * Where the threads of a coordinator's kind of work start: a row with the choice, and a sheet with two groups to pick from.
 * In the first Ghostex chooses the computer (any free one, or whichever is the default or the main one), in the second
 * the person names one.
 *
 * CDXC:Coordinators 2026-12-24 DECISION:
 * User picked "One list in two parts" for the phone's computer choice: the choices Ghostex makes, then "Always the same
 * computer" with the computers by name, in place of one long list of "Default computer · Studio", "Main machine ·
 * Studio" and "Pin to Studio" with a line of explanation under it.
 */

import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ComputerNameText } from '../../../broadcast/ComputerName';
import { Masked } from '../../../broadcast/Masked';
import Chevron from '../../../components/common/Chevron';
import { ComputerIcon, useComputerSearch } from '../../../components/common/computerSearch';
import { HostedDialogSheet } from '../../../components/common/dialog/AlertHost';
import { DialogTitle } from '../../../components/common/dialog/DialogParts';
import { CoordinatorComputerCopy } from '../../../copy/coordinatorComputer';
import { useRowStyle, useSettingsStyles } from '../../../screens/settings/SettingsControls';
import { useAppearance, type Appearance } from '../../../theme/useAppearance';
import { Glyph } from '../cards/icons';

export type ComputerChoices = readonly { id: string; name: string; offline?: boolean; local?: boolean }[];

/** A choice in one line: "Any free computer", "Default computer · Studio", "Always Studio". */
function computerChoiceLabel(choices: ComputerChoices, value: string): string {
  const copy = CoordinatorComputerCopy;
  const own = choices.find((row) => row.local === true);
  switch (value) {
    case '':
      return own === undefined ? copy.default : copy.withName(copy.default, own.name);
    case 'auto':
      return copy.anyFree;
    case 'main':
      return copy.main;
    default: {
      const row = choices.find((entry) => entry.id === value);
      return row === undefined ? copy.unavailable : copy.always(row.offline ? copy.unavailableNow(row.name) : row.name);
    }
  }
}

export function ComputerChoiceRow({
  choices,
  value,
  onChange,
}: {
  choices: ComputerChoices;
  /** Empty for the coordinator's own computer, `auto`, `main` or a computer's id. */
  value: string;
  onChange: (value: string) => void;
}) {
  const appearance = useAppearance();
  const row = useSettingsStyles();
  const rowStyle = useRowStyle();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const copy = CoordinatorComputerCopy;
  const [open, setOpen] = useState(false);
  const search = useComputerSearch(choices.length, open);
  const label = computerChoiceLabel(choices, value);
  const pick = (next: string) => {
    setOpen(false);
    if (next !== value) onChange(next);
  };
  const chosen = [
    { value: 'auto', label: copy.anyFree, detail: '' },
    { value: '', label: copy.default, detail: choices.find((row) => row.local === true)?.name ?? '' },
    // Only still offered where it is what a rule from before kinds of work says.
    ...(value === 'main' ? [{ value: 'main', label: copy.main, detail: '' }] : []),
  ];
  const choice = (key: string, first: boolean, body: ReactNode) => (
    <Pressable
      key={key}
      accessibilityRole="radio"
      accessibilityState={{ selected: key === value }}
      onPress={() => pick(key)}
      style={({ pressed }) => [styles.choice, pressed && styles.pressed]}
    >
      <View style={[styles.choiceBody, !first && styles.line]}>
        {body}
        {key === value ? <Glyph name="check" size={21} color={appearance.foreground} /> : null}
      </View>
    </Pressable>
  );
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${copy.title}: ${label}`}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [rowStyle, pressed && row.rowPressed]}
      >
        <Text style={row.rowLabel}>{copy.title}</Text>
        <Text style={[row.value, styles.value]} numberOfLines={1}>
          <Masked text={label} />
        </Text>
        <Chevron down />
      </Pressable>
      <HostedDialogSheet visible={open} onDismiss={() => setOpen(false)} accessibilityLabel={copy.title}>
        <DialogTitle>{copy.title}</DialogTitle>
        {search.field}
        <ScrollView style={styles.scroll} bounces={false} keyboardShouldPersistTaps="handled">
          <View style={styles.group} accessibilityRole="radiogroup">
            {chosen.filter((entry) => search.matches(entry.label)).map((entry, index) =>
              choice(
                entry.value,
                index === 0,
                <View style={styles.words}>
                  <Text style={styles.name}>{entry.label}</Text>
                  {entry.detail.length > 0 ? (
                    <Text style={styles.detail} numberOfLines={1}>
                      <Masked text={entry.detail} />
                    </Text>
                  ) : null}
                </View>,
              ),
            )}
          </View>
          {choices.length > 0 ? (
            <>
              <Text style={styles.heading} accessibilityRole="header">
                {copy.alwaysHeading}
              </Text>
              <View style={styles.group} accessibilityRole="radiogroup">
                {choices.filter((entry) => search.matches(entry.name)).map((entry, index) =>
                  choice(
                    entry.id,
                    index === 0,
                    <>
                      <ComputerIcon machineId={entry.id} size={19} color={appearance.muted} />
                      <ComputerNameText machineId={entry.id} style={[styles.name, styles.words]}>
                        {entry.offline === true ? copy.unavailableNow(entry.name) : entry.name}
                      </ComputerNameText>
                    </>,
                  ),
                )}
              </View>
            </>
          ) : null}
        </ScrollView>
      </HostedDialogSheet>
    </>
  );
}

const createStyles = (appearance: Appearance) =>
  StyleSheet.create({
    /** A long computer's name gives way to the label, never the other way round. */
    value: { flexShrink: 1 },
    scroll: { flexGrow: 0, flexShrink: 1, marginTop: 12 },
    group: { borderRadius: 14, overflow: 'hidden', backgroundColor: appearance.neutralFill },
    heading: {
      color: appearance.muted,
      fontSize: 13,
      fontWeight: '600',
      paddingTop: 16,
      paddingBottom: 8,
      paddingHorizontal: 4,
    },
    choice: { paddingLeft: 14 },
    pressed: { backgroundColor: appearance.neutralFillPressed },
    choiceBody: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12, paddingRight: 14, paddingVertical: 7 },
    line: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: appearance.border },
    words: { flex: 1, minWidth: 0 },
    name: { color: appearance.foreground, fontSize: 15, lineHeight: 20 },
    detail: { color: appearance.muted, fontSize: 12, lineHeight: 16, marginTop: 1 },
  });
