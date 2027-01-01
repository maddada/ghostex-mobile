/**
 * Settings › Agents: the agent new chats start with, the computer's accounts, what holds for every agent, and one row
 * per agent, whose page (AgentPage.tsx) has everything about it. All for the computer picked at the top.
 *
 * CDXC:AgentLauncher 2026-12-24 DECISION: User (phone Settings page 2) picked the rows the phone lacked: Default agent
 * ("Which agent a new chat starts with, on the Agents page"), Default model ("On each agent's page"), Accounts ("A row
 * that opens the Accounts page, which is only behind Usage today") and Read aloud ("Turn it on for a computer from the
 * phone"). No project chats start in left the phone.
 * CDXC:Settings 2026-12-28 DECISION: User picked layout A for the computer's Agents page, whose words this page follows:
 * New chats start with (it was Default agent), Your agents, For every agent, and Model on an agent's page.
 * SEE-ALSO: packages/settings-catalog/src/default_agent.rs (what an unpicked Default agent does), apps/desktop/src/app/
 * window/settings_modal/tabs/agents/roster.rs (the computer's page).
 */

import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useState } from 'react';

import { AGENT_ICONS } from '../../assets/agentIcons.generated';
import { agentAccent } from '../../chat/native/composer/agentColors';
import { AccountsCopy } from '../../copy';
import { useInventoryStore } from '../../inventory/store';
import { machineDisplayLabel, machineName, type MachineRecord } from '../../machines/store';
import { UpdateComputerCard } from '../../machines/UpdateComputerCard';
import type { RootStackParamList } from '../../navigation/types';
import {
  agentOption,
  saveAgentSettings,
  useAgentSettings,
  type AgentSettingsSaveError,
  type AgentsInTerminal,
  type LoadedAgentSettings,
} from '../../settings/agentSettings';
import { AGENTS_IN_TERMINAL } from '../../sessions/agentsInTerminalSwitch';
import { NATIVE_MODE_AGENTS, type NativeModeFamily } from '../../settings/nativeModeAgents';
import { useSettingsComputer } from '../../settings/settingsComputer';
import { useAppearance } from '../../theme/useAppearance';
import { VOICE_SUPPORTED } from '../../voice/conversation';
import { EveryAgentRows, saveErrorCard } from './AgentCompactionRows';
import { NoComputerCard } from './NoComputerCard';
import { SettingsSection } from './SectionBoundary';
import {
  Caption,
  LinkRow,
  NoticeCard,
  PickerRow,
  SectionHeader,
  SegmentedRow,
  SettingsGroup,
  SettingsScreenLayout,
  ToggleRow,
} from './SettingsControls';

/** The agents' logos, for a computer that can't list its agents. */
const LOGOS: Record<NativeModeFamily, string> = {
  claude: 'claude',
  codex: 'codex',
  antigravity: 'antigravity-cli',
  opencode: 'opencode',
  grok: 'grok-build',
  hermes: 'hermes-agent',
  pi: 'pi',
  omp: 'omp',
  muse: 'muse',
};

function AgentLogo({ icon }: { icon: string }) {
  const { light } = useAppearance();
  const Icon = AGENT_ICONS[icon];
  return Icon === undefined ? null : <Icon size={18} color={agentAccent(icon, light)} />;
}

/** What Agents and an agent's page show until the computer's settings are in. */
export function AgentSettingsState({
  machine,
  loaded,
  reload,
}: {
  machine: MachineRecord | null;
  loaded: LoadedAgentSettings;
  reload: () => void;
}) {
  if (machine === null) return <NoComputerCard detail="Agents run on your computer. Add one to change how." />;
  switch (loaded.kind) {
    case 'loading':
      return <Caption>Reading {machineDisplayLabel(machine)}'s settings…</Caption>;
    case 'outdated':
      return (
        <UpdateComputerCard
          machineId={machine.id}
          detail={`Ghostex on ${machineName(machine)} is too old to change its agents from the phone.`}
        />
      );
    case 'failed':
      return (
        <NoticeCard
          tone="error"
          title="Couldn't read the agents"
          detail={loaded.message}
          action={{ label: 'Try again', onPress: reload }}
        />
      );
    case 'values':
      return null;
  }
}

const AGENTS_IN_TERMINAL_OPTIONS: readonly { value: AgentsInTerminal; label: string }[] = [
  { value: 'rarely', label: 'Rarely' },
  { value: 'sometimes', label: 'Sometimes' },
  { value: 'daily', label: 'Daily' },
];

const SOMETIMES_NOTE =
  'Ghostex can run agents in the terminal, but we highly recommend chat. Coordinators, the Inbox and Live pages work much better there.';

/**
 * The computer's "How often do you use agents in the terminal?", in its words (packages/settings-catalog/src/
 * agents_in_terminal.rs, where the user's decision is). Leaving Daily asks first, in the row, with the asked answer
 * picked; nothing is saved until Switch my chats, like the computer's row (apps/desktop/src/app/window/settings_modal/
 * tabs/general/first_page.rs).
 */
function AgentsInTerminalRow({
  machine,
  answer,
  saveError,
}: {
  machine: MachineRecord;
  answer: AgentsInTerminal;
  saveError: AgentSettingsSaveError | null;
}) {
  const [asked, setAsked] = useState<AgentsInTerminal | null>(null);
  const leaving = answer === 'daily' && asked !== null ? asked : null;
  const shown = leaving ?? answer;
  const save = (next: AgentsInTerminal) => {
    setAsked(null);
    void saveAgentSettings(machine, AGENTS_IN_TERMINAL, { [AGENTS_IN_TERMINAL]: next }, (before) => ({
      ...before,
      agentsInTerminal: next,
    })).then((saved) => {
      // The chats and the session list follow the answer the computer's list carries: read it now, not at the next poll.
      if (saved) return useInventoryStore.getState().refreshMachine(machine);
      return undefined;
    });
  };
  return (
    <SettingsSection name="settings:agents:terminal">
      <SettingsGroup>
        <SegmentedRow
          label="How often do you use agents in the terminal?"
          help="Daily shows everything about agents that run in a terminal. Rarely and Sometimes hide it. Terminals themselves always stay."
          options={AGENTS_IN_TERMINAL_OPTIONS}
          value={shown}
          onChange={(next) => {
            if (next === shown) return;
            if (answer !== 'daily') save(next);
            else setAsked(next === 'daily' ? null : next);
          }}
          card={[
            leaving !== null && {
              tone: 'warning',
              title: 'Terminal chats become native',
              detail:
                'Chats with Claude, Codex and others that run in a terminal switch to native chats once they are idle. They keep the whole conversation. Terminals you opened stay as they are.',
              action: { label: 'Switch my chats', onPress: () => save(leaving) },
              secondaryAction: { label: 'Cancel', onPress: () => setAsked(null) },
            },
            saveErrorCard(saveError, AGENTS_IN_TERMINAL),
          ]}
        />
      </SettingsGroup>
      {shown === 'sometimes' ? <Caption>{SOMETIMES_NOTE}</Caption> : null}
    </SettingsSection>
  );
}

export default function AgentsPage() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { machine } = useSettingsComputer();
  const { loaded, saveError, reload } = useAgentSettings(machine);
  if (machine === null || loaded.kind !== 'values') {
    return (
      <SettingsScreenLayout>
        <AgentSettingsState machine={machine} loaded={loaded} reload={reload} />
      </SettingsScreenLayout>
    );
  }
  const { values } = loaded;
  return (
    <SettingsScreenLayout>
      <SettingsSection name="settings:agents:start">
        <SettingsGroup>
          {values.agents.length > 0 && values.defaultAgentId !== null ? (
            <PickerRow
              label="New chats start with"
              help="In every project where you haven't picked another agent."
              options={values.agents.map((agent) => ({ value: agent.agentId, label: agent.name, verbatim: true }))}
              value={values.defaultAgentId}
              unset="Last one you picked"
              onChange={(next) =>
                void saveAgentSettings(machine, 'defaultAgentId', { defaultAgentId: next }, (before) => ({
                  ...before,
                  defaultAgentId: next,
                }))
              }
              card={saveErrorCard(saveError, 'defaultAgentId')}
            />
          ) : null}
          <LinkRow
            title={AccountsCopy.title}
            onPress={() => navigation.navigate('Accounts', { machineId: machine.id })}
          />
        </SettingsGroup>
      </SettingsSection>
      {values.agentsInTerminal !== null ? (
        <AgentsInTerminalRow
          key={machine.id}
          machine={machine}
          answer={values.agentsInTerminal}
          saveError={saveError}
        />
      ) : null}
      <SettingsSection name="settings:agents:list">
        <SectionHeader title="Your agents" />
        <SettingsGroup>
          {NATIVE_MODE_AGENTS.map(({ family, label }) => {
            const agent = agentOption(values, family);
            return (
              <LinkRow
                key={family}
                title={label}
                icon={<AgentLogo icon={agent?.icon || LOGOS[family]} />}
                value={agent?.usualModel ?? undefined}
                onPress={() => navigation.navigate('SettingsPage', { page: `agent-${family}` })}
              />
            );
          })}
        </SettingsGroup>
      </SettingsSection>
      {values.compaction !== null ? (
        <SettingsSection name="settings:agents:every-agent">
          <SectionHeader title="For every agent" />
          <EveryAgentRows machine={machine} values={values.compaction} saveError={saveError} />
        </SettingsSection>
      ) : null}
      {VOICE_SUPPORTED && values.readAloud !== null ? (
        <SettingsSection name="settings:agents:read-aloud">
          <SettingsGroup>
            <ToggleRow
              label="Read aloud"
              help={[
                'Beta. Adds Read aloud to replies, and Auto-read to a chat\'s menu, on this computer and on the phones and browsers connected to it.',
                'Voice and Speed are in Settings › This phone › Chat while this is on.',
              ]}
              value={values.readAloud}
              onValueChange={(on) =>
                void saveAgentSettings(machine, 'readAloudHidden', { readAloudHidden: !on }, (before) => ({
                  ...before,
                  readAloud: on,
                }))
              }
              card={saveErrorCard(saveError, 'readAloudHidden')}
            />
          </SettingsGroup>
        </SettingsSection>
      ) : null}
    </SettingsScreenLayout>
  );
}
