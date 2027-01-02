/** What Settings › Apps and its Connect an app share: an app's logo, the way back, and what an app may do and where. */

import { Image, Pressable, Text, View, type ImageSourcePropType } from 'react-native';

import { useWasmMaskedTexts } from '../../../broadcast/wasmMask';
import { Glyph } from '../../../chat/native/cards/icons';
import { fromComputer, onComputer, OutsideAppsCopy, whatItMay } from '../../../copy/outsideApps';
import type {
  AppLevel,
  AppProjects,
  Elsewhere,
  OtherComputer,
  PickableProject,
} from '../../../settings/outsideAppsState';
import { useAppearance } from '../../../theme/useAppearance';
import { SettingsSection } from '../SectionBoundary';
import {
  Caption,
  SectionHeader,
  SegmentedRow,
  SettingsGroup,
  ToggleRow,
  useRowStyle,
  useSettingsStyles,
} from '../SettingsControls';

const LOGOS: Readonly<Record<string, ImageSourcePropType>> = {
  chatgpt: require('../../../../assets/outside-apps/chatgpt.webp'),
  claude: require('../../../../assets/outside-apps/claude.webp'),
  'grok-bot': require('../../../../assets/outside-apps/grok-bot.webp'),
  'hermes-agent': require('../../../../assets/outside-apps/hermes-agent.webp'),
  instinct: require('../../../../assets/outside-apps/instinct.webp'),
  muse: require('../../../../assets/outside-apps/muse.webp'),
  openclaw: require('../../../../assets/outside-apps/openclaw.webp'),
  poke: require('../../../../assets/outside-apps/poke.webp'),
};

/** The app's logo; a link for one the phone has none for. */
export function AppLogo({ kind }: { kind: string | null }) {
  const appearance = useAppearance();
  const logo = kind === null ? undefined : LOGOS[kind];
  if (logo === undefined) return <Glyph name="link" size={24} color={appearance.mutedGlyph} />;
  return <Image source={logo} style={{ width: 24, height: 24, borderRadius: 6 }} accessibilityIgnoresInvertColors />;
}

export function BackRow({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useSettingsStyles();
  const appearance = useAppearance();
  const row = useRowStyle();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [row, { justifyContent: 'flex-start' }, pressed && styles.rowPressed]}
      onPress={onPress}
    >
      <Glyph name="chevron-left" size={18} color={appearance.mutedGlyph} />
      <Text style={styles.cardLabel}>{label}</Text>
    </Pressable>
  );
}

/** What an app may do and where, as the user picks it before a yes. */
export type Grant = { level: AppLevel; all: boolean; projects: readonly string[]; elsewhere: Elsewhere };

/** The least: Look, and no project ticked. */
export const LEAST: Grant = { level: 'look', all: false, projects: [], elsewhere: {} };

export function grantedProjects(grant: Grant): AppProjects {
  return grant.all ? 'all' : grant.projects;
}

export function mayBeGranted(grant: Grant): boolean {
  return grant.all || grant.projects.length > 0 || Object.values(grant.elsewhere).some((there) => there.length > 0);
}

export function GrantFields({
  grant,
  offered,
  computers,
  locked,
  onChange,
}: {
  grant: Grant;
  offered: readonly PickableProject[];
  /** The user's other computers. */
  computers: readonly OtherComputer[];
  locked: boolean;
  onChange: (grant: Grant) => void;
}) {
  const masked = useWasmMaskedTexts(offered.map((project) => project.name));
  const change = (next: Partial<Grant>) => {
    if (!locked) onChange({ ...grant, ...next });
  };
  return (
    <View style={{ gap: 14 }}>
      <SettingsSection name="settings:outsideApps:level">
        <SectionHeader title={OutsideAppsCopy.itMay} />
        <SegmentedRow
          label={OutsideAppsCopy.itMay}
          options={[
            { value: 'look', label: OutsideAppsCopy.onlyLook },
            { value: 'send', label: OutsideAppsCopy.sendMessages },
            { value: 'start', label: OutsideAppsCopy.startChats },
          ]}
          value={grant.level}
          onChange={(level) => change({ level })}
        />
        <Caption>{whatItMay(grant.level)}</Caption>
      </SettingsSection>
      <SettingsSection name="settings:outsideApps:where">
        <SectionHeader title={OutsideAppsCopy.where} />
        <SegmentedRow
          label={OutsideAppsCopy.where}
          options={[
            { value: 'picked', label: OutsideAppsCopy.projectsPicked },
            { value: 'all', label: OutsideAppsCopy.projectsAll },
          ]}
          value={grant.all ? 'all' : 'picked'}
          onChange={(where) => change({ all: where === 'all' })}
        />
        {grant.all ? null : offered.length === 0 ? (
          <Caption>{OutsideAppsCopy.noProjects}</Caption>
        ) : (
          <SettingsGroup>
            {offered.map((project) => (
              <ToggleRow
                key={project.id}
                label={masked(project.name)}
                verbatim
                value={grant.projects.includes(project.id)}
                onValueChange={(on) =>
                  change({
                    projects: on ? [...grant.projects, project.id] : grant.projects.filter((id) => id !== project.id),
                  })
                }
              />
            ))}
          </SettingsGroup>
        )}
      </SettingsSection>
      {computers.map((computer) => (
        <ComputerFields
          key={computer.id}
          computer={computer}
          picked={grant.elsewhere[computer.id] ?? []}
          onPick={(projects) => change({ elsewhere: { ...grant.elsewhere, [computer.id]: projects } })}
        />
      ))}
      <Caption>{OutsideAppsCopy.notices}</Caption>
    </View>
  );
}

/** Another computer: the app reaches it through this one, only where something is switched on. */
function ComputerFields({
  computer,
  picked,
  onPick,
}: {
  computer: OtherComputer;
  picked: AppProjects;
  onPick: (projects: AppProjects) => void;
}) {
  const masked = useWasmMaskedTexts([computer.name, ...computer.projects.map((project) => project.name)]);
  return (
    <SettingsSection name="settings:outsideApps:elsewhere">
      <SectionHeader title={onComputer(masked(computer.name))} />
      {computer.why !== null ? (
        <>
          {picked.length > 0 ? (
            <SettingsGroup>
              <ToggleRow label={OutsideAppsCopy.hadThere} value onValueChange={() => onPick([])} />
            </SettingsGroup>
          ) : null}
          <Caption>{fromComputer(computer.why)}</Caption>
        </>
      ) : (
        <SettingsGroup>
          <ToggleRow
            label={OutsideAppsCopy.allThere}
            value={picked === 'all'}
            onValueChange={(all) => onPick(all ? 'all' : [])}
          />
          {picked === 'all'
            ? null
            : computer.projects.map((project) => (
                <ToggleRow
                  key={project.id}
                  label={masked(project.name)}
                  verbatim
                  value={picked.includes(project.id)}
                  onValueChange={(on) =>
                    onPick(on ? [...picked, project.id] : picked.filter((id) => id !== project.id))
                  }
                />
              ))}
        </SettingsGroup>
      )}
    </SettingsSection>
  );
}
