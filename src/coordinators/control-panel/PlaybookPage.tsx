/** How the coordinator works: its switches, and its playbook in writing. */

import { Pressable, StyleSheet, Text, View } from 'react-native';

import Chevron from '../../components/common/Chevron';
import { t } from '../../i18n';
import { HereLine, TextAction } from '../../screens/settings/CoordinatorWorkKinds';
import { SegmentedRow, SettingsGroup, ToggleRow, useSettingsStyles } from '../../screens/settings/SettingsControls';
import {
  followsSettings,
  isOwnSwitch,
  isOwnText,
  playbookMode,
  playbookParts,
  ROW_SWITCHES,
  SWITCHES,
  type TextPath,
} from '../controlPanel';
import { Heading, OwnRow, type PageProps } from './parts';

const MODES = [
  { value: 'ghostex', label: "Ghostex's" },
  { value: 'custom', label: 'My own' },
] as const;

export function PlaybookPage(props: PageProps) {
  const { store, panel, draft, open } = props;
  const { base, now } = playbookMode(panel, draft);
  // A computer on an older version refuses a switch it doesn't know.
  const switches = [
    ...SWITCHES.filter(({ key }) => typeof panel.defaults[key] === 'boolean'),
    ...(followsSettings(panel) ? ROW_SWITCHES : []),
  ];
  const parts = playbookParts(panel);
  return (
    <>
      <Heading title="Switches" />
      <SettingsGroup>
        {switches.map(({ key, label, help }) => {
          const settings = panel.defaults[key] ?? false;
          const isOwn = isOwnSwitch(panel, draft, key);
          return (
            <OwnRow key={key} back={isOwn ? () => store.putSwitch(key, null) : null} settings={t(settings ? 'On' : 'Off')}>
              <ToggleRow
                label={label}
                help={help}
                value={draft.config[key] ?? settings}
                onValueChange={(on) => store.putSwitch(key, on)}
              />
            </OwnRow>
          );
        })}
      </SettingsGroup>
      <Heading title="Playbook" note="How it works, in writing.">
        <TextAction
          icon="eye"
          label="Read it all"
          onPress={() => {
            open({ type: 'read' });
          }}
        />
      </Heading>
      <SettingsGroup>
        <OwnRow
          back={now === base ? null : () => store.putMode(base)}
          settings={t(MODES.find(({ value }) => value === base)?.label ?? '')}
        >
          <SegmentedRow
            label="Playbook"
            options={MODES}
            value={now === 'custom' ? 'custom' : 'ghostex'}
            onChange={(mode) => store.putMode(mode)}
          />
        </OwnRow>
        {now === 'custom' ? (
          <>
            <PartRow {...props} path="customPrompt" label={t('Your own playbook')} />
            {parts
              .filter(({ path }) => path === 'workerRules')
              .map((part) => (
                <PartRow key={part.path} {...props} {...part} />
              ))}
          </>
        ) : (
          parts.map((part) => <PartRow key={part.path} {...props} {...part} />)
        )}
      </SettingsGroup>
    </>
  );
}

/** One text of the playbook, which opens on a page of its own. */
function PartRow({ store, panel, draft, open, path, label }: PageProps & { path: TextPath; label: string }) {
  const styles = useSettingsStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => open({ type: 'text', path, label })}
      style={({ pressed }) => [styles.groupedLine, local.part, pressed ? styles.rowPressed : null]}
    >
      <View style={styles.rowText}>
        <Text style={styles.cardLabel}>{label}</Text>
        {isOwnText(panel, draft, path) ? <HereLine onUseSettings={() => store.useBaseText(path)} /> : null}
      </View>
      <Chevron />
    </Pressable>
  );
}

const local = StyleSheet.create({
  part: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
});
