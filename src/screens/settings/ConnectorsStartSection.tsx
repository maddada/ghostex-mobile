/**
 * Settings › Connectors › When connectors start: Start connectors only when used and, while it is on, each connector
 * the computer runs with its own choice. The same rows and words as the computer's (the Ghostex repo,
 * apps/desktop/src/app/window/settings_modal/tabs/connectors/when_used.rs).
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { ConnectorsCopy } from '../../copy/connectors';
import type { MachineRecord } from '../../machines/store';
import type { ConnectorProgram } from '../../settings/connectors';
import {
  readWhenConnectorsStart,
  saveWhenConnectorsStart,
  type WhenConnectorsStart,
} from '../../settings/connectorsWhenUsed';
import { SettingsSection } from './SectionBoundary';
import { Caption, SectionHeader, SegmentedRow, SettingsGroup, ToggleRow, type RowCardSpec } from './SettingsControls';

export function ConnectorsStartSection({
  machine,
  programs,
  onReadPrograms,
}: {
  machine: MachineRecord;
  /** A new list with every read of the map, so the choice is read again with it. */
  programs: ConnectorProgram[];
  /** Reads the list again: the computer sends an empty one while the switch is off. */
  onReadPrograms: () => Promise<void>;
}) {
  const [values, setValues] = useState<WhenConnectorsStart | null>(null);
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState<{ row: string; message: string } | null>(null);
  // A read that began before the last change shows nothing: it may still hold the old choice.
  const turn = useRef(0);

  useEffect(() => {
    const mine = ++turn.current;
    void readWhenConnectorsStart(machine).then((read) => {
      if (mine === turn.current && read !== null) setValues(read);
    });
    return () => {
      turn.current += 1;
    };
    // Another computer or a new read of the map, not every store update of the same computer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [machine.id, programs]);

  const change = useCallback(
    async (row: string, before: WhenConnectorsStart, next: Partial<WhenConnectorsStart>) => {
      const mine = ++turn.current;
      setFailed(null);
      setValues({ ...before, ...next });
      if (next.whenUsed) setReading(true);
      const message = await saveWhenConnectorsStart(machine, next);
      if (message === null && next.whenUsed) await onReadPrograms();
      if (next.whenUsed) setReading(false);
      if (message === null || mine !== turn.current) return;
      setValues(before);
      setFailed({ row, message });
    },
    [machine, onReadPrograms],
  );

  if (values === null) return null;
  const card = (row: string): RowCardSpec | null =>
    failed?.row === row ? { tone: 'error', title: ConnectorsCopy.startFailed, detail: failed.message } : null;
  return (
    <SettingsSection name="settings:connectors:start">
      <SectionHeader title={ConnectorsCopy.startTitle} />
      <SettingsGroup>
        <ToggleRow
          label={ConnectorsCopy.startWhenUsed}
          help={[ConnectorsCopy.startWhenUsedDetail, ConnectorsCopy.startWhenUsedWhich]}
          value={values.whenUsed}
          onValueChange={(whenUsed) => void change('', values, { whenUsed })}
          card={card('')}
        />
        {values.whenUsed
          ? programs.map(({ name, agents }) => (
              <SegmentedRow
                key={name}
                label={name}
                verbatim
                help={[ConnectorsCopy.startUsedBy(agents), ConnectorsCopy.startEveryChatDetail]}
                dependent
                options={[
                  { value: 'whenUsed', label: ConnectorsCopy.startThisWhenUsed },
                  { value: 'withEveryChat', label: ConnectorsCopy.startThisEveryChat },
                ]}
                value={values.withEveryChat.includes(name) ? 'withEveryChat' : 'whenUsed'}
                onChange={(choice) => {
                  const others = values.withEveryChat.filter((kept) => kept !== name);
                  void change(name, values, {
                    withEveryChat: choice === 'withEveryChat' ? [...others, name].sort() : others,
                  });
                }}
                card={card(name)}
              />
            ))
          : null}
      </SettingsGroup>
      {values.whenUsed && !reading && programs.length === 0 ? <Caption>{ConnectorsCopy.startNone}</Caption> : null}
    </SettingsSection>
  );
}
