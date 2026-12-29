/**
 * Settings › Connectors › Slack: the workspace's Claude accounts, each signed in to that workspace's Slack from the
 * phone. Slack sends the browser back to the computer, which a phone can't open, so its address is copied over.
 */

import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Linking } from 'react-native';

import { ConnectorsCopy } from '../../copy/connectors';
import { changeClaudeSlack, type ClaudeSlackAccount } from '../../settings/connectors';
import type { MachineRecord } from '../../machines/store';
import { SettingsSection } from './SectionBoundary';
import { Caption, LinkRow, SectionHeader, SettingsGroup } from './SettingsControls';

/** How often an open sign-in is looked at, for a browser that finished it on the computer. */
const WAITING_READ_MS = 4_000;

type Call = Parameters<typeof changeClaudeSlack>[1];

export function ClaudeSlackSection({
  machine,
  workspaceId,
  workspaceName,
  accounts,
  onChanged,
}: {
  machine: MachineRecord;
  workspaceId: string;
  /** `''` while the computer has only one workspace. */
  workspaceName: string;
  accounts: ClaudeSlackAccount[];
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ accountId: string; message: string } | null>(null);
  const waiting = accounts.some((account) => account.state === 'waiting');

  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(onChanged, WAITING_READ_MS);
    return () => clearInterval(timer);
  }, [waiting, onChanged]);

  const change = useCallback(
    async (accountId: string, call: Call) => {
      if (busy !== null) return;
      setBusy(accountId);
      setFailed(null);
      const address = call === 'finishClaudeSlackSignIn' ? (await Clipboard.getStringAsync()).trim() : undefined;
      const done = await changeClaudeSlack(machine, call, { workspaceId, accountId, address });
      setBusy(null);
      if (done.error !== null) setFailed({ accountId, message: done.error });
      else if (done.url) await Linking.openURL(done.url).catch(() => undefined);
      onChanged();
    },
    [busy, machine, workspaceId, onChanged],
  );

  return (
    <SettingsSection name="settings:connectors:claude-slack">
      <SectionHeader
        title={workspaceName ? ConnectorsCopy.slackClaudeIn(workspaceName) : ConnectorsCopy.slackClaude}
        help={ConnectorsCopy.slackClaudeDetail}
      />
      <Caption>{workspaceName ? ConnectorsCopy.slackPickFor(workspaceName) : ConnectorsCopy.slackPick}</Caption>
      {accounts.length === 0 ? <Caption>{ConnectorsCopy.slackNoAccounts}</Caption> : null}
      {accounts.map((account) => {
        const working = busy === account.accountId;
        const message = failed?.accountId === account.accountId ? failed.message : account.error;
        const card = message ? { tone: 'error' as const, title: ConnectorsCopy.slackFailed, detail: message } : null;
        if (account.state === 'waiting')
          return (
            <SettingsGroup key={account.accountId}>
              <LinkRow
                title={ConnectorsCopy.slackFinish}
                description={`${account.label} · ${ConnectorsCopy.slackWaiting}`}
                card={card}
                onPress={() => void change(account.accountId, 'finishClaudeSlackSignIn')}
              />
              <LinkRow
                title={ConnectorsCopy.slackOpenAgain}
                external
                onPress={() => void Linking.openURL(account.signInUrl).catch(() => undefined)}
              />
              <LinkRow
                title={ConnectorsCopy.slackCancel}
                onPress={() => void change(account.accountId, 'cancelClaudeSlackSignIn')}
              />
            </SettingsGroup>
          );
        const signedIn = account.state === 'signedIn';
        return (
          <SettingsGroup key={account.accountId}>
            <LinkRow
              title={account.label}
              description={
                working
                  ? signedIn
                    ? ConnectorsCopy.slackSigningOut
                    : ConnectorsCopy.connectOpening
                  : signedIn
                    ? ConnectorsCopy.slackSignedIn
                    : undefined
              }
              value={signedIn ? ConnectorsCopy.slackSignOut : ConnectorsCopy.slackSignIn}
              card={card}
              onPress={() => {
                if (!signedIn) return void change(account.accountId, 'signInClaudeSlack');
                Alert.alert(ConnectorsCopy.slackSignOutTitle, ConnectorsCopy.slackSignOutDetail(account.label), [
                  { text: ConnectorsCopy.slackCancel, style: 'cancel' },
                  {
                    text: ConnectorsCopy.slackSignOut,
                    style: 'destructive',
                    onPress: () => void change(account.accountId, 'signOutClaudeSlack'),
                  },
                ]);
              }}
            />
          </SettingsGroup>
        );
      })}
    </SettingsSection>
  );
}
