import { useEffect } from 'react';

import { PairingSyncCopy } from '../../copy';
import { MainComputerCopy } from '../../copy/mainComputer';
import { isDemoMachine } from '../../demo/identity';
import { machineIdOfServer } from '../../machines/computerIcons';
import { machineName, machineSyncsSettings, useMachinesStore } from '../../machines/store';
import { askMainComputer, forgetMainComputerAsk, useMainComputerAsk } from '../../settingsSync/askMainComputer';
import {
  pickMainComputer,
  useGroupComputers,
  usePrimaryComputer,
  usePrimaryFollowedLabels,
} from '../../settingsSync/primary';
import { syncSoon, useSettingsSyncStore } from '../../settingsSync/settingsSync';
import { useSettingsStore } from '../../settings/store';
import {
  Caption,
  PickerRow,
  SectionHeader,
  SettingsGroup,
  SettingsScreenLayout,
  SettingToggle,
  ToggleRow,
} from './SettingsControls';

function ago(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return 'Synced just now';
  if (minutes < 60) return `Synced ${minutes} min ago`;
  if (minutes < 1440) return `Synced ${Math.floor(minutes / 60)} h ago`;
  return `Synced ${Math.floor(minutes / 1440)} d ago`;
}

export default function SyncPage() {
  const machines = useMachinesStore((state) => state.machines);
  const { lastSyncAt, refused } = useSettingsSyncStore();
  const primary = usePrimaryComputer();
  const followed = usePrimaryFollowedLabels();
  const group = useGroupComputers();
  const setSyncs = useMachinesStore((state) => state.setMachineSyncsSettings);
  const carrying = useSettingsStore((state) => state.settings.settingsSyncThroughPhone);
  const checking = useMainComputerAsk((state) => state.reading !== null);
  useEffect(() => forgetMainComputerAsk, []);
  // Which computers sync only matters while this phone carries settings.
  const computers = carrying ? machines.filter((machine) => !isDemoMachine(machine)) : [];
  const stateOf = (machine: (typeof machines)[number]): string => {
    if (!machineSyncsSettings(machine)) return PairingSyncCopy.off;
    if (refused[machine.id] !== undefined) return PairingSyncCopy.removed;
    const last = lastSyncAt[machine.id];
    return last === undefined ? PairingSyncCopy.waiting : ago(last);
  };
  return (
    <SettingsScreenLayout>
      <SettingsGroup>
        <SettingToggle
          settingKey="settingsSyncThroughPhone"
          label="Carry settings between computers"
          help={[
            'Your computers keep Spaces and the settings picked in their Settings › Sync the same. This phone passes changes on, so two computers that never connect to each other still match.',
            'Sign-ins and secrets never sync.',
          ]}
        />
        {group.length > 1 || primary !== null ? (
          <PickerRow
            label="Main computer"
            unset={checking ? MainComputerCopy.checking : 'None'}
            help={
              primary === null
                ? 'Your GBots live and run on your main computer. Your computers and this phone use its settings.'
                : followed.length > 0
                  ? `Your GBots live and run on ${primary.name}. This phone uses its ${followed.join(' and ')}.`
                  : `Your GBots live and run on ${primary.name}. This phone uses its settings.`
            }
            value={checking ? null : (primary?.serverId ?? null)}
            options={group.map((computer) => ({
              value: computer.serverId,
              label: computer.name,
              verbatim: true,
              machineId: machineIdOfServer(computer.serverId) || undefined,
            }))}
            onChange={(serverId) => {
              const computer = group.find((entry) => entry.serverId === serverId);
              if (computer !== undefined) void askMainComputer(computer, () => void pickMainComputer(computer));
            }}
          />
        ) : null}
      </SettingsGroup>
      {computers.length > 0 ? (
        <>
          <SectionHeader title={PairingSyncCopy.section} />
          <SettingsGroup>
            {computers.map((machine) => (
              <ToggleRow
                key={machine.id}
                label={machineName(machine)}
                verbatim
                detail={stateOf(machine)}
                value={machineSyncsSettings(machine)}
                onValueChange={(syncs) => {
                  setSyncs(machine.id, syncs);
                  syncSoon();
                }}
              />
            ))}
          </SettingsGroup>
          <Caption>{PairingSyncCopy.sectionCaption}</Caption>
        </>
      ) : null}
    </SettingsScreenLayout>
  );
}
