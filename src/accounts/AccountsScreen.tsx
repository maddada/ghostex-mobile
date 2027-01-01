/**
 * Accounts: one computer's saved Claude, Codex and Grok accounts, picked at the top, with their usage and their sign-ins.
 * Reconnect and Add account start a sign-in on that computer (src/accounts/client.ts); this screen shows its page
 * link (opened in the phone's browser once it appears), the code box Claude asks for, Codex's one-time code, and how
 * it ends. A computer that can't be reached says so plainly and offers nothing that would need it.
 *
 * Opened from the chat's Accounts & limits panel (Reconnect, Add account) on the session's own computer, with the
 * account to reconnect, and from a usage pane (Manage accounts) on its computer.
 *
 * The Antigravity entry gets Sign in when its computer takes the phone's sign-in (`signInFromPhone`): the card in
 * AntigravitySignInCard.tsx follows the computer's one Antigravity sign-in (a chat's or Settings' too).
 */

import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AGENT_ICONS } from '../assets/agentIcons.generated';
import { MASK_DOTS, maskAccountSlot, maskCode, maskEmail } from '../broadcast/mask';
import { Masked } from '../broadcast/Masked';
import { useWasmMaskedText } from '../broadcast/wasmMask';
import { UsageRow } from '../chat/native/composer/AccountsPanel';
import { Glyph } from '../chat/native/transcript/icons';
import { useBroadcastMode } from '../settingsSync/broadcastMode';
import Chevron from '../components/common/Chevron';
import ActionSheet from '../components/common/ActionSheet';
import { nameWithBreaks } from '../components/common/nameBreaks';
import { NoticeCard } from '../components/common/NoticeCard';
import { AccountsCopy, LongTokenCopy, SignInAnswerCopy, UsageCopy } from '../copy';
import { usageReason } from '../i18n/usageReason';
import { readComputerIcon, useComputerIconsStore } from '../machines/computerIcons';
import { isMachineEnabled, machineDisplayLabel, useMachinesStore } from '../machines/store';
import type { RootStackParamList } from '../navigation/types';
import { machineTargetFor } from '../screens/terminal-screen/session-lookups';
import { GhostexUiScale, GhostexRadii } from '../theme/palette';
import { useAppearance, type Appearance } from '../theme/useAppearance';
import { useHour24 } from '../time/clock';
import { metersChanged, onMeterChange } from '../usage/meterChanges';
import {
  NEEDS_SIGN_IN_AMBER,
  usageProviderIconColor,
  usageProviderIconId,
  usageProviderLabel,
} from '../usage/usageMeters';

import {
  ACCOUNT_PROVIDERS,
  addableProviders,
  changeAccount,
  type Preference,
  acknowledgeSignIn,
  asksForCode,
  cancelAntigravitySignIn,
  cancelSignIn,
  isManagedProvider,
  setGrokAtLimit,
  readAntigravitySignIn,
  readManagedAccounts,
  readSignIns,
  sendAntigravityCode,
  sendSignInCode,
  signInRunning,
  startAntigravitySignIn,
  startSignIn,
  type AccountProvider,
  type GrokAtLimit,
  type GrokLimit,
  type AccountsAnswer,
  type AntigravitySignIn,
  type ManagedAccount,
  type SignInJob,
} from './client';
import { AgentReadsSection } from './AgentReadsSection';
import { SignInWho, accountToPick, signInAccount, type SignInAccount } from './SignInWho';
import { LongTokenSection } from './LongTokenSection';
import type { LongToken } from './longTokens';
import { signInAnswer, type SignInAnswer } from './signInAnswer';
import { AntigravitySignInCard, type AntigravityCardState } from './AntigravitySignInCard';

/** How often a running sign-in is asked for its progress, as desktop Settings › Accounts does. */
const POLL_MS = 2_000;
/** The list is read again this often while the screen is open (the chat Accounts panel's poll). */
const READ_EVERY_MS = 30_000;

type OpeningSignIn = { readonly provider: AccountProvider; readonly accountId: string | null };

/** What the screen knows about the picked computer's accounts. */
export type AccountsReading =
  | { kind: 'loading' }
  | { kind: 'unreachable' }
  | { kind: 'failed'; message: string }
  | {
      kind: 'accounts';
      accounts: readonly ManagedAccount[];
      /** What the computer's Add account offers of the usage-only kinds, null from an older computer (AddAccountFoot). */
      usageProvidersOffered?: readonly string[] | null;
      /** Grok's choice at a limit, null from a computer that keeps no Grok accounts. */
      grokLimit?: GrokLimit | null;
    };

type Props = NativeStackScreenProps<RootStackParamList, 'Accounts'>;

export default function AccountsScreen({ navigation, route }: Props) {
  const appearance = useAppearance();
  const all = useMachinesStore((state) => state.machines);
  const machines = useMemo(() => all.filter(isMachineEnabled), [all]);
  const [machineId, setMachineId] = useState(route.params.machineId);
  const reconnectId = useRef<string | null>(route.params.reconnectAccountId ?? null);
  const record = machines.find((machine) => machine.id === machineId) ?? null;
  const computer = record === null ? machineId : machineDisplayLabel(record);
  // The computer's system, which decides whether Add account offers Antigravity (AddAccountFoot).
  const platform = useComputerIconsStore((state) => state.facts[machineId]?.platform ?? null);
  const [reading, setReading] = useState<AccountsReading>({ kind: 'loading' });
  const [job, setJob] = useState<SignInJob | null>(null);
  const [jobError, setJobError] = useState<string | null>(null);
  const [probes, setProbes] = useState<Record<string, string>>({});
  const [picking, setPicking] = useState(false);
  const [signInsDenied, setSignInsDenied] = useState(false);
  const machineIdRef = useRef(machineId);
  useLayoutEffect(() => {
    machineIdRef.current = machineId;
  }, [machineId]);
  const ticket = useRef(0);
  // A periodic refresh invalidates an older list, never a sign-in on the same computer.
  const connection = useRef(0);
  const starting = useRef(false);
  const [opening, setOpening] = useState<OpeningSignIn | null>(null);
  const opened = useRef<string | null>(null);
  // The computer's Antigravity sign-in: the card, the entry it signs in, and the sign-in it follows.
  const [agy, setAgy] = useState<AntigravityCardState | null>(null);
  const [agyError, setAgyError] = useState<string | null>(null);
  const [agyReconnect, setAgyReconnect] = useState(false);
  const [agySending, setAgySending] = useState(false);
  const agyAccount = useRef<string | null>(null);
  const agyFollow = useRef<string | null>(null);
  const agyPressed = useRef(false);
  const agyOpened = useRef<string | null>(null);
  const agyLooked = useRef(false);

  useLayoutEffect(() => {
    navigation.setOptions({ title: AccountsCopy.title });
  }, [navigation]);

  const read = useCallback(
    (refresh: boolean) => {
      const machine = machineTargetFor(machineId);
      ticket.current += 1;
      const mine = ticket.current;
      if (machine === null) {
        setReading({ kind: 'unreachable' });
        return;
      }
      return readManagedAccounts(machine, refresh).then((answer) => {
        if (mine !== ticket.current) return;
        if (answer.ok) {
          setReading({
            kind: 'accounts',
            accounts: answer.value.accounts,
            usageProvidersOffered: answer.value.usageProvidersOffered,
            grokLimit: answer.value.grokLimit,
          });
        } else setReading(answer.unreachable ? { kind: 'unreachable' } : { kind: 'failed', message: answer.message });
      });
    },
    [machineId],
  );

  useEffect(
    () =>
      onMeterChange((id, fromSettings) => {
        if (id === machineId && !fromSettings) read(false);
      }),
    [machineId, read],
  );

  // A new computer: its accounts from the start, its own sign-in (one still running there is picked up).
  useEffect(() => {
    setReading({ kind: 'loading' });
    setOpening(null);
    setJob(null);
    setJobError(null);
    setAgy(null);
    setAgyError(null);
    agyFollow.current = null;
    agyPressed.current = false;
    agyLooked.current = false;
    read(false);
    const machine = machineTargetFor(machineId);
    if (machine !== null) void readComputerIcon(machine);
    if (machine !== null) {
      const current = connection.current;
      void readSignIns(machine).then((answer) => {
        if (current !== connection.current) return;
        if (!answer.ok) return;
        const running = answer.value.filter((entry) => signInRunning(entry) && !entry.acknowledged).at(-1);
        if (running !== undefined) setJob(running);
      });
    }
    const timer = setInterval(() => read(false), READ_EVERY_MS);
    return () => {
      clearInterval(timer);
      ticket.current += 1;
      connection.current += 1;
      starting.current = false;
    };
  }, [machineId, read]);

  const start = useCallback(
    (provider: AccountProvider, accountId: string | null) => {
      const machine = machineTargetFor(machineId);
      if (machine === null) return;
      if (starting.current || signInsDenied) return;
      starting.current = true;
      setOpening({ provider, accountId });
      setJobError(null);
      const mine = ++connection.current;
      void startSignIn(machine, provider, accountId).then((answer) => {
        if (mine !== connection.current) return;
        starting.current = false;
        setOpening(null);
        if (!answer.ok) {
          if (answer.unreachable) setReading({ kind: 'unreachable' });
          else setJobError(answer.message);
          return;
        }
        const next = answer.value.filter((item) => !item.acknowledged && item.provider === provider).at(-1);
        if (!next) {
          setJobError(AccountsCopy.failed);
          return;
        }
        setJob(next);
      });
    },
    [machineId, signInsDenied],
  );

  // Reconnect from the chat: once the accounts are read, that account's sign-in starts (only for managed accounts that need one).
  useEffect(() => {
    if (reconnectId.current === null || reading.kind !== 'accounts' || job !== null) return;
    const account = reading.accounts.find((entry) => entry.id === reconnectId.current);
    reconnectId.current = null;
    if (
      (account?.needsSignIn || account?.longToken?.coverSince) &&
      !account.usageOnly &&
      isManagedProvider(account.provider)
    ) {
      start(account.provider, account.id);
    }
  }, [reading, job, start]);

  // A running sign-in: its progress every two seconds; its page opens in the phone's browser once it appears.
  const jobId = job?.id ?? null;
  const running = job !== null && signInRunning(job);
  useEffect(() => {
    if (jobId === null || !running || signInsDenied) return undefined;
    const machine = machineTargetFor(machineId);
    if (machine === null) return undefined;
    const timer = setInterval(() => {
      const current = connection.current;
      void readSignIns(machine).then((answer) => {
        if (current !== connection.current) return;
        if (!answer.ok) return;
        const next = answer.value.find((entry) => entry.id === jobId);
        if (next === undefined) return;
        setJob((previous) => (previous?.id === jobId ? next : previous));
        if (next.status === 'complete') read(true);
      });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [jobId, running, machineId, read, signInsDenied]);
  useEffect(() => {
    if (
      signInsDenied ||
      job === null ||
      !job.url.startsWith('https://') ||
      opened.current === job.id ||
      !signInRunning(job)
    )
      return;
    opened.current = job.id;
    void Linking.openURL(job.url).catch(() => undefined);
  }, [job, signInsDenied]);

  const onSendCode = useCallback(
    (code: string) => {
      const machine = machineTargetFor(machineId);
      if (machine === null || job === null) return;
      const mine = connection.current;
      setJobError(null);
      void sendSignInCode(machine, job.id, code).then((answer) => {
        if (mine !== connection.current) return;
        setJobError(answer.ok ? null : answer.message);
      });
    },
    [machineId, job],
  );
  const onCancel = useCallback(() => {
    const machine = machineTargetFor(machineId);
    if (machine === null || job === null) return;
    const mine = connection.current;
    void cancelSignIn(machine, job.id).then((answer) => {
      if (mine !== connection.current) return;
      if (!answer.ok) {
        setJobError(answer.message);
        return;
      }
      setJobError(null);
      setJob((previous) => (previous?.id === job.id ? null : previous));
    });
  }, [machineId, job]);
  // A Codex code sign-in refused by a workspace with code sign-in off: the usual sign-in, whose last address is pasted.
  const onSignInAnotherWay = useCallback(() => {
    const machine = machineTargetFor(machineId);
    if (machine === null || job === null) return;
    if (starting.current || signInsDenied) return;
    const accountId = job.accountId.length > 0 ? job.accountId : null;
    const cancelled = job.id;
    starting.current = true;
    setJobError(null);
    const mine = connection.current;
    void cancelSignIn(machine, cancelled).then((cancel) => {
      if (mine !== connection.current) return;
      if (!cancel.ok) {
        starting.current = false;
        setJobError(cancel.message);
        return;
      }
      const next = ++connection.current;
      void startSignIn(machine, 'codex', accountId, true).then((answer) => {
        if (next !== connection.current) return;
        starting.current = false;
        if (!answer.ok) {
          if (answer.unreachable) setReading({ kind: 'unreachable' });
          else setJobError(answer.message);
          return;
        }
        const started = answer.value.filter((item) => !item.acknowledged && item.provider === 'codex').at(-1);
        if (!started) {
          setJob((previous) => (previous?.id === cancelled ? null : previous));
          setJobError(AccountsCopy.failed);
          return;
        }
        setJob(started);
      });
    });
  }, [machineId, job, signInsDenied]);
  const onDone = useCallback(() => {
    const machine = machineTargetFor(machineId);
    if (machine !== null && job !== null) void acknowledgeSignIn(machine, job.id);
    setJob(null);
    read(false);
  }, [machineId, job, read]);

  /** Where the computer's Antigravity sign-in stands, as the card shows it. */
  const applyAntigravity = useCallback(
    (answer: AccountsAnswer<AntigravitySignIn>) => {
      if (!answer.ok) {
        setAgyReconnect(false);
        if (answer.unreachable) setReading({ kind: 'unreachable' });
        else {
          setAgyError(answer.message);
          // A refused Sign in may have found it signed in some other way: the list reads it again.
          read(true);
        }
        return;
      }
      const signIn = answer.value;
      if (signIn.state === 'waiting' || signIn.state === 'checking') {
        // A computer's Switch comes without an id (it stays on the computer): nothing to follow.
        agyFollow.current = signIn.signInId.length > 0 ? signIn.signInId : null;
        setAgy({ kind: 'signIn', signIn });
        // `agy acp --login` opens no browser: the page opens on this phone once, when its own Sign in started it.
        if (agyPressed.current && signIn.url.length > 0 && agyOpened.current !== signIn.url) {
          agyOpened.current = signIn.url;
          void Linking.openURL(signIn.url).catch(() => undefined);
        }
        return;
      }
      if (signIn.state === 'failed' && signIn.signInId.length > 0 && signIn.signInId === agyFollow.current) {
        setAgy({ kind: 'signIn', signIn });
        return;
      }
      // Ended: signed in (the sign-in this card followed), or cancelled on the computer.
      const signedIn =
        agyFollow.current !== null && agyFollow.current.length > 0 && signIn.signedInId === agyFollow.current;
      agyFollow.current = null;
      setAgy(signedIn ? { kind: 'connected' } : null);
      read(signedIn);
    },
    [read],
  );

  const startAntigravity = useCallback(
    (accountId: string) => {
      const machine = machineTargetFor(machineId);
      if (machine === null) return;
      agyAccount.current = accountId;
      agyPressed.current = true;
      agyFollow.current = null;
      setAgyError(null);
      setAgyReconnect(false);
      void startAntigravitySignIn(machine, accountId).then(applyAntigravity);
    },
    [machineId, applyAntigravity],
  );

  // A sign-in that already runs on the computer (a chat's, or Settings') shows once its entry is read.
  useEffect(() => {
    if (agyLooked.current || reading.kind !== 'accounts') return;
    if (!reading.accounts.some((account) => account.signInFromPhone)) return;
    agyLooked.current = true;
    const machine = machineTargetFor(machineId);
    if (machine === null) return;
    void readAntigravitySignIn(machine).then((answer) => {
      if (answer.ok && (answer.value.state === 'waiting' || answer.value.state === 'checking')) {
        applyAntigravity(answer);
      }
    });
  }, [reading, machineId, applyAntigravity]);

  // While it runs: its progress every two seconds.
  const agyRunning = agy?.kind === 'signIn' && (agy.signIn.state === 'waiting' || agy.signIn.state === 'checking');
  useEffect(() => {
    if (!agyRunning) return undefined;
    const machine = machineTargetFor(machineId);
    if (machine === null) return undefined;
    const timer = setInterval(() => {
      void readAntigravitySignIn(machine).then((answer) => {
        // A lost answer while polling is tried again on the next tick, not shown as unreachable.
        if (answer.ok) applyAntigravity(answer);
      });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [agyRunning, machineId, applyAntigravity]);

  const onAntigravityFinish = useCallback(
    async (code: string) => {
      const machine = machineTargetFor(machineId);
      const signInId = agy?.kind === 'signIn' ? agy.signIn.signInId : '';
      if (machine === null || signInId.length === 0) return false;
      setAgySending(true);
      setAgyError(null);
      setAgyReconnect(false);
      const answer = await sendAntigravityCode(machine, signInId, code);
      setAgySending(false);
      if (!answer.ok) {
        setAgyError(answer.message);
        setAgyReconnect(answer.unreachable);
        // Link down: the box keeps the code for Finish again. Any other refusal spent it.
        return !answer.unreachable;
      }
      void readAntigravitySignIn(machine).then((next) => {
        if (next.ok) applyAntigravity(next);
      });
      return true;
    },
    [machineId, agy, applyAntigravity],
  );
  const onAntigravityCancel = useCallback(() => {
    const machine = machineTargetFor(machineId);
    agyFollow.current = null;
    setAgy(null);
    setAgyError(null);
    if (machine !== null) void cancelAntigravitySignIn(machine).then(() => read(false));
  }, [machineId, read]);
  const onAntigravityClose = useCallback(() => {
    agyFollow.current = null;
    setAgy(null);
    setAgyError(null);
    read(false);
  }, [read]);

  // The switch's sheet says, for each computer, whether it answers and how many accounts it keeps.
  useEffect(() => {
    if (!picking) return undefined;
    let live = true;
    for (const machine of machines) {
      const target = machineTargetFor(machine.id);
      if (target === null) continue;
      void readManagedAccounts(target, false).then((answer) => {
        if (!live) return;
        setProbes((known) => ({
          ...known,
          [machine.id]: answer.ok ? AccountsCopy.reachable(answer.value.accounts.length) : AccountsCopy.cantReachShort,
        }));
      });
    }
    return () => {
      live = false;
    };
  }, [picking, machines]);
  // Computers that answer first, then the ones still asked, then the ones that couldn't be reached.
  const rank = (id: string) => (probes[id] === undefined ? 1 : probes[id] === AccountsCopy.cantReachShort ? 2 : 0);
  const sorted = [...machines].sort((a, b) => rank(a.id) - rank(b.id));

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: appearance.page }} edges={['bottom']}>
      <AccountsBody
        key={machineId}
        longToken={(account, onToken) => (
          <LongTokenSection
            key={account.id}
            machineId={machineId}
            computer={computer}
            account={account}
            onToken={onToken}
          />
        )}
        onPreference={async (account, choice) => {
          const machine = machineTargetFor(machineId);
          if (!machine) return AccountsCopy.unreachableTitle(computer);
          const mine = connection.current;
          const result = await changeAccount(machine, account, choice);
          if (!result.ok) return result.message;
          // Keep the controls busy until the computer's saved state replaces this
          // one. Otherwise a second press can submit the same stale toggle.
          if (choice === 'pause' || choice === 'sidebar' || choice === 'remove') metersChanged(machineId, true);
          if (mine === connection.current) await read(false);
          return null;
        }}
        onGrokAtLimit={async (choice) => {
          const machine = machineTargetFor(machineId);
          if (!machine) return AccountsCopy.unreachableTitle(computer);
          const mine = connection.current;
          const result = await setGrokAtLimit(machine, choice);
          if (!result.ok) return result.message;
          if (mine === connection.current) await read(false);
          return null;
        }}
        computer={computer}
        platform={platform}
        canPick={machines.length > 1}
        onPick={() => setPicking(true)}
        reading={reading}
        opening={opening}
        job={job}
        jobError={jobError}
        onRetry={() => {
          setReading({ kind: 'loading' });
          read(true);
        }}
        onReconnect={(account) => {
          if (!account.usageOnly && isManagedProvider(account.provider)) {
            start(account.provider, account.id);
          } else if (account.signInFromPhone) {
            startAntigravity(account.id);
          }
        }}
        antigravity={
          agy !== null && reading.kind !== 'unreachable' ? (
            <AntigravitySignInCard
              key={agy.kind === 'signIn' ? agy.signIn.signInId : 'connected'}
              card={agy}
              who={signInAccount(
                reading.kind === 'accounts' ? reading.accounts : [],
                'antigravity',
                (reading.kind === 'accounts'
                  ? reading.accounts.find((account) => account.provider === 'antigravity')?.id
                  : undefined) ?? '',
              )}
              computer={computer}
              sending={agySending}
              error={agyError}
              reconnect={agyReconnect}
              onOpenPage={(url) => {
                if (url.startsWith('https://')) void Linking.openURL(url).catch(() => undefined);
              }}
              onFinish={onAntigravityFinish}
              onCancel={onAntigravityCancel}
              onTryAgain={() => {
                if (agyAccount.current !== null) startAntigravity(agyAccount.current);
                else onAntigravityClose();
              }}
              onClose={onAntigravityClose}
            />
          ) : agyError !== null ? (
            <Text style={{ color: appearance.muted, fontSize: 13, lineHeight: 18 }}>
              <Masked text={agyError} />
            </Text>
          ) : null
        }
        antigravityBusy={agy !== null}
        onAdd={(provider) => start(provider, null)}
        onOpenPage={(url) => {
          if (url.startsWith('https://')) void Linking.openURL(url).catch(() => undefined);
        }}
        onSendCode={onSendCode}
        onSignInAnotherWay={onSignInAnotherWay}
        onCancel={onCancel}
        onDone={onDone}
        onOpenCliProxy={() => navigation.navigate('CliProxyStatus', { machineId })}
        agentReads={
          <AgentReadsSection
            machineId={machineId}
            onDeniedChange={setSignInsDenied}
            onAccessSaved={(allowed) => {
              if (machineIdRef.current !== machineId) return;
              if (!allowed) {
                setJob(null);
                setJobError(null);
              }
              read(false);
            }}
          />
        }
        signInsDenied={signInsDenied}
      />
      <ActionSheet
        visible={picking}
        title={AccountsCopy.pickComputer}
        subtitle={AccountsCopy.pickSubtitle}
        items={sorted.map((machine) => ({
          key: machine.id,
          machineId: machine.id,
          label: machineDisplayLabel(machine),
          selected: machine.id === machineId,
          detail: probes[machine.id] ?? AccountsCopy.asking,
          onPress: () => {
            setPicking(false);
            reconnectId.current = null;
            setMachineId(machine.id);
          },
        }))}
        onClose={() => setPicking(false)}
      />
    </SafeAreaView>
  );
}

/** The screen's body as it draws one state: the computer switch, then the accounts or why they can't be shown. */
export function AccountsBody({
  computer,
  platform = null,
  canPick,
  onPick,
  reading,
  job,
  jobError,
  onRetry,
  onReconnect,
  onAdd,
  onOpenPage,
  onSendCode,
  onSignInAnotherWay = () => undefined,
  onCancel,
  onDone,
  onOpenCliProxy,
  opening = null,
  agentReads,
  onPreference,
  onGrokAtLimit,
  longToken,
  signInsDenied = false,
  antigravity = null,
  antigravityBusy = false,
}: {
  computer: string;
  /** The computer's system (`macos`, `windows`, `linux`), null while unknown. */
  platform?: string | null;
  canPick: boolean;
  onPick: () => void;
  reading: AccountsReading;
  job: SignInJob | null;
  jobError: string | null;
  onRetry: () => void;
  onReconnect: (account: ManagedAccount) => void;
  onAdd: (provider: AccountProvider) => void;
  onOpenPage: (url: string) => void;
  onSendCode: (code: string) => void;
  /** A Codex code sign-in's Sign in another way (the usual sign-in, whose last address is pasted). */
  onSignInAnotherWay?: () => void;
  onCancel: () => void;
  onDone: () => void;
  onOpenCliProxy?: () => void;
  onPreference?: (account: ManagedAccount, choice: Preference) => Promise<string | null>;
  /** Saves what a Grok chat does at its limit; says why when it didn't go through. */
  onGrokAtLimit?: (choice: GrokAtLimit) => Promise<string | null>;
  /** A Claude account's One-year sign-in section, which says what it read for the page's first line. */
  longToken?: (account: ManagedAccount, onToken: (token: LongToken | null) => void) => ReactNode;
  /** A sign-in just started, before the computer answered with it. */
  opening?: OpeningSignIn | null;
  agentReads?: ReactNode;
  /** Don't allow is chosen: Ghostex reads no account, so the list is left out. */
  signInsDenied?: boolean;
  /** The Antigravity sign-in card (AntigravitySignInCard), or why its Sign in was refused. */
  antigravity?: ReactNode;
  /** The Antigravity card shows: no other sign-in starts meanwhile. */
  antigravityBusy?: boolean;
}) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const [privacy, setPrivacy] = useState(false);
  const [oneYear, setOneYear] = useState<{ accountId: string; token: LongToken | null } | null>(null);
  const [managedId, setManagedId] = useState<string | null>(null);
  const [later, setLater] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [issue, setIssue] = useState<string | null>(null);
  const [remove, setRemove] = useState(false);
  const signingIn = (job !== null && signInRunning(job)) || antigravityBusy;
  const activeJob = job !== null && !signInsDenied && (later !== job.id || !signInRunning(job));
  const selected =
    reading.kind === 'accounts'
      ? reading.accounts.find((a) => a.id === managedId && (a.usageOnly || !signInsDenied))
      : undefined;
  const broadcastMode = useBroadcastMode();
  const listed = reading.kind === 'accounts' ? reading.accounts : [];
  const selectedName =
    selected === undefined
      ? ''
      : broadcastMode
        ? maskAccountSlot(Math.max(0, listed.findIndex((entry) => entry.id === selected.id)))
        : selected.name;
  const selectedDefault =
    selected === undefined
      ? ''
      : broadcastMode
        ? broadcastDefaultLabel(
            listed.filter((entry) => entry.provider === selected.provider),
            selected.defaultLabel ?? '',
          )
        : (selected.defaultLabel ?? '');
  const hasOneYear = longToken !== undefined && selected?.provider === 'claude' && !selected.usageOnly;
  const oneYearRead = oneYear !== null && oneYear.accountId === selected?.id;
  const worked =
    selected === undefined
      ? null
      : signInAnswer(selected, oneYearRead ? oneYear.token : null, computer, Date.now());
  // Until its one-year sign-in is read, the day could be the wrong one.
  const answer =
    worked !== null && hasOneYear && !oneYearRead && !selected?.needsSignIn && selected?.longToken === null && selected.oneYear === null
      ? 'checking'
      : worked;
  const focus = opening !== null || activeJob || antigravityBusy;
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const screen = privacy ? 'privacy' : focus ? 'sign-in' : (selected?.id ?? 'overview');
  useLayoutEffect(() => scroll.current?.scrollTo({ y: 0, animated: false }), [screen]);
  const button = (text: string, run: () => void, disabled = false) => (
    <Pressable
      key={text}
      accessibilityRole="button"
      disabled={disabled}
      onPress={run}
      style={({ pressed }) => [styles.neutralButton, pressed && styles.neutralPressed, disabled && styles.dim]}
    >
      <Text style={styles.neutralLabel}>{text}</Text>
    </Pressable>
  );
  const pendingChange = useRef(false);
  const change = async (choice: Preference, account = selected) => {
    if (!onPreference || !account) return;
    await save(async () => {
      const reason = await onPreference(account, choice);
      if (!reason && choice === 'remove') {
        setRemove(false);
        setManagedId(null);
      }
      return reason;
    });
  };
  const save = async (run: () => Promise<string | null>) => {
    if (pendingChange.current) return;
    pendingChange.current = true;
    setSaving(true);
    setIssue(null);
    try {
      setIssue(await run());
    } catch {
      setIssue('Couldn’t save changes. Check the connection and try again.');
    } finally {
      pendingChange.current = false;
      setSaving(false);
    }
  };
  return (
    <ScrollView
      ref={scroll}
      style={styles.scroll}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={privacy ? styles.foot : styles.hidden}>
        {button('Back to accounts', () => setPrivacy(false))}
        <Text style={styles.computerTitle} accessibilityRole="header">
          {AccountsCopy.readsTitle}
        </Text>
        {agentReads}
        <Text style={styles.paragraph}>Each computer keeps its logins. A new computer still needs a sign-in.</Text>
      </View>
      {!privacy ? (
        <>
          {!selected && !focus ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={AccountsCopy.computerLabel(computer)}
              accessibilityHint={canPick ? AccountsCopy.pickComputerHint : undefined}
              disabled={!canPick}
              onPress={onPick}
              style={({ pressed }) => [styles.computer, pressed && styles.pressed]}
            >
              <View style={styles.computerText}>
                <Text style={styles.computerTitle} numberOfLines={1}>
                  {AccountsCopy.computerLabel(computer)}
                </Text>
                <Text style={styles.paragraph}>{AccountsCopy.computerDescription}</Text>
              </View>
              {canPick ? <Chevron down /> : null}
            </Pressable>
          ) : null}
          {signInsDenied && !focus ? (
            <Text style={styles.paragraph}>{AccountsCopy.accountsOff}</Text>
          ) : null}
          {reading.kind === 'unreachable' ? (
            <NoticeCard
              icon="wifi-off"
              title={AccountsCopy.unreachableTitle(computer)}
              detail={AccountsCopy.unreachableDetail(computer)}
              action={{ label: AccountsCopy.tryAgain, onPress: onRetry }}
            />
          ) : null}
          {reading.kind === 'failed' ? (
            <NoticeCard
              tone="error"
              title={AccountsCopy.readFailedTitle}
              detail={reading.message}
              action={{ label: AccountsCopy.tryAgain, onPress: onRetry }}
            />
          ) : null}
          {reading.kind === 'loading' ? (
            <View style={styles.pending}>
              <ActivityIndicator size="small" color={appearance.muted} />
              <Text style={styles.paragraph}>{AccountsCopy.loading(computer)}</Text>
            </View>
          ) : null}

          {opening !== null ? (
            <View style={styles.card}>
              <Text style={styles.strong}>{AccountsCopy.signingInOn(computer)}</Text>
              <SignInWho who={signInAccount(listed, opening.provider, opening.accountId)} />
              <OpeningLine who={signInAccount(listed, opening.provider, opening.accountId)} />
            </View>
          ) : null}
          {job !== null && activeJob && reading.kind !== 'unreachable' ? (
            <>
              <SignInCard
                key={job.id}
                job={job}
                who={signInAccount(listed, job.provider, job.accountId.length > 0 ? job.accountId : null)}
                computer={computer}
                error={jobError}
                onOpenPage={onOpenPage}
                onSendCode={onSendCode}
                onSignInAnotherWay={onSignInAnotherWay}
                onCancel={onCancel}
                onDone={onDone}
              />
              {signInRunning(job)
                ? button('Finish later', () => {
                    setManagedId(null);
                    setLater(job.id);
                  })
                : null}
              {job.status === 'failed'
                ? button(
                    'Try again',
                    () => {
                      const account =
                        reading.kind === 'accounts' ? reading.accounts.find((a) => a.id === job.accountId) : undefined;
                      onDone();
                      if (account) onReconnect(account);
                      else if (!job.accountId) onAdd(job.provider);
                    },
                    !!job.accountId &&
                      (reading.kind !== 'accounts' || !reading.accounts.some((a) => a.id === job.accountId)),
                  )
                : null}
            </>
          ) : null}
          {job === null && jobError !== null ? (
            <Text style={styles.paragraph}>
              <Masked text={jobError} />
            </Text>
          ) : null}
          {reading.kind !== 'unreachable' ? antigravity : null}

          {!focus && job !== null && !signInsDenied ? (
            <View style={styles.card}>
              <SignInWho who={signInAccount(listed, job.provider, job.accountId.length > 0 ? job.accountId : null)} />
              {button(AccountsCopy.resumeSignIn, () => setLater(null))}
            </View>
          ) : null}
          {!focus && selected ? (
            <>
              {button(
                'Back to accounts',
                () => {
                  setManagedId(null);
                  setIssue(null);
                  setRemove(false);
                },
                saving,
              )}
              <AccountRow
                account={selected}
                slotIndex={
                  reading.kind === 'accounts'
                    ? Math.max(0, reading.accounts.findIndex((entry) => entry.id === selected.id))
                    : 0
                }
                computer={computer}
                busy={saving}
                onReconnect={() => onReconnect(selected)}
                answer={answer}
              />
              {hasOneYear
                ? longToken?.(selected, (token) => setOneYear({ accountId: selected.id, token }))
                : null}
              {onPreference ? (
                <>
                  <Text style={styles.sectionHeading}>Preferences</Text>
                  <View style={styles.card}>
                    {selected.disabled ? (
                      <Text style={styles.paragraph}>Resuming restores your previous sidebar setting.</Text>
                    ) : (
                      <>
                        {!selected.usageOnly ? (
                          <>
                            <Text style={styles.strong}>Use this account</Text>
                            <Text style={styles.paragraph}>
                              {selected.automatic ? 'Automatically' : 'Only when I pick it'}
                            </Text>
                            {button(
                              selected.automatic ? 'Use only when I pick it' : 'Use automatically',
                              () => void change(selected.automatic ? 'manual' : 'automatic'),
                              saving,
                            )}
                          </>
                        ) : null}
                        {button(
                          selected.shown ? 'Hide usage in the sidebar' : 'Show usage in the sidebar',
                          () => void change('sidebar'),
                          saving,
                        )}
                        {!selected.usageOnly ? (
                          <>
                            <Text style={styles.strong}>New {usageProviderLabel(selected.provider)} chats</Text>
                            <Text style={styles.paragraph}>
                              Current choice · {selectedDefault}. Open chats keep their accounts.
                            </Text>
                            {selected.status === 'ready'
                              ? button(
                                  selected.startsHere ? 'Use Auto for new chats' : 'Start new chats here',
                                  () => void change(selected.startsHere ? 'autoDefault' : 'default'),
                                  saving,
                                )
                              : null}
                          </>
                        ) : null}
                      </>
                    )}
                    {button(selected.disabled ? 'Resume account' : 'Pause account', () => void change('pause'), saving)}
                  </View>
                  {remove ? (
                    <View style={styles.card}>
                      {/* With several computers the question says which one (CDXC:Settings 2026-12-24 in settings/settingsComputer.ts). */}
                      <Text style={styles.strong}>
                        Remove {selectedName} from {canPick ? computer : 'Ghostex'}?
                      </Text>
                      <Text style={styles.paragraph}>
                        {selected.usageOnly || selected.removeDeletesSignIn
                          ? `This deletes its saved sign-in from ${computer}. You can add it again later.`
                          : AccountsCopy.removeKeeps(computer, selected.provider)}
                        {!selected.usageOnly && selected.chatCount
                          ? ` ${selected.chatCount === 1 ? 'One saved chat is linked' : selected.chatCount + ' saved chats are linked'}. Choose another account to resume.`
                          : ''}
                      </Text>
                      {button('Remove from Ghostex', () => void change('remove'), saving)}
                      {button('Cancel', () => setRemove(false), saving)}
                    </View>
                  ) : (
                    button('Remove account…', () => setRemove(true), saving)
                  )}
                  {issue ? (
                    <Text style={styles.paragraph}>
                      <Masked text={issue} />
                    </Text>
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
          {reading.kind === 'accounts' && !focus && !selected ? (
            <AccountsListSection
              onManage={(id) => {
                setIssue(null);
                setManagedId(id);
              }}
              grokLimit={reading.grokLimit ?? null}
              onGrokAtLimit={onGrokAtLimit ? (choice) => void save(() => onGrokAtLimit(choice)) : undefined}
              onPause={onPreference ? (account) => void change('pause', account) : undefined}
              saving={saving}
              issue={issue}
              signInsDenied={signInsDenied}
              accounts={reading.accounts}
              computer={computer}
              platform={platform}
              usageProvidersOffered={reading.usageProvidersOffered ?? null}
              signingIn={signingIn}
              onReconnect={onReconnect}
              onAdd={onAdd}
            />
          ) : null}

          {!focus && !selected && agentReads ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setPrivacy(true)}
              style={({ pressed }) => [styles.computer, pressed && styles.pressed]}
            >
              <View style={styles.computerText}>
                <Text style={styles.strong}>{AccountsCopy.readsTitle}</Text>
                <Text style={styles.paragraph}>{AccountsCopy.readsDescription}</Text>
              </View>
              <Chevron />
            </Pressable>
          ) : null}
          {!focus && !selected && !signInsDenied && onOpenCliProxy !== undefined ? (
            <Pressable
              accessibilityRole="button"
              onPress={onOpenCliProxy}
              style={({ pressed }) => [styles.computer, pressed && styles.pressed]}
            >
              <View style={styles.computerText}>
                <Text style={styles.strong}>{AccountsCopy.cliProxyButton}</Text>
                <Text style={styles.paragraph}>{AccountsCopy.cliProxyDescription}</Text>
              </View>
              <Chevron />
            </Pressable>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

/**
 * An account as Broadcast mode names it: its slot (`Account 2`), as the account rows do (`maskAccountSlot`).
 * CDXC:ScreenshotMode 2026-12-20 WHY: the Remove confirmation and the "New chats" line named the account itself
 * (Astra review). A pinned account that isn't listed is only "the pinned account".
 */
function broadcastDefaultLabel(accounts: readonly ManagedAccount[], label: string): string {
  const index = accounts.findIndex((account) => account.startsHere === true);
  if (index < 0) return label === 'Auto' || label === 'Custom rule' || label === 'Pinned' ? label : 'The pinned account';
  const slot = maskAccountSlot(index);
  return label.startsWith('Auto while ') ? `Auto while ${slot} is paused` : slot;
}

/**
 * CDXC:Settings 2026-12-28 DECISION:
 * User, on the Accounts page's drawings (layout A, "One group" for the accounts that need a sign-in): "make it able to
 * disable an acc to hide it from the top there bring it bottom of it's own part of the list". Every account whose
 * sign-in is missing stands in Needs you, above the lists, with Pause beside its sign-in; a paused one is last in its
 * agent's list, with Resume.
 * SEE-ALSO: apps/desktop/src/app/window/settings_modal/tabs/accounts/rows.rs in Ghostex.
 */
function AccountsListSection({
  onManage,
  onPause,
  grokLimit,
  onGrokAtLimit,
  saving,
  issue,
  signInsDenied,
  accounts,
  computer,
  platform,
  usageProvidersOffered,
  signingIn,
  onReconnect,
  onAdd,
}: {
  onManage: (id: string) => void;
  /** Pauses the account, or resumes a paused one. */
  onPause?: (account: ManagedAccount) => void;
  grokLimit: GrokLimit | null;
  onGrokAtLimit?: (choice: GrokAtLimit) => void;
  saving: boolean;
  /** Why the last Pause or Resume didn't go through. */
  issue: string | null;
  signInsDenied: boolean;
  accounts: readonly ManagedAccount[];
  computer: string;
  platform: string | null;
  usageProvidersOffered: readonly string[] | null;
  signingIn: boolean;
  onReconnect: (account: ManagedAccount) => void;
  onAdd: (provider: AccountProvider) => void;
}) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const managedAccounts = signInsDenied ? [] : accounts.filter((account) => !account.usageOnly);
  const broadcastMode = useBroadcastMode();
  const usageOnlyAccounts = accounts.filter((account) => account.usageOnly);
  const waits = (account: ManagedAccount) => account.needsSignIn && !account.signInIgnored;
  const needsYou = [...managedAccounts, ...usageOnlyAccounts].filter(waits);
  // Broadcast mode names an account by its place among its agent's accounts, wherever its row stands.
  const slotOf = (account: ManagedAccount) =>
    (account.usageOnly ? usageOnlyAccounts : managedAccounts.filter((a) => a.provider === account.provider)).indexOf(
      account,
    );
  const row = (account: ManagedAccount) => (
    <AccountRow
      key={`${account.provider}:${account.id}`}
      account={account}
      slotIndex={slotOf(account)}
      computer={computer}
      busy={signingIn || saving}
      onManage={() => onManage(account.id)}
      onPause={onPause && (account.disabled || waits(account)) ? () => onPause(account) : undefined}
      onReconnect={!account.usageOnly || account.signInFromPhone ? () => onReconnect(account) : null}
    />
  );
  return (
    <>
      {needsYou.length > 0 ? (
        <View style={styles.foot}>
          <Text style={styles.sectionHeading} accessibilityRole="header">
            {AccountsCopy.needsYou}
          </Text>
          {needsYou.map(row)}
        </View>
      ) : null}
      {issue !== null ? (
        <Text style={styles.paragraph}>
          <Masked text={issue} />
        </Text>
      ) : null}
      {ACCOUNT_PROVIDERS.map((provider) => {
        const all = managedAccounts.filter((a) => a.provider === provider);
        const rows = all.filter((a) => !waits(a));
        if (!rows.length) return null;
        return (
          <View style={styles.foot} key={provider}>
            <Text style={styles.sectionHeading} accessibilityRole="header">
              {AccountsCopy.provider[provider]} · New chats ·{' '}
              {broadcastMode ? broadcastDefaultLabel(all, all[0]?.defaultLabel ?? 'Auto') : (all[0]?.defaultLabel ?? 'Auto')}
            </Text>
            {rows.map(row)}
            {provider === 'grok' && grokLimit !== null && grokLimit.choices.length > 1 && onGrokAtLimit ? (
              <GrokAtLimitCard limit={grokLimit} saving={saving} onChoose={onGrokAtLimit} />
            ) : null}
          </View>
        );
      })}
      {usageOnlyAccounts.some((account) => !waits(account)) ? (
        <>
          <Text style={styles.sectionHeading} accessibilityRole="header">
            {AccountsCopy.usageOnlyHeading}
          </Text>
          {usageOnlyAccounts.filter((account) => !waits(account)).map(row)}
        </>
      ) : null}
      <AddAccountFoot
        signInsDenied={signInsDenied}
        accounts={accounts}
        computer={computer}
        platform={platform}
        usageProvidersOffered={usageProvidersOffered}
        grokLimit={grokLimit}
        signingIn={signingIn}
        onAdd={onAdd}
      />
    </>
  );
}

/** What a Grok chat does at its limit, under the Grok accounts, while the computer offers more than one way. */
function GrokAtLimitCard({
  limit,
  saving,
  onChoose,
}: {
  limit: GrokLimit;
  saving: boolean;
  onChoose: (choice: GrokAtLimit) => void;
}) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const [picking, setPicking] = useState(false);
  return (
    <View style={styles.card}>
      <Text style={styles.strong}>{AccountsCopy.grokAtLimitTitle}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${AccountsCopy.grokAtLimitTitle}: ${AccountsCopy.grokAtLimit[limit.picked]}`}
        disabled={saving}
        onPress={() => setPicking(true)}
        style={({ pressed }) => [styles.neutralButton, pressed && styles.neutralPressed, saving && styles.dim]}
      >
        <Text style={styles.neutralLabel}>{AccountsCopy.grokAtLimit[limit.picked]}</Text>
      </Pressable>
      <ActionSheet
        visible={picking}
        title={AccountsCopy.grokAtLimitTitle}
        items={limit.choices.map((choice) => ({
          key: choice,
          label: AccountsCopy.grokAtLimit[choice],
          selected: choice === limit.picked,
          onPress: () => {
            setPicking(false);
            if (choice !== limit.picked) onChoose(choice);
          },
        }))}
        onClose={() => setPicking(false)}
      />
    </View>
  );
}

/** The kinds Ghostex shows only the usage of. The phone can't add them: their sign-in runs in Settings on the computer. */
const USAGE_ONLY_PROVIDERS = ['grok', 'cursor', 'antigravity', 'copilot'] as const;

/**
 * The usage-only kinds that computer's Settings › Accounts › Add account offers, so the phone never points at a row the
 * computer doesn't have.
 *
 * CDXC:AgentProviders 2026-12-02 DECISION:
 * User (Q248, "Yes, for new enough computers"): Antigravity's logo and pointer show for a Windows computer too, but only
 * when that computer offers Antigravity in Add account. A computer that says what it offers (gxserver's
 * `usageProvidersOffered`) is taken at its word; an older one keeps the earlier rule, Antigravity on macOS and Linux only
 * (a Windows computer, or one whose system isn't known yet, gets no Antigravity pointer).
 * SEE-ALSO: server/src/accounts/usage_only/mod.rs (`offered_here`) in Ghostex.
 */
function offeredUsageProviders(
  platform: string | null,
  usageProvidersOffered: readonly string[] | null,
): readonly (typeof USAGE_ONLY_PROVIDERS)[number][] {
  if (usageProvidersOffered !== null) {
    return USAGE_ONLY_PROVIDERS.filter((provider) => usageProvidersOffered.includes(provider));
  }
  // A computer that doesn't say what it offers is older than Grok Build usage (2026-12-03), so it never offers it.
  const older = USAGE_ONLY_PROVIDERS.filter((provider) => provider !== 'grok');
  return platform === 'macos' || platform === 'linux' ? older : older.filter((provider) => provider !== 'antigravity');
}

/**
 * The list's foot, as on the computer: one Add account button that starts with picking the agent, or, with nothing
 * saved yet, a card whose button does.
 *
 * CDXC:Settings 2026-12-12 DECISION:
 * User, on the Accounts design review (Q1 "Agent first", then "implement pls"): adding an account starts by picking the
 * agent, Claude or Codex (and Grok, where the computer keeps Grok accounts), and an empty list asks for that choice. Supersedes the logos above Add account (2026-12-01,
 * Q330/Q335/Q338). The usage-only kinds sign in only in Settings on the computer, which the sheet says.
 * SEE-ALSO: apps/desktop/src/app/window/settings_modal/tabs/accounts/manager.rs (`render_add_pick`) in Ghostex.
 */
function AddAccountFoot({
  signInsDenied,
  accounts,
  computer,
  platform,
  usageProvidersOffered,
  grokLimit,
  signingIn,
  onAdd,
}: {
  signInsDenied: boolean;
  accounts: readonly ManagedAccount[];
  computer: string;
  platform: string | null;
  usageProvidersOffered: readonly string[] | null;
  grokLimit: GrokLimit | null;
  signingIn: boolean;
  onAdd: (provider: AccountProvider) => void;
}) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const [picking, setPicking] = useState(false);
  const managed: readonly AccountProvider[] = signInsDenied ? [] : addableProviders(grokLimit);
  // A kind that can be added as an account here isn't pointed at on the computer as well.
  const offered = offeredUsageProviders(platform, usageProvidersOffered).filter(
    (provider) => !managed.some((kind) => kind === provider),
  );
  if (managed.length === 0) return null;
  // No account yet: offer the agents directly.
  const empty = accounts.length === 0;
  return (
    <View style={styles.foot}>
      {empty ? (
        <>
          <Text style={styles.computerTitle} accessibilityRole="header">
            {AccountsCopy.chooseAgentTitle}
          </Text>
          <Text style={styles.paragraph}>
            Save an account on {computer} for usage and switching. Saved accounts for each agent share chat history.
          </Text>
          <View style={styles.actions}>
            {managed.map((provider) => {
              const Icon = AGENT_ICONS[usageProviderIconId(provider)];
              return (
                <Pressable
                  key={provider}
                  accessibilityRole="button"
                  onPress={() => onAdd(provider)}
                  disabled={signingIn}
                  style={({ pressed }) => [
                    styles.account,
                    styles.choice,
                    pressed && styles.pressed,
                    signingIn && styles.dim,
                  ]}
                >
                  {Icon ? (
                    <Icon
                      size={23}
                      color={usageProviderIconColor(
                        usageProviderIconId(provider),
                        appearance.light,
                        appearance.foreground,
                      )}
                    />
                  ) : null}
                  <Text style={styles.strong}>{AccountsCopy.provider[provider]}</Text>
                  <Text style={styles.paragraph}>Sign in on {computer}</Text>
                </Pressable>
              );
            })}
          </View>
          {offered.length ? (
            <View style={styles.card}>
              <Text style={styles.strong}>Track usage only</Text>
              <Text style={styles.paragraph}>
                On {computer}, open Settings › Accounts › Track usage only for{' '}
                {offered.map(usageProviderLabel).join(', ')}.
              </Text>
            </View>
          ) : null}
        </>
      ) : (
        <Pressable
          accessibilityRole="button"
          disabled={signingIn}
          onPress={() => setPicking(true)}
          style={({ pressed }) => [styles.addButton, pressed && styles.neutralPressed, signingIn && styles.dim]}
        >
          <Text style={styles.neutralLabel}>{AccountsCopy.addAccountButton}</Text>
        </Pressable>
      )}
      <ActionSheet
        visible={picking}
        title={empty ? AccountsCopy.chooseAgentTitle : AccountsCopy.addAccountTitle}
        subtitle={AccountsCopy.addSheetSubtitle(computer, offered.map(usageProviderLabel))}
        items={managed.map((provider) => ({
          key: provider,
          label: AccountsCopy.provider[provider],
          onPress: () => {
            setPicking(false);
            onAdd(provider);
          },
        }))}
        onClose={() => setPicking(false)}
      />
    </View>
  );
}

function AccountRow({
  onManage,
  onPause,
  account,
  slotIndex,
  computer,
  busy,
  onReconnect,
  answer = null,
}: {
  onManage?: () => void;
  /** Pause beside a missing sign-in, Resume on a paused account. */
  onPause?: () => void;
  account: ManagedAccount;
  slotIndex: number;
  computer: string;
  busy: boolean;
  onReconnect: (() => void) | null;
  /** On the account's own page: its first line, in place of the row's own state, end day and sign-in button. */
  answer?: SignInAnswer | 'checking' | null;
}) {
  useHour24();
  const appearance = useAppearance();
  const broadcastMode = useBroadcastMode();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const meterAppearance = useMemo(
    () => ({
      foreground: appearance.foreground,
      muted: appearance.muted,
      meterTrack: appearance.control,
      meterFill: appearance.accent,
    }),
    [appearance],
  );
  const iconId = usageProviderIconId(account.provider);
  const Icon = AGENT_ICONS[iconId];
  const iconColor = usageProviderIconColor(iconId, appearance.light, appearance.foreground);
  const rawDisplayName = account.name.length > 0 ? account.name : usageProviderLabel(account.provider);
  const displayName = broadcastMode ? maskAccountSlot(slotIndex) : rawDisplayName;
  const subtitle = (
    broadcastMode
      ? [account.email.length > 0 ? maskEmail(account.email) : '', account.stale ? 'Last known usage' : '']
      : [account.email, account.plan, account.stale ? 'Last known usage' : '']
  )
    .filter((part) => part.length > 0)
    .join(' · ');
  const detailLine =
    !broadcastMode && account.details.length > 0
      ? account.details.map((entry) => `${entry.label} ${entry.value}`).join(' · ')
      : '';
  const shownUsageError = useWasmMaskedText(usageReason(account.usageError));
  // The sign-in ended and the token took over: the line says so and Sign in again stays offered.
  const onToken = !account.disabled && !!account.longToken?.coverSince;
  const signInLabel = account.usageOnly
    ? AccountsCopy.signIn
    : account.signInEndsSoon || onToken
      ? AccountsCopy.signInAgain
      : AccountsCopy.reconnect;
  const signInEnds =
    onToken && account.longToken !== null
      ? LongTokenCopy.coverSince(account.longToken.coverSince)
      : AccountsCopy.signInEnds(account.signInEndsAt, account.signInEndsSoon, Date.now());
  const offersSignIn =
    onReconnect !== null &&
    (account.signInEndsSoon || onToken || (account.needsSignIn && (!account.usageOnly || account.signInFromPhone)));
  const signInState =
    account.disabled || !account.needsSignIn
      ? null
      : account.signInIgnored
        ? UsageCopy.notUsedOn(computer)
        : !account.usageOnly
        ? AccountsCopy.needsSignIn
        : account.signInFromPhone
          ? AccountsCopy.signedOutOn(computer)
          : AccountsCopy.reconnectOnComputer(computer);
  const state =
    signInState ??
    (account.disabled
      ? 'Paused'
      : onManage === undefined
        ? null
        : account.usageOnly
          ? 'Usage only'
          : account.automatic
            ? 'Automatic'
            : 'Manual');
  return (
    <View style={[styles.account, styles.accountRow]}>
      {Icon !== undefined ? (
        <View style={styles.icon}>
          <Icon size={16} color={iconColor} />
        </View>
      ) : null}
      <View style={styles.accountFacts}>
        <View>
          <Text style={styles.name}>{nameWithBreaks(displayName)}</Text>
          {subtitle.length > 0 ? <Text style={styles.email}>{nameWithBreaks(subtitle)}</Text> : null}
        </View>
        {answer === null ? null : answer === 'checking' ? (
          <Text style={styles.paragraph}>{SignInAnswerCopy.checking}</Text>
        ) : (
          <View style={styles.answer}>
            <View style={styles.answerIcon}>
              <Glyph
                name={answer.tone === 'fine' ? 'check' : 'alert-triangle'}
                size={16}
                color={answer.tone === 'fine' ? appearance.muted : NEEDS_SIGN_IN_AMBER[appearance.light ? 'light' : 'dark']}
              />
            </View>
            <View style={styles.answerText}>
              <Text style={styles.strong} accessibilityRole="header">
                {answer.title}
              </Text>
              {answer.detail.length > 0 ? <Text style={styles.paragraph}>{answer.detail}</Text> : null}
              {answer.button !== null && onReconnect !== null ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${displayName} ${answer.button}`}
                  disabled={busy}
                  onPress={onReconnect}
                  style={({ pressed }) => [
                    styles.signInButton,
                    styles.answerButton,
                    pressed && styles.primaryPressed,
                    busy && styles.dim,
                  ]}
                >
                  <Text style={styles.primaryLabel}>{answer.button}</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        )}
        {answer === null && (state !== null || offersSignIn || onManage) ? (
          <View style={styles.toolbar}>
            {state !== null ? <Text style={signInState !== null ? styles.body : styles.paragraph}>{state}</Text> : null}
            <View style={styles.toolbarButtons}>
              {offersSignIn && onReconnect !== null ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${displayName} ${signInLabel}`}
                  disabled={busy}
                  onPress={onReconnect}
                  style={({ pressed }) => [styles.signInButton, pressed && styles.primaryPressed, busy && styles.dim]}
                >
                  <Text style={styles.primaryLabel}>{signInLabel}</Text>
                </Pressable>
              ) : null}
              {onPause ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${account.disabled ? AccountsCopy.resume : AccountsCopy.pause} ${displayName}`}
                  disabled={busy}
                  onPress={onPause}
                  style={({ pressed }) => [
                    styles.neutralButton,
                    pressed && styles.neutralPressed,
                    busy && styles.dim,
                  ]}
                >
                  <Text style={styles.neutralLabel}>{account.disabled ? AccountsCopy.resume : AccountsCopy.pause}</Text>
                </Pressable>
              ) : null}
              {onManage ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={'Manage ' + displayName}
                  onPress={onManage}
                  style={({ pressed }) => [styles.neutralButton, pressed && styles.neutralPressed]}
                >
                  <Text style={styles.neutralLabel}>Manage</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}
        {answer === null && signInEnds.length > 0 ? (
          <Text style={account.signInEndsSoon ? [styles.paragraph, styles.endsSoon] : styles.paragraph}>
            {signInEnds}
          </Text>
        ) : null}
        {account.disabled ? (
          <Text style={styles.paragraph}>
            {account.usageOnly
              ? 'Hidden from the sidebar. Usage checks stop and your login stays saved.'
              : 'Hidden from the sidebar. New chats, switches and usage checks skip this account. Open chats keep running.'}
          </Text>
        ) : null}
        {/* A login that ended, or never was on this computer, is said by the line above; any other reason is worth its own words. */}
        {!account.disabled &&
        account.usageError.length > 0 &&
        !(answer != null && account.needsSignIn && account.syncedFrom !== '') &&
        (signInState === null || account.status !== 'loginRequired') ? (
          <Text style={styles.paragraph}>{shownUsageError}</Text>
        ) : null}
        {!account.disabled && broadcastMode ? (
          <Text style={styles.paragraph}>Usage hidden in Broadcast mode.</Text>
        ) : null}
        {!account.disabled && !broadcastMode && account.usageOnly ? (
          <>
            {account.meters.length > 0 ? (
              <UsageRow columns={account.meters} resets fills appearance={meterAppearance} />
            ) : account.status === 'loading' ? (
              <Text style={styles.paragraph}>{UsageCopy.loadingAccount}</Text>
            ) : account.usageError.length === 0 && !account.needsSignIn ? (
              <Text style={styles.paragraph}>{UsageCopy.unavailable}</Text>
            ) : null}
            {detailLine.length > 0 ? <Text style={styles.paragraph}>{detailLine}</Text> : null}
          </>
        ) : null}
        {account.usageOnly && account.provider === 'antigravity' ? (
          <Text style={styles.paragraph}>{AccountsCopy.antigravityOneAccount}</Text>
        ) : null}
        {!account.disabled &&
        !broadcastMode &&
        !account.usageOnly &&
        !account.needsSignIn &&
        account.meters.length > 0 ? (
          <UsageRow columns={account.meters} resets fills appearance={meterAppearance} />
        ) : null}
        {!account.disabled &&
        !broadcastMode &&
        !account.usageOnly &&
        !account.needsSignIn &&
        account.resets !== null ? (
          <Text style={styles.paragraph}>{UsageCopy.resetsLeft(account.resets)}</Text>
        ) : null}
      </View>
    </View>
  );
}

/** Before the page is out: the browser is about to open, and which account to pick in it. */
function OpeningLine({ who }: { who: SignInAccount }) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const pick = accountToPick(who, useBroadcastMode());
  return (
    <>
      {pick.length > 0 ? <Text style={styles.paragraph}>{AccountsCopy.pickAccount(pick)}</Text> : null}
      <View style={styles.codeLine}>
        <ActivityIndicator size="small" color={appearance.muted} />
        <Text style={styles.paragraph}>{AccountsCopy.openingBrowser}</Text>
      </View>
    </>
  );
}

function SignInCard({
  job,
  who,
  computer,
  error,
  onOpenPage,
  onSendCode,
  onSignInAnotherWay,
  onCancel,
  onDone,
}: {
  job: SignInJob;
  who: SignInAccount;
  computer: string;
  error: string | null;
  onOpenPage: (url: string) => void;
  onSendCode: (code: string) => void;
  onSignInAnotherWay: () => void;
  onCancel: () => void;
  onDone: () => void;
}) {
  const appearance = useAppearance();
  const broadcastMode = useBroadcastMode();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const [code, setCode] = useState('');
  const [copied, setCopied] = useState(false);
  const pick = accountToPick(who, broadcastMode);
  const running = signInRunning(job);
  const codex = job.userCode.length > 0;
  const address = running && job.takesAddress;
  const askCode = running && (address || (!codex && asksForCode(job.output)));
  return (
    <View style={styles.card}>
      <Text style={styles.strong}>
        {job.status === 'complete'
          ? job.reconnect
            ? AccountsCopy.signedInAgainOn(computer)
            : job.alreadySaved
              ? AccountsCopy.alreadySavedOn(computer)
              : AccountsCopy.accountAddedOn(computer)
          : job.status === 'failed'
            ? AccountsCopy.signInFailedOn(computer)
            : AccountsCopy.signingInOn(computer)}
      </Text>
      <SignInWho who={who} />
      {job.status === 'signingIn' ? (
        <>
          <Text style={styles.paragraph}>
            {address
              ? pick.length > 0
                ? AccountsCopy.finishCodexAddressAs(pick)
                : AccountsCopy.finishCodexAddress
              : codex
                ? pick.length > 0
                  ? AccountsCopy.finishCodexAs(pick)
                  : AccountsCopy.finishCodex
                : pick.length > 0
                  ? AccountsCopy.finishInBrowserAs(pick)
                  : AccountsCopy.finishInBrowser}
          </Text>
          {job.url.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => onOpenPage(job.url)}
              style={({ pressed }) => [styles.neutralButton, pressed && styles.neutralPressed]}
            >
              <Text style={styles.neutralLabel}>Open browser again</Text>
            </Pressable>
          ) : (
            <Text style={styles.paragraph}>{AccountsCopy.waitingForPage}</Text>
          )}
          {codex ? (
            <View style={styles.codeBlock}>
              <Text style={styles.paragraph}>{AccountsCopy.codeLabel}</Text>
              <View style={styles.codeLine}>
                <Text
                  style={styles.userCode}
                  selectable={!broadcastMode}
                  accessibilityLabel={broadcastMode ? 'Sign-in code hidden' : job.userCode.split('').join(' ')}
                >
                  {broadcastMode ? maskCode(job.userCode) : job.userCode}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={6}
                  onPress={() => {
                    void Clipboard.setStringAsync(job.userCode).then(() => setCopied(true));
                  }}
                  style={({ pressed }) => [styles.neutralButton, pressed && styles.neutralPressed]}
                >
                  <Text style={styles.neutralLabel}>{copied ? AccountsCopy.copied : AccountsCopy.copy}</Text>
                </Pressable>
              </View>
              {job.provider === 'codex' ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={onSignInAnotherWay}
                  style={({ pressed }) => [styles.neutralButton, pressed && styles.neutralPressed]}
                >
                  <Text style={styles.neutralLabel}>{AccountsCopy.signInAnotherWay}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          {askCode ? (
            <View style={styles.codeLine}>
              {broadcastMode ? (
                <>
                  <View style={[styles.input, { justifyContent: 'center' }]}>
                    <Text style={{ color: appearance.muted, fontSize: 14 }}>
                      {code.trim().length > 0 ? MASK_DOTS : 'Hidden in Broadcast mode'}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      void Clipboard.getStringAsync().then((clip) => {
                        if (typeof clip === 'string' && clip.trim().length > 0) setCode(clip);
                      });
                    }}
                    style={({ pressed }) => [styles.neutralButton, pressed && styles.neutralPressed]}
                  >
                    <Text style={styles.neutralLabel}>Paste</Text>
                  </Pressable>
                </>
              ) : (
                <TextInput
                  value={code}
                  onChangeText={setCode}
                  placeholder={address ? AccountsCopy.pasteAddress : AccountsCopy.pasteCode}
                  placeholderTextColor={appearance.muted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  {...(address ? { keyboardType: 'url' as const } : {})}
                  style={styles.input}
                />
              )}
              <Pressable
                accessibilityRole="button"
                disabled={code.trim().length === 0}
                onPress={() => {
                  onSendCode(code.trim());
                  setCode('');
                }}
                style={({ pressed }) => [
                  styles.primaryButton,
                  pressed && styles.primaryPressed,
                  code.trim().length === 0 && styles.dim,
                ]}
              >
                <Text style={styles.primaryLabel}>{AccountsCopy.send}</Text>
              </Pressable>
            </View>
          ) : null}
        </>
      ) : null}
      {job.status === 'saving' ? <Text style={styles.paragraph}>{AccountsCopy.saving}</Text> : null}
      {job.status === 'complete' ? (
        <Text style={styles.body}>
          {job.reconnect
            ? 'Your preferences and history are unchanged.'
            : job.alreadySaved
              ? 'Kept one copy and your existing settings.'
              : 'Available automatically on ' + computer + '. Change this in Manage.'}
        </Text>
      ) : null}
      {job.status === 'failed' ? (
        <Text style={styles.body}>{job.error.length > 0 ? <Masked text={job.error} /> : AccountsCopy.failed}</Text>
      ) : null}
      {error !== null ? (
        <Text style={styles.paragraph}>
          <Masked text={error} />
        </Text>
      ) : null}
      <View style={styles.actions}>
        {running ? (
          <Pressable accessibilityRole="button" hitSlop={6} onPress={onCancel} style={styles.quietButton}>
            <Text style={styles.quietLabel}>{AccountsCopy.cancel}</Text>
          </Pressable>
        ) : (
          <Pressable accessibilityRole="button" hitSlop={6} onPress={onDone} style={styles.quietButton}>
            <Text style={styles.quietLabel}>{job.status === 'complete' ? AccountsCopy.done : AccountsCopy.close}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const createStyles = (appearance: Appearance) =>
  StyleSheet.create({
    hidden: { display: 'none' },
    // The state at the left and the buttons at the right; a long state, or large text, moves the buttons under it.
    toolbar: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      columnGap: 12,
      rowGap: 8,
    },
    toolbarButtons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginLeft: 'auto' },
    choice: { flex: 1 },
    scroll: { flex: 1, backgroundColor: appearance.page },
    content: { padding: 12, gap: 12, paddingBottom: 28 },
    computer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      padding: 12,
      borderRadius: GhostexUiScale.chat,
      backgroundColor: appearance.panel,
    },
    computerText: { flex: 1, gap: 2 },
    computerTitle: { color: appearance.foreground, fontSize: 15, fontWeight: '600' },
    chevron: { color: appearance.muted, fontSize: 18 },
    pressed: { backgroundColor: appearance.cardActive },
    dim: { opacity: 0.45 },
    pending: { alignItems: 'center', gap: 8, paddingVertical: 16 },
    card: { gap: 10, padding: 12, borderRadius: GhostexUiScale.chat, backgroundColor: appearance.panel },
    strong: { color: appearance.foreground, fontSize: 14, fontWeight: '600' },
    body: { color: appearance.foreground, fontSize: 13, lineHeight: 18 },
    paragraph: { color: appearance.muted, fontSize: 13, lineHeight: 18 },
    endsSoon: { color: appearance.foreground },
    account: { gap: 10, padding: 12, borderRadius: GhostexUiScale.chat, backgroundColor: appearance.panel },
    sectionHeading: { color: appearance.muted, fontSize: 12, fontWeight: '600', paddingLeft: 4, marginTop: 4 },
    // Everything about the account stands in one column past its icon.
    accountRow: { flexDirection: 'row', gap: 8, paddingTop: 14 },
    accountFacts: { flex: 1, minWidth: 0, gap: 10 },
    icon: { width: 16, height: 16, marginTop: 2 },
    answer: { flexDirection: 'row', gap: 10 },
    answerIcon: { marginTop: 1 },
    answerText: { flex: 1, minWidth: 0, gap: 2 },
    answerButton: { alignSelf: 'flex-start', marginTop: 8 },
    name: { color: appearance.foreground, fontSize: 14, lineHeight: 19, fontWeight: '600' },
    email: { color: appearance.muted, fontSize: 12, lineHeight: 16 },
    foot: { gap: 8 },
    addButton: {
      alignItems: 'center',
      paddingVertical: 10,
      borderRadius: GhostexRadii.control,
      backgroundColor: appearance.neutralFill,
    },
    neutralButton: {
      alignSelf: 'flex-start',
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: GhostexRadii.control,
      backgroundColor: appearance.neutralFill,
    },
    neutralPressed: { backgroundColor: appearance.neutralFillPressed },
    signInButton: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: GhostexRadii.control,
      backgroundColor: appearance.primaryFill,
    },
    neutralLabel: { color: appearance.foreground, fontSize: 13, fontWeight: '600' },
    primaryButton: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: GhostexRadii.control,
      backgroundColor: appearance.primaryFill,
    },
    primaryPressed: { backgroundColor: appearance.primaryFillPressed },
    primaryLabel: { color: appearance.foreground, fontSize: 13, fontWeight: '600' },
    quietButton: { alignSelf: 'flex-start', paddingVertical: 4 },
    quietLabel: { color: appearance.muted, fontSize: 13, fontWeight: '600' },
    codeBlock: { gap: 6 },
    codeLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    userCode: {
      flex: 1,
      color: appearance.foreground,
      fontSize: 24,
      fontWeight: '700',
      letterSpacing: 2,
      fontVariant: ['tabular-nums'],
    },
    input: {
      flex: 1,
      minHeight: 36,
      paddingHorizontal: 10,
      borderRadius: GhostexRadii.input,
      backgroundColor: appearance.field,
      color: appearance.foreground,
      fontSize: 14,
    },
    actions: { flexDirection: 'row', gap: 12 },
  });
