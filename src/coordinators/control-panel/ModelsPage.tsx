/** Who does the work, and where: the rows of Settings › Coordinators as this coordinator uses them. */

import { Text, View } from 'react-native';

import { sessionChatRpc } from '../../chat/rust/transport';
import { t } from '../../i18n';
import { fill } from '../../i18n/fill';
import { CoordinatorWorkKinds } from '../../screens/settings/CoordinatorWorkKinds';
import {
  PickerRow,
  SegmentedRow,
  SettingsGroup,
  ToggleRow,
  useSettingsStyles,
} from '../../screens/settings/SettingsControls';
import { followsSettings, kindRows, lowUsage } from '../controlPanel';
import { agentName, COMPUTER_RULES, LOW_USAGE, lowUsageWords } from '../workKinds';
import { Heading, OwnRow, type PageProps } from './parts';

export function ModelsPage({ machine, store, panel, draft, close }: PageProps) {
  const styles = useSettingsStyles();
  if (!followsSettings(panel))
    return (
      <View style={styles.card}>
        <Text style={styles.cardLabel}>
          {t("Update Ghostex on that computer to change this coordinator's thread models here.")}
        </Text>
      </View>
    );
  const kinds = kindRows(panel, draft);
  const { base, own, now } = lowUsage(panel, draft);
  const computers = (panel.computerRules ?? []).flatMap(({ serverId, ...computer }) =>
    serverId ? [{ ...computer, id: serverId }] : [],
  );
  const agentChoice = (id: string): string =>
    fill('{agent}, matched by kind', {
      agent: agentName(panel.agents.find((agent) => agent.agentId === id)?.name ?? id),
    });
  return (
    <>
      <Heading title="Thread models" note="As in Settings, until you change one here." />
      <CoordinatorWorkKinds
        panel
        machine={machine}
        rows={kinds}
        agents={panel.agents}
        noRoom={panel.noRoom}
        computers={computers}
        ownKinds
        lists
        call={(method, params) => sessionChatRpc(machine, method, params)}
        onChange={(change) => {
          if (change.type === 'put') store.putKind(change.kind);
          else if (change.type !== 'page') store.dropKind(change.id);
        }}
        onError={(error) => store.say(error)}
        onLeave={close}
      />
      <Heading title="When usage runs low" />
      <SettingsGroup>
        {/* Only a list of models has a next one. */}
        {kinds.some(({ kind }) => kind.models.length > 1) ? (
          <OwnRow
            back={own.carryOn === null ? null : () => store.putLowUsage({ carryOn: null })}
            settings={t(base.carryOn ? 'On' : 'Off')}
          >
            <ToggleRow
              label="Go on with the next model"
              help="When a thread's model runs out while it works, the thread goes on with the next model in its list. Off, it waits and you pick on its card."
              value={now.carryOn}
              onValueChange={(carryOn) => store.putLowUsage({ carryOn })}
            />
          </OwnRow>
        ) : null}
        <OwnRow
          back={own.choice === null ? null : () => store.putLowUsage({ choice: null })}
          settings={t(LOW_USAGE.find(({ value }) => value === base.choice)?.label ?? '')}
        >
          <SegmentedRow
            label="When an agent runs low"
            help={lowUsageWords(now.choice)}
            options={LOW_USAGE}
            value={now.choice as (typeof LOW_USAGE)[number]['value']}
            onChange={(choice) => store.putLowUsage({ choice })}
          />
        </OwnRow>
        {now.choice === 'switch' ? (
          <OwnRow
            back={own.otherAgent === null ? null : () => store.putLowUsage({ otherAgent: null })}
            settings={base.otherAgent === '' ? t('Automatic') : agentChoice(base.otherAgent)}
          >
            <PickerRow
              label="Switch to"
              dependent
              help="Each kind of work moves to this agent's model and effort for that kind."
              options={panel.agents.map(({ agentId }) => ({ value: agentId, label: agentChoice(agentId) }))}
              value={now.otherAgent === '' ? null : now.otherAgent}
              onChange={(otherAgent) => store.putLowUsage({ otherAgent })}
            />
          </OwnRow>
        ) : null}
      </SettingsGroup>
      {computers.length === 0 ? null : (
        <>
          <Heading title="Where threads run" note="When agents may start work on each computer." />
          <SettingsGroup>
            {computers.map(({ id, name, rule, local = false, offline = false }) => {
              const mine = draft.config.computerRules?.[id]?.rule;
              return (
                <OwnRow
                  key={id}
                  back={mine === undefined ? null : () => store.putComputerRule(id, null)}
                  settings={t(COMPUTER_RULES.find(({ value }) => value === rule)?.label ?? '')}
                >
                  <PickerRow
                    label={local ? fill('{name} (this computer)', { name }) : name}
                    {...(offline ? { subtitle: 'Not connected now.' } : {})}
                    options={COMPUTER_RULES}
                    value={mine ?? rule}
                    onChange={(next) => store.putComputerRule(id, next)}
                  />
                </OwnRow>
              );
            })}
          </SettingsGroup>
        </>
      )}
    </>
  );
}
