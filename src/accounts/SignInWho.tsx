/**
 * Which account a sign-in is for, on every step of it (opening, code, saving, done, failed): the agent, the account's
 * name and address as its row says them, and its number. The card's title names the computer.
 *
 * CDXC:AgentProviders 2027-01-01 DECISION: User, of the phone's "Signing in on Mac14": "Didn't even say which account
 * I'm logging into". Every sign-in Ghostex starts says which account it is for from the first moment, and which one to
 * pick in the browser. Broadcast mode names it by its row (`Account 2`), as the list does.
 *
 * SEE-ALSO: `account_line` in apps/desktop/src/app/window/settings_modal/tabs/accounts/connect.rs, `which_account` in
 * server/src/session_chat_account_sign_in.rs.
 */

import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { maskAccountSlot } from '../broadcast/mask';
import { AGENT_ICONS } from '../assets/agentIcons.generated';
import { AccountsCopy } from '../copy';
import { useBroadcastMode } from '../settingsSync/broadcastMode';
import { useAppearance } from '../theme/useAppearance';
import { usageProviderIconColor, usageProviderIconId, usageProviderLabel } from '../usage/usageMeters';
import type { ManagedAccount } from './client';

/** The account of a sign-in: a saved one, or `account: null` with why it has none. */
export type SignInAccount = {
  readonly provider: string;
  readonly account: ManagedAccount | null;
  /** Where the account stands in the list, which names it in Broadcast mode. */
  readonly slotIndex: number;
  /** Add account: the browser decides which account it is. */
  readonly adding: boolean;
};

export function signInAccount(
  accounts: readonly ManagedAccount[],
  provider: string,
  accountId: string | null,
): SignInAccount {
  const slotIndex = accountId === null ? -1 : accounts.findIndex((entry) => entry.id === accountId);
  return { provider, account: accounts[slotIndex] ?? null, slotIndex, adding: accountId === null };
}

/** The account to pick in the browser: its address, or its name when the address is not known; '' when neither is. */
export function accountToPick({ account, provider, slotIndex }: SignInAccount, broadcastMode: boolean): string {
  if (account === null) return '';
  // A signed-out usage-only row is named after its agent, which is no account to pick.
  const known = account.email || (account.name === usageProviderLabel(provider) ? '' : account.name);
  return known.length > 0 && broadcastMode ? maskAccountSlot(slotIndex) : known;
}

export function SignInWho({ who }: { who: SignInAccount }) {
  const appearance = useAppearance();
  const broadcastMode = useBroadcastMode();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
        icon: { width: 16, height: 16, marginTop: 1 },
        text: { flex: 1, minWidth: 0, gap: 2 },
        name: { color: appearance.foreground, fontSize: 14, lineHeight: 18, fontWeight: '600' },
        detail: { color: appearance.muted, fontSize: 12, lineHeight: 17 },
      }),
    [appearance],
  );
  const { account, provider, slotIndex, adding } = who;
  const agent = usageProviderLabel(provider);
  const iconId = usageProviderIconId(provider);
  const Icon = AGENT_ICONS[iconId];
  const name = adding
    ? AccountsCopy.newAccount(agent)
    : account === null
      ? agent
      : broadcastMode
        ? maskAccountSlot(slotIndex)
        : account.name || agent;
  const detail =
    account === null
      ? ''
      : [
          broadcastMode ? '' : account.email,
          agent,
          broadcastMode || account.number.length === 0 ? '' : AccountsCopy.accountNumber(account.number),
        ]
          .filter((part) => part.length > 0 && part !== name)
          .join(' · ');
  return (
    <View style={styles.row} accessible>
      {Icon !== undefined ? (
        <View style={styles.icon}>
          <Icon size={16} color={usageProviderIconColor(iconId, appearance.light, appearance.foreground)} />
        </View>
      ) : null}
      <View style={styles.text}>
        <Text style={styles.name}>{name}</Text>
        {detail.length > 0 ? <Text style={styles.detail}>{detail}</Text> : null}
      </View>
    </View>
  );
}
