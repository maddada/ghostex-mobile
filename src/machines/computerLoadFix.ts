/**
 * Fix it, for a computer short of disk or memory: a new chat on that computer in its No project folder, on the
 * computer's default agent, with the computer's fix message typed in and never sent, then opened. The one entry for
 * the Sessions list's notice, the Notifications list's row and the computer's push (`ghostex://computer-load`).
 *
 * CDXC:Resources 2026-12-16 DECISION: see src/machines/computerLoad.ts. The message (`fixDraft`, written by the
 * computer) has the agent do the clearly safe cleanups itself and put what it is unsure about on a Live page; the phone
 * only types it in, as the desktop does.
 * SEE-ALSO: server/src/computer_load.rs (`fixDraft`), apps/desktop/src/app/computer_load_warning.rs.
 */

import { create } from 'zustand';

import { agentDefaultsFor, refreshAgentDefaults } from '../agents/agentDefaults';
import { fallbackAgent } from '../agents/agentFallback';
import { lookupMachineTarget } from '../analytics/recordEvent';
import { logAppEvent } from '../app/appLog';
import type * as DeepLinksModule from '../app/deepLinks';
import { sessionDeepLink } from '../app/deepLinkHandler';
import { createAgentWithFirstInputDraft, machineAgents, openSessionTab } from '../chat/native/sessionShell';
import { showToast } from '../components/common/appToast';
import { machineShortName } from '../components/sessions/machineNotice';
import { noProjectIdIn } from '../contract/chief';
import { ComputerLoadCopy } from '../copy';
import { useInventoryStore } from '../inventory/store';
import { noteNewSessionIn } from '../screens/sessions-screen/new-session-place';
import { machineRecordFor } from '../screens/terminal-screen/session-lookups';
import { computerIsShort, readComputerLoad, useComputerLoadStore } from './computerLoad';

/** The computers whose fix chat is being started now (the notice's button shows a spinner). */
export const useComputerLoadFixStore = create<{ starting: Record<string, true> }>(() => ({ starting: {} }));

function setStarting(machineId: string, on: boolean): void {
  useComputerLoadFixStore.setState((state) => {
    const starting = { ...state.starting };
    if (on) starting[machineId] = true;
    else delete starting[machineId];
    return { starting };
  });
}

/** The fix message: the kept reading's, else one read now (a push or a row can come before any reading). */
async function fixDraftFor(machineId: string): Promise<{ draft: string | null; short: boolean | null }> {
  const kept = useComputerLoadStore.getState().byMachineId[machineId]?.load ?? null;
  if (kept?.fixDraft != null) return { draft: kept.fixDraft, short: true };
  const target = lookupMachineTarget(machineId);
  if (target === null) return { draft: null, short: null };
  const load = await readComputerLoad(target).catch(() => null);
  return { draft: load?.fixDraft ?? null, short: load === null ? null : computerIsShort(load) };
}

/** Starts and opens the fix chat on `machineId`. Says why in a toast when it cannot; never throws. */
export async function startComputerLoadFix(machineId: string): Promise<void> {
  const record = machineRecordFor(machineId);
  const target = lookupMachineTarget(machineId);
  if (record === null || target === null) return;
  if (useComputerLoadFixStore.getState().starting[machineId] === true) return;
  const name = machineShortName(record);
  setStarting(machineId, true);
  try {
    const { draft, short } = await fixDraftFor(machineId);
    if (draft === null) {
      // Room again (the notice and the row go away by themselves), or a computer that sends no fix message.
      if (short === false) showToast(ComputerLoadCopy.roomAgain(name));
      else if (short === true) showToast(ComputerLoadCopy.fixUnavailable(name));
      else showToast(ComputerLoadCopy.fixFailed(name), { error: true });
      return;
    }
    const inventory = useInventoryStore.getState();
    if (inventory.inventoriesByMachineId[machineId]?.summary == null) await inventory.refreshMachine(record);
    const projectId = noProjectIdIn(useInventoryStore.getState().inventoriesByMachineId[machineId]?.summary);
    await refreshAgentDefaults(target);
    const agent = fallbackAgent(machineAgents(machineId), agentDefaultsFor(machineId));
    if (projectId === null || agent === null) {
      showToast(ComputerLoadCopy.fixFailed(name), { error: true });
      return;
    }
    const sessionId = await createAgentWithFirstInputDraft(target, { projectId, agent, draft });
    // As every start notes it (draftProjectChoices.ts), so a Unified filter narrowed by computer or Space shows it.
    noteNewSessionIn(machineId, projectId);
    await openSessionTab(target, sessionId, projectId);
    // On to the session's screen, as a tap on its row goes there. Required here: the link module requires this one.
    const { openDeepLink } = require('../app/deepLinks') as typeof DeepLinksModule;
    openDeepLink(sessionDeepLink({ machineId, sessionId }));
  } catch {
    logAppEvent(`${name}: the low disk or memory fix chat did not start`);
    showToast(ComputerLoadCopy.fixFailed(name), { error: true });
  } finally {
    setStarting(machineId, false);
  }
}
