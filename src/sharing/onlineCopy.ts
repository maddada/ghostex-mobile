/**
 * GitHub in the Share sheet: the account a page would go to, and how the copy of a link is doing. The computer does the
 * work (server/src/sharing/online/mod.rs, with the user's decision); matches the desktop's
 * share_link_popover/online_copy.rs.
 */

import { useEffect, useRef, useState } from 'react';

import type { MachineConnectionTarget } from '../machines/credentials';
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
