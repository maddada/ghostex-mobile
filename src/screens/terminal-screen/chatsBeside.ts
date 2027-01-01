/**
 * The tabs right beside the selected one, for the swipe between chats (`chat/native/chatPager.tsx`): which chat each of
 * them shows, and whether it may be mounted before anybody goes there (`chat/native/WarmChats.tsx`).
 */

import { useMemo } from 'react';

import { chatMachineLink } from '../../chat/rust/machine-link';
import type { TabBeside } from '../../chat/native/WarmChats';
import { isCloudBoxMachineId } from '../../cloudBoxes/types';
import type { GhostexMobileSummary } from '../../contract/mobileSummary';
import { isDemoMachineId } from '../../demo/identity';
import { useInventoryStore } from '../../inventory/store';
import type { TerminalTab } from '../../terminal/sessions';
import { savedChatViewShown } from '../../terminal/terminalHold';
import { machineTargetFor, sessionProjectIdFor, sessionRecordFor, tabChatCapable } from './session-lookups';

type Beside = { sessionKey: string; machineId: string; projectId: string; sessionId: string; ahead: boolean } | string;

/**
 * Whether mounting the chat does nothing but read it: not one whose session sleeps, runs in a Cloud Box (a running chat
 * would keep it awake) or is a draft (its computer notes who reads it), and only where the computer answers.
 */
function runsAhead(tab: TerminalTab, summary: GhostexMobileSummary | null | undefined, fromCache: boolean): boolean {
  if (isDemoMachineId(tab.machineId)) return true;
  const session = sessionRecordFor(tab, summary);
  const machine = machineTargetFor(tab.machineId);
  if (session === null || machine === null || fromCache || isCloudBoxMachineId(tab.machineId)) return false;
  if (session.isSleeping || session.isDraft === true || session.agentbox !== undefined) return false;
  return chatMachineLink(machine).current() === 'socket';
}

/** The next tab first, then the one before. Empty while `on` is false. */
export function useTabsBeside(
  tabs: readonly TerminalTab[],
  selectedKey: string | null,
  on: boolean,
): readonly TabBeside[] {
  const at = on ? tabs.findIndex((tab) => tab.sessionKey === selectedKey) : -1;
  const next = at < 0 ? undefined : tabs[at + 1];
  const before = at < 0 ? undefined : tabs[at - 1];
  // As one string, so that the many changes of a computer's list that don't concern these two draw nothing.
  const found = useInventoryStore((state) =>
    JSON.stringify(
      [next, before].flatMap((tab): Beside[] => {
        if (tab === undefined) return [];
        const inventory = state.inventoriesByMachineId[tab.machineId];
        const summary = inventory?.summary;
        if (!tabChatCapable(tab, summary) || !savedChatViewShown(tab.sessionKey)) return [tab.sessionKey];
        const { sessionKey, machineId } = tab;
        return [
          {
            sessionKey,
            machineId,
            projectId: sessionProjectIdFor(tab, summary),
            sessionId: tab.ghostexSessionId ?? '',
            ahead: runsAhead(tab, summary, inventory?.fromCache === true),
          },
        ];
      }),
    ),
  );
  return useMemo(
    () =>
      (JSON.parse(found) as Beside[]).map((tab): TabBeside => {
        if (typeof tab === 'string') return { sessionKey: tab, chat: null, ahead: false };
        const { sessionKey, machineId, projectId, sessionId, ahead } = tab;
        const machine = machineTargetFor(machineId);
        return { sessionKey, chat: machine === null ? null : { sessionKey, machine, projectId, sessionId }, ahead };
      }),
    [found],
  );
}
