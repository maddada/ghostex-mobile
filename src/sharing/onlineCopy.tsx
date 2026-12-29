/**
 * "Keep a copy online" in the Share link sheet: the switch for a new link, and how the copy of a link is doing. The
 * computer does the work (server/src/sharing/online/mod.rs, with the user's decision); matches the desktop's
 * share_link_popover/online_copy.rs.
 */

import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Switch, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { useWasmMaskedText } from '../broadcast/wasmMask';
import { SwitchRow } from '../components/common/SwitchRow';
import type { MachineConnectionTarget } from '../machines/credentials';
import { useAppearance } from '../theme/useAppearance';
import { sharingRpc, type OnlineAccount, type OnlineCopy, type SharingState } from './api';

const LOOK_AGAIN_MS = 4000;

/** The GitHub account a copy would go to; null while asking, and for good on a computer that knows no copies online. */
export function useOnlineAccount(machine: MachineConnectionTarget | undefined): OnlineAccount | null {
  const [account, setAccount] = useState<OnlineAccount | null>(null);
  useEffect(() => {
    if (machine === undefined) return undefined;
    let current = true;
    void sharingRpc<OnlineAccount>(machine, { op: 'onlineAccount' }).then((answer) => {
      if (current) setAccount(answer.error === null && 'available' in answer.result ? answer.result : null);
    });
    return () => {
      current = false;
      setAccount(null);
    };
  }, [machine]);
  return account;
}

/** Reads the sharing state every few seconds while the copy on screen is still going online. */
export function useCopyGoingOnline(
  machine: MachineConnectionTarget | undefined,
  going: boolean,
  onState: (state: SharingState) => void,
) {
  const told = useRef(onState);
  told.current = onState;
  useEffect(() => {
    if (machine === undefined || !going) return undefined;
    let current = true;
    const timer = setInterval(() => {
      void sharingRpc<SharingState>(machine, { op: 'read' }).then((answer) => {
        if (current && answer.error === null) told.current(answer.result);
      });
    }, LOOK_AGAIN_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [machine, going]);
}

/** What there is to say about a link's copy, and whether something is wrong; null while all is well. */
export function onlineCopyNote(online: OnlineCopy): { text: string; wrong: boolean } | null {
  if (online.problem) return { text: online.problem, wrong: true };
  if (online.state === 'goingOnline') {
    return { text: 'GitHub is putting the page online. That usually takes a minute, at most ten.', wrong: false };
  }
  if (online.answersWait === true) {
    return {
      text: "The page opens, but answers can't reach your computer right now. They wait in the visitor's browser.",
      wrong: true,
    };
  }
  return null;
}

const STOPPING = 'Stopping takes up to ten minutes, and people who had the link may still open the old copy.';

/** Over the link of a page that has a copy online. */
export function onlineNote(online: OnlineCopy): string {
  const answers = online.answersViaRelay
    ? 'Answers arrive in this chat, through our relay in case it is offline.'
    : 'Answers arrive in this chat when your computer is on and their page is open.';
  return `Anyone with the link can view this Live page, also while your computer is off. ${answers}\n\n${STOPPING}`;
}

function accountText(account: OnlineAccount): string {
  if (!account.available) return account.reason ?? 'Needs GitHub on your computer.';
  const page = account.first
    ? "Opens while your computer is off. We'll create a public GitHub repository for your Live pages and serve them from there, so don't use this for private content."
    : "Opens while your computer is off. It is served from the public GitHub repository for your Live pages, so don't use this for private content.";
  return account.answersViaRelay
    ? `${page}\n\nAnswers come back through our relay in case your computer is offline.`
    : page;
}

export function KeepOnlineRow({
  account,
  value,
  onValueChange,
  disabled,
  style,
}: {
  account: OnlineAccount;
  value: boolean;
  onValueChange: (on: boolean) => void;
  disabled: boolean;
  style: StyleProp<ViewStyle>;
}) {
  const appearance = useAppearance();
  const detail = useWasmMaskedText(accountText(account));
  const off = disabled || !account.available;
  return (
    <SwitchRow label="Keep a copy online" value={value} onValueChange={onValueChange} disabled={off} style={style}>
      <View style={styles.copy}>
        <Text style={[styles.title, { color: appearance.foreground }]}>Keep a copy online</Text>
        <Text style={[styles.detail, { color: appearance.muted }]}>{detail}</Text>
      </View>
      <Switch value={value} onValueChange={onValueChange} disabled={off} />
    </SwitchRow>
  );
}

const styles = StyleSheet.create({
  copy: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 14, fontWeight: '500' },
  detail: { fontSize: 12, lineHeight: 16 },
});
