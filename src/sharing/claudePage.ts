/**
 * claude.ai in the Share sheet: the computer puts the page there with a hidden Claude Code (the main repo's
 * server/src/sharing/claude_page/, with the user's decision), and this asks how far it is until it is done, also after
 * the sheet was closed. A notice then says how it went. The desktop's twin is share_link_popover/claude_page.rs.
 */

import { useCallback, useEffect, useState } from 'react';
import { Linking } from 'react-native';

import { showToast } from '../components/common/appToast';
import { SharePageCopy } from '../copy';
import type { MachineConnectionTarget } from '../machines/credentials';
import { sharingRpc } from './api';

const ASK_AGAIN_MS = 1000;
/** The computer gives up sooner; this only ends the asking when it is gone. */
const ASKED_MOST = 360;

export type ClaudeAccount = { id: string; name: string; plan?: string | null };

/** `claudeRead`: the page's link on claude.ai, what is going on with it, and the accounts it can go to. */
export type ClaudePage = {
  available: boolean;
  reason?: string | null;
  accounts: ClaudeAccount[];
  accountId?: string | null;
  copy?: { url: string; accountId: string; accountName?: string | null; access: string; older?: boolean } | null;
  job?: { state: 'making' } | { state: 'private'; what: string } | { state: 'failed'; reason: string; signIn: boolean } | null;
  looking?: boolean;
};

/** null while asking; `old` on a computer that can't. */
export type ClaudeState = ClaudePage | 'old' | null;

const listeners = new Map<string, Set<(page: ClaudePage) => void>>();
const followed = new Set<string>();

const keyOf = (machineId: string, pageId: string): string => `${machineId} ${pageId}`;
const isMaking = (page: ClaudePage): boolean => page.job?.state === 'making';

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

function sayHowItWent(page: ClaudePage, title: string): void {
  const url = page.copy?.url;
  if (page.job?.state === 'private') showToast(SharePageCopy.privateToast(title), { title: SharePageCopy.privateTitle });
  else if (page.job?.state === 'failed') showToast(page.job.reason, { title: SharePageCopy.failedToast, error: true });
  else if (url !== undefined && page.copy?.access === 'owner') {
    showToast(SharePageCopy.onClaudeWords, {
      title: SharePageCopy.onClaude,
      action: { label: SharePageCopy.openClaude, onPress: () => void Linking.openURL(url) },
    });
  } else if (url !== undefined) showToast(SharePageCopy.updatedWords, { title: SharePageCopy.updated });
}

/** Asks about the page until nothing is going on with it; whoever shows it hears each answer. */
async function follow(machine: MachineConnectionTarget, pageId: string, title: string): Promise<void> {
  const key = keyOf(machine.id, pageId);
  if (followed.has(key)) return;
  followed.add(key);
  let made = false;
  try {
    for (let asked = 0; asked < ASKED_MOST; asked += 1) {
      await pause(ASK_AGAIN_MS);
      const answer = await sharingRpc<ClaudePage>(machine, { op: 'claudeRead', pageId });
      if (answer.error !== null) continue;
      const page = answer.result;
      made ||= isMaking(page);
      const shown = listeners.get(key);
      shown?.forEach((tell) => tell(page));
      if (isMaking(page) || page.looking === true) continue;
      if (made && (shown === undefined || shown.size === 0)) sayHowItWent(page, title);
      return;
    }
  } finally {
    followed.delete(key);
  }
}

export function useClaudePage(
  machine: MachineConnectionTarget | undefined,
  pageId: string | null,
  title: string,
): {
  claude: ClaudeState;
  error: string | null;
  ask: (op: 'claudeCreate' | 'claudeCancel' | 'claudeLook', params?: Record<string, unknown>) => void;
} {
  const [claude, setClaude] = useState<ClaudeState>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (machine === undefined || pageId === null) return undefined;
    const key = keyOf(machine.id, pageId);
    const shown = listeners.get(key) ?? new Set();
    listeners.set(key, shown);
    shown.add(setClaude);
    let current = true;
    const read = async (): Promise<void> => {
      let answer = await sharingRpc<ClaudePage>(machine, { op: 'claudeRead', pageId });
      const copy = answer.error === null ? answer.result.copy : null;
      // Open to everyone already: nothing to ask claude.ai.
      if (copy && copy.access !== 'public' && !answer.result?.job) {
        answer = await sharingRpc<ClaudePage>(machine, { op: 'claudeLook', pageId });
      }
      if (!current) return;
      setClaude(answer.error === null && Array.isArray(answer.result.accounts) ? answer.result : 'old');
      if (answer.error === null && (isMaking(answer.result) || answer.result.looking === true)) {
        void follow(machine, pageId, title);
      }
    };
    void read();
    return () => {
      current = false;
      shown.delete(setClaude);
      setClaude(null);
      setError(null);
    };
    // The title only names the page in a notice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [machine, pageId]);

  const ask = useCallback(
    (op: 'claudeCreate' | 'claudeCancel' | 'claudeLook', params: Record<string, unknown> = {}) => {
      if (machine === undefined || pageId === null) return;
      setError(null);
      void sharingRpc<ClaudePage>(machine, { op, pageId, ...params }).then((answer) => {
        if (answer.error !== null) {
          setError(answer.error);
          return;
        }
        setClaude((shown) => (shown === null ? shown : answer.result));
        if (isMaking(answer.result) || answer.result.looking === true) void follow(machine, pageId, title);
      });
    },
    [machine, pageId, title],
  );
  return { claude, error, ask };
}
