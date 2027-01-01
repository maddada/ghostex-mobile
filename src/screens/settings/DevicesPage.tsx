/**
 * Settings › Devices: the map, every computer with its state and its button (DevicesList.tsx), Auto-reconnect, Logs, and
 * on iOS the crash reports kept on the phone (CrashReportsPage.tsx). What a computer does with its memory and sleep is on its own page
 * (machine-form/ComputerPowerSection.tsx).
 *
 * CDXC:RemoteMachines 2026-12-24 DECISION: User (phone Settings page 2): "Call it Devices, the name on the computer and on the phone's own bottom bar". The list of computers under the map is back since 2026-12-28 (DevicesList.tsx).
 *
 * CDXC:RemoteMachines 2026-11-12 DECISION:
 * User (Q2732 note): the route is not shown on the Sessions screen while things work; "when it's connected he can see
 * details in settings -> connection" (Devices since 2026-12-24). Logs live here and in the ☰ menu (Q2737). The Tailscale
 * reminder toggle went with the amber notice it controlled (Q2740: a computer that can't connect shows its icon red
 * instead).
 */

import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useEffect, useMemo, useState } from 'react';

import LogsSheet from '../../components/common/LogsSheet';
import { useConnectionEntries } from '../../components/sessions/useConnectionEntries';
import { ConnectionsCopy } from '../../copy';
import { CrashReportsSettingsCopy } from '../../copy/crashReports';
import { CRASH_REPORTS_IN_SETTINGS } from '../../feedback/crashReports';
import { tailscaleOnPhone } from '../../machines/easyConnectRoute';
import { isMachineEnabled, useMachinesStore } from '../../machines/store';
import type { RootStackParamList } from '../../navigation/types';
import { DeviceChecks } from './DeviceChecks';
import { DevicesList } from './DevicesList';
import { openAddComputer } from './openAddComputer';
import {
  LinkRow,
  NoticeCard,
  SectionHeader,
  SettingsGroup,
  SettingsScreenLayout,
  SettingToggle,
} from './SettingsControls';

export default function DevicesPage() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const saved = useMachinesStore((state) => state.machines);
  const machines = useMemo(() => saved.filter(isMachineEnabled), [saved]);
  const hidden = useMemo(() => saved.filter((machine) => !isMachineEnabled(machine)), [saved]);
  const [tailscale, setTailscale] = useState<boolean | null>(null);
  const [logsOpen, setLogsOpen] = useState(false);
  useEffect(() => {
    void tailscaleOnPhone().then(setTailscale);
  }, []);
  const entries = useConnectionEntries(machines, tailscale);
  const openComputer = (machineId: string) => navigation.navigate('MachineForm', { machineId });

  return (
    <SettingsScreenLayout>
      <DeviceChecks entries={entries} openComputer={openComputer} />
      <DevicesList
        entries={entries}
        hidden={hidden}
        openScreen={(machineId) => navigation.navigate('RemoteScreen', { machineId })}
        openComputer={openComputer}
      />
      {saved.length === 0 ? (
        <NoticeCard
          icon="device-desktop"
          title={ConnectionsCopy.noComputers}
          detail={ConnectionsCopy.noComputersDetail}
          action={{ label: ConnectionsCopy.addComputer, onPress: openAddComputer }}
        />
      ) : null}
      <SectionHeader title="Options" />
      <SettingsGroup>
        <SettingToggle settingKey="autoReconnect" label="Auto-reconnect on disconnect" />
      </SettingsGroup>
      <SectionHeader title={ConnectionsCopy.troubleshooting} />
      <SettingsGroup>
        <LinkRow title={ConnectionsCopy.logs} onPress={() => setLogsOpen(true)} />
        {CRASH_REPORTS_IN_SETTINGS ? (
          <LinkRow
            title={CrashReportsSettingsCopy.title}
            onPress={() => navigation.navigate('SettingsPage', { page: 'crashReports' })}
          />
        ) : null}
      </SettingsGroup>
      {logsOpen ? <LogsSheet visible onClose={() => setLogsOpen(false)} /> : null}
    </SettingsScreenLayout>
  );
}
