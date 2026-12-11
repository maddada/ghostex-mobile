/**
 * Settings › Connectors: the Connectors Hub map of the computer picked at the top, per workspace (what the hub has,
 * what each agent reaches and how, what reaches an agent two ways), and Connect for its apps in the phone's browser.
 * settings/connectors.ts has the user's decision; the rules stay on the computer.
 */

import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, Text, View } from 'react-native';

import { ConnectorsCopy } from '../../copy/connectors';
import { machineDisplayLabel } from '../../machines/store';
import {
  noteConnectorsReading,
  readConnectorsHub,
  readConnectorsMap,
  startConnect,
  useConnectorsComputer,
  type ConnectorsHub,
  type ConnectorsMapAgent,
  type ConnectorsMapWorkspace,
  type ConnectorsReading,
  type ConnectorWay,
} from '../../settings/connectors';
import { openAddComputer } from './openAddComputer';
import { SettingsSection } from './SectionBoundary';
import {
  Caption,
  LinkRow,
  NoticeCard,
  PickerRow,
  SectionHeader,
  SettingsScreenLayout,
  useRowStyle,
  useSettingsStyles,
} from './SettingsControls';
import { SettingsSearchAnchor } from './search/SettingsSearchAnchor';

/** After the browser comes back from a sign-in, the computer may take a few seconds to see the new app. */
const RECHECK_AFTER_RETURN_MS = 4_000;

export default function ConnectorsPage() {
  const { machine, machines, pick } = useConnectorsComputer();
  const [reading, setReading] = useState<ConnectorsReading | null>(null);
  const [hub, setHub] = useState<ConnectorsHub | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  // The app whose Connect is opening, and the last Connect that failed, by app.
  const [opening, setOpening] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<{ app: string; message: string } | null>(null);
  const connecting = useRef(false);
  // The computer shown now, so a read of the one picked before lands nowhere.
  const shown = useRef<string | null>(null);
  shown.current = machine?.id ?? null;

  const read = useCallback(
    async (recheck: boolean) => {
      if (machine === null) return;
      const [map, next] = await Promise.all([readConnectorsMap(machine), readConnectorsHub(machine, recheck)]);
      noteConnectorsReading(machine.id, map);
      if (shown.current !== machine.id) return;
      setReading(map);
      setHub(next);
    },
    [machine],
  );

  useEffect(() => {
    setReading(null);
    setHub(null);
    setConnectError(null);
    setWorkspaceId(null);
  }, [machine]);

  useFocusEffect(
    useCallback(() => {
      void read(true);
    }, [read]),
  );

  // Back from the browser after Connect: read now, and again once Composio has had time to tell the computer.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || !connecting.current) return;
      connecting.current = false;
      void read(true);
      setTimeout(() => void read(false), RECHECK_AFTER_RETURN_MS);
    });
    return () => subscription.remove();
  }, [read]);

  const map = reading?.kind === 'values' ? reading.map : null;
  const workspace = useMemo(
    () => map?.workspaces.find((entry) => entry.workspaceId === workspaceId) ?? map?.workspaces[0] ?? null,
    [map, workspaceId],
  );

  const connect = useCallback(
    async (app: string) => {
      if (machine === null || workspace === null || opening !== null) return;
      setOpening(app);
      setConnectError(null);
      const started = await startConnect(machine, workspace.workspaceId, app);
      setOpening(null);
      if (started.kind === 'failed') {
        setConnectError({ app, message: started.message });
        return;
      }
      if (started.kind === 'already') {
        void read(true);
        return;
      }
      connecting.current = true;
      await Linking.openURL(started.url).catch((error: unknown) => {
        connecting.current = false;
        setConnectError({ app, message: error instanceof Error ? error.message : String(error) });
      });
    },
    [machine, workspace, opening, read],
  );

  if (machine === null)
    return (
      <SettingsScreenLayout>
        <NoticeCard
          icon="device-desktop"
          title="No computer with Connectors"
          detail={ConnectorsCopy.noComputers}
          action={machines.length === 0 ? { label: 'Add a computer', onPress: openAddComputer } : null}
        />
      </SettingsScreenLayout>
    );

  const main = hub?.main ?? null;
  return (
    <SettingsScreenLayout>
      <SettingsSection name="settings:connectors:computer">
        <PickerRow
          label={ConnectorsCopy.computerLabel}
          options={machines.map((entry) => ({ value: entry.id, label: machineDisplayLabel(entry) }))}
          value={machine.id}
          onChange={pick}
        />
        {map !== null && map.workspaces.length > 1 && workspace !== null ? (
          <PickerRow
            label={ConnectorsCopy.workspaceLabel}
            options={map.workspaces.map((entry) => ({ value: entry.workspaceId, label: entry.name }))}
            value={workspace.workspaceId}
            onChange={setWorkspaceId}
          />
        ) : null}
        {main !== null && !main.thisComputer && main.state === 'there' && main.name.length > 0 ? (
          <Caption>{ConnectorsCopy.mainThere(main.name)}</Caption>
        ) : null}
      </SettingsSection>
      {main !== null && main.state === 'paused' && main.message !== null ? (
        <NoticeCard title={ConnectorsCopy.mainPaused} detail={main.message} />
      ) : null}
      {reading?.kind === 'failed' ? (
        <NoticeCard
          tone="error"
          title={ConnectorsCopy.readFailed}
          detail={reading.message}
          action={{ label: ConnectorsCopy.tryAgain, onPress: () => void read(false) }}
        />
      ) : null}
      {workspace !== null && map !== null ? (
        <WorkspaceMap
          workspace={workspace}
          signInsReadable={map.signInsReadable}
          hub={hub}
          opening={opening}
          connectError={connectError}
          onConnect={(app) => void connect(app)}
        />
      ) : null}
    </SettingsScreenLayout>
  );
}

function namesFor(
  workspace: ConnectorsMapWorkspace,
  agent: ConnectorsMapAgent,
  pickWay: (way: ConnectorWay[], leftOut: boolean) => boolean,
): string {
  return workspace.rows
    .filter((row) => {
      const cell = row.cells[agent.id];
      return cell !== undefined && pickWay(cell.ways, cell.leftOut);
    })
    .map((row) => row.name)
    .join(', ');
}

function wayLabel(way: ConnectorWay): string {
  switch (way) {
    case 'hub':
      return ConnectorsCopy.wayHub;
    case 'claudeAi':
      return ConnectorsCopy.wayClaudeAi;
    case 'own':
      return ConnectorsCopy.wayOwn;
  }
}

function WorkspaceMap({
  workspace,
  signInsReadable,
  hub,
  opening,
  connectError,
  onConnect,
}: {
  workspace: ConnectorsMapWorkspace;
  signInsReadable: boolean;
  hub: ConnectorsHub | null;
  opening: string | null;
  connectError: { app: string; message: string } | null;
  onConnect: (app: string) => void;
}) {
  const hubRows = workspace.rows.filter((row) => row.inHub);
  const twoWayRows = workspace.rows.filter((row) => row.twoWays);
  const agentLabel = (id: string) => {
    const agent = workspace.agents.find((entry) => entry.id === id);
    if (agent === undefined) return id;
    return agent.detail.length > 0 ? `${agent.label} (${agent.detail})` : agent.label;
  };

  const agentLines = (agent: ConnectorsMapAgent): string[] => {
    const lines: string[] = [];
    const viaHub = namesFor(workspace, agent, (ways) => ways.includes('hub'));
    const viaClaudeAi = namesFor(workspace, agent, (ways) => ways.includes('claudeAi'));
    const viaOwn = namesFor(workspace, agent, (ways) => ways.includes('own'));
    const ownWins = namesFor(workspace, agent, (_ways, leftOut) => leftOut);
    // The hub's services are listed once, above; an agent that gets the hub says only how, and what it leaves out.
    if (agent.getsHub) lines.push(agent.hubIn === 'native' ? ConnectorsCopy.nativeOnly : ConnectorsCopy.getsHub);
    else lines.push(viaHub.length > 0 ? ConnectorsCopy.viaHub(viaHub) : ConnectorsCopy.noHub);
    if (ownWins.length > 0) lines.push(ConnectorsCopy.ownWins(ownWins));
    if (viaClaudeAi.length > 0) lines.push(ConnectorsCopy.viaClaudeAi(viaClaudeAi));
    if (viaOwn.length > 0) lines.push(ConnectorsCopy.viaOwn(viaOwn));
    return lines;
  };

  // Connect: the workspace's Composio apps not connected yet, then services agents hold on their own that Composio
  // could hold instead (the computer's Move to hub, without the remove step, which stays on the computer).
  const composio = hub?.composio[workspace.workspaceId] ?? null;
  const connectRows = useMemo(() => {
    if (composio === null || !composio.signedIn) return [];
    const rows: { app: string; name: string; description: string }[] = [];
    const seen = new Set<string>();
    for (const found of workspace.found) {
      const app = found.moveToHub?.app;
      if (app === undefined || seen.has(app) || composio.apps.some((entry) => entry.slug === app && entry.connected))
        continue;
      seen.add(app);
      rows.push({ app, name: found.serviceName, description: ConnectorsCopy.connectFoundRow(found.agentLabel) });
    }
    for (const entry of composio.apps) {
      if (entry.connected || seen.has(entry.slug)) continue;
      seen.add(entry.slug);
      rows.push({ app: entry.slug, name: entry.name, description: ConnectorsCopy.connectRow });
    }
    return rows;
  }, [composio, workspace.found]);

  return (
    <>
      <SettingsSection name="settings:connectors:hub">
        <SectionHeader title={ConnectorsCopy.hubSection} />
        <Caption>{ConnectorsCopy.hubCaption}</Caption>
        {hubRows.length === 0 ? <Caption>{ConnectorsCopy.hubEmpty}</Caption> : null}
        {hubRows.map((row) => (
          <InfoRow
            key={row.service}
            title={row.name}
            lines={[
              ConnectorsCopy.through(row.sources.join(', ')),
              ...(row.sources.every((source) => source === 'gh' || source === 'gws')
                ? [ConnectorsCopy.everyAgent]
                : []),
            ]}
          />
        ))}
      </SettingsSection>
      <SettingsSection name="settings:connectors:agents">
        <SectionHeader title={ConnectorsCopy.agentsSection} />
        <Caption>{ConnectorsCopy.agentsCaption}</Caption>
        {workspace.agents.length === 0 ? <Caption>{ConnectorsCopy.agentsEmpty}</Caption> : null}
        {workspace.agents.map((agent) => (
          <InfoRow key={agent.id} title={agentLabel(agent.id)} lines={agentLines(agent)} />
        ))}
        {signInsReadable ? null : <Caption>{ConnectorsCopy.signInsHidden}</Caption>}
      </SettingsSection>
      {twoWayRows.length > 0 ? (
        <SettingsSection name="settings:connectors:two-ways">
          <SectionHeader title={ConnectorsCopy.twoWaysSection} />
          <Caption>{ConnectorsCopy.twoWaysCaption}</Caption>
          {twoWayRows.map((row) => (
            <InfoRow
              key={row.service}
              title={row.name}
              lines={Object.entries(row.cells)
                .filter(([, cell]) => cell.twoWays)
                .map(([id, cell]) => ConnectorsCopy.twoWaysLine(agentLabel(id), cell.ways.map(wayLabel).join(' + ')))}
            />
          ))}
        </SettingsSection>
      ) : null}
      {composio !== null ? (
        <SettingsSection name="settings:connectors:connect">
          <SectionHeader title={ConnectorsCopy.connectSection} />
          {composio.signedIn ? (
            <>
              <Caption>{ConnectorsCopy.connectCaption}</Caption>
              {connectRows.map((row) => (
                <LinkRow
                  key={row.app}
                  title={row.name}
                  description={opening === row.app ? ConnectorsCopy.connectOpening : row.description}
                  external
                  onPress={() => onConnect(row.app)}
                  card={
                    connectError?.app === row.app
                      ? { tone: 'error', title: ConnectorsCopy.connectFailed, detail: connectError.message }
                      : null
                  }
                />
              ))}
            </>
          ) : (
            <NoticeCard
              title={composio.unreadable ? ConnectorsCopy.composioUnreadable : ConnectorsCopy.composioOut}
              detail={composio.unreadable ? ConnectorsCopy.composioUnreadableDetail : ConnectorsCopy.composioOutDetail}
            />
          )}
          <Caption>{ConnectorsCopy.rulesNote}</Caption>
        </SettingsSection>
      ) : null}
    </>
  );
}

/** A read-only row: a title over one muted line per fact. */
function InfoRow({ title, lines }: { title: string; lines: readonly string[] }) {
  const styles = useSettingsStyles();
  const row = useRowStyle();
  return (
    <SettingsSearchAnchor label={title}>
      <View style={row} accessible accessibilityLabel={[title, ...lines].join('. ')}>
        <View style={styles.linkText}>
          <Text style={styles.linkTitle}>{title}</Text>
          {lines.map((line) => (
            <Text key={line} style={styles.linkDescription}>
              {line}
            </Text>
          ))}
        </View>
      </View>
    </SettingsSearchAnchor>
  );
}
