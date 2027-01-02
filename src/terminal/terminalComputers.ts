/**
 * The computer a terminal's tab runs on, and a terminal like it on another one.
 *
 * CDXC:Terminal 2027-01-01 DECISION:
 * User: "i wanna be able to pick in the tab which machine i use (dropdwn and we show icon of which machine in the tab
 * please)", on the phone with "the same icon, list and starting computer". A terminal that only waits for a command gives
 * its tab to the new one and ends; one with a program running stays, and the other computer opens in the tab after it.
 * A computer without the project opens the terminal in its home folder, which the list says first.
 * SEE-ALSO: apps/desktop/src/app/islands/terminal_computer.rs (the desktop's).
 */

import { isPlainTerminal } from '../contract/grouping';
import { homeProjectIdIn } from '../contract/chief';
import type { UnifiedChoiceMachine } from '../contract/unified/choices';
import { chatMoveComputers } from '../chat/native/chatMove';
import { openSessionTab, sessionRecord } from '../chat/native/sessionShell';
import { sessionChatRpc } from '../chat/rust/transport';
import { createSessionCommand, killSessionCommand } from '../commands/ghostexCli';
import { createdSessionId, runGhostexCli } from '../components/sessions/cli';
import { useInventoryStore } from '../inventory/store';
import type { MachineConnectionTarget } from '../machines/credentials';
import { projectChoiceInputsNow } from '../screens/sessions-screen/new-session-place';
import { machineRecordFor, machineTargetFor } from '../screens/terminal-screen/session-lookups';
import { runSessionCommand } from '../sessions/sessionCommands';
import { attachSessionKey, useTerminalStore, type TerminalTab } from './sessions';

/** A computer that takes longer to say whether the terminal is free is not waited for. */
const ANSWERS_WITHIN_MS = 3000;

/** A computer of the list; `home` when a terminal starts in its home folder, for want of the project. */
export type TerminalComputer = UnifiedChoiceMachine & { home: boolean };

type Place = { machineId: string; projectId: string };

/**
 * Where the first terminal of a pick was, by the tab of the picked one: the project to look for on the next computer,
 * and the computer a new terminal starts on, which a pick does not change.
 */
const cameFrom = new Map<string, Place>();

/** The project a plain shell was opened in, by its folder; the home project for any other folder. */
function projectOfFolder(machineId: string, folder: string): string {
  const summary = useInventoryStore.getState().inventoriesByMachineId[machineId]?.summary;
  const project = folder.length === 0 ? undefined : summary?.projects.find((entry) => entry.path === folder);
  return project?.projectId ?? homeProjectIdIn(summary) ?? '';
}

function placeOf(tab: TerminalTab): Place | null {
  const known = cameFrom.get(tab.sessionKey);
  if (known !== undefined) return known;
  const session = tab.ghostexSessionId === undefined ? null : sessionRecord(tab.machineId, tab.ghostexSessionId);
  const projectId =
    tab.kind === 'shell'
      ? projectOfFolder(tab.machineId, tab.cwd ?? '')
      : (session?.projectId ?? tab.ghostexProjectId ?? '');
  return projectId.length > 0 ? { machineId: tab.machineId, projectId } : null;
}

/** Where a new terminal beside `tab` starts when `tab` is one that was picked onto another computer, else null. */
export function newTerminalPlace(tab: TerminalTab | null): { machineId: string; cwd: string } | null {
  const place = tab === null ? undefined : cameFrom.get(tab.sessionKey);
  if (place === undefined) return null;
  const summary = useInventoryStore.getState().inventoriesByMachineId[place.machineId]?.summary;
  const project = summary?.projects.find((entry) => entry.projectId === place.projectId);
  return { machineId: place.machineId, cwd: project?.path ?? '' };
}

/** Whether the tab is a terminal of the user's own, not an agent's. */
export function isTerminalTab(tab: TerminalTab): boolean {
  if (tab.kind === 'shell') return true;
  if (tab.ghostexSessionId === undefined) return false;
  const session = sessionRecord(tab.machineId, tab.ghostexSessionId);
  return session !== null && isPlainTerminal(session);
}

/** The computers a terminal like the one of `tab` can run on. */
export function terminalComputers(tab: TerminalTab): TerminalComputer[] {
  const place = placeOf(tab);
  if (place === null) return [];
  const withProject = chatMoveComputers(place.machineId, place.projectId)?.machines ?? [];
  const inventories = useInventoryStore.getState().inventoriesByMachineId;
  return projectChoiceInputsNow().map(({ machine, label, connected }) => {
    const there = withProject.find((entry) => entry.machineId === machine && entry.projectId.length > 0);
    const projectId = there?.projectId ?? homeProjectIdIn(inventories[machine]?.summary) ?? '';
    return { machineId: machine, label, connected, projectId, home: there === undefined };
  });
}

/** Whether it waits for a command with nothing else running in it; no when its computer can't say so. */
async function isIdle(machine: MachineConnectionTarget, place: Place, sessionId: string): Promise<boolean> {
  const params = { projectId: place.projectId, sessionId, withPrompt: true };
  const answer = await sessionChatRpc(machine, 'readSessionText', params, ANSWERS_WITHIN_MS).catch(() => null);
  const result = answer === null || answer.error !== null ? null : answer.result;
  return typeof result === 'object' && result !== null && (result as Record<string, unknown>).idle === true;
}

/** Puts the tab `key` where `by` is, or right behind it. */
function placeTabBy(key: string, by: string): void {
  useTerminalStore.setState((state) => {
    const moved = state.tabs.find((tab) => tab.sessionKey === key);
    const rest = state.tabs.filter((tab) => tab.sessionKey !== key);
    const at = rest.findIndex((tab) => tab.sessionKey === by);
    if (moved === undefined || at < 0) return {};
    return { tabs: [...rest.slice(0, at + 1), moved, ...rest.slice(at + 1)] };
  });
}

/** Starts a terminal like the one of `tab` on `computer` and shows it. Throws when it can't be made. */
export async function openTerminalOn(tab: TerminalTab, computer: TerminalComputer): Promise<void> {
  const target = machineTargetFor(computer.machineId);
  const record = machineRecordFor(computer.machineId);
  const before = placeOf(tab);
  if (target === null || record === null || before === null) return;
  // A plain shell is no session of its computer, which so can't say whether something runs in it: it stays.
  const sessionId = tab.ghostexSessionId ?? null;
  const from = sessionId === null ? null : machineTargetFor(tab.machineId);
  const fromRecord = machineRecordFor(tab.machineId);
  const projectId = (sessionId === null ? null : sessionRecord(tab.machineId, sessionId)?.projectId) ?? tab.ghostexProjectId ?? '';
  const own = { machineId: tab.machineId, projectId };
  const wasIdle = sessionId !== null && from !== null && (await isIdle(from, own, sessionId));

  const made = createdSessionId(await runGhostexCli(record, createSessionCommand({ projectId: computer.projectId })));
  if (made === null) throw new Error('Ghostex returned no terminal.');
  const key = attachSessionKey(computer.machineId, made);
  cameFrom.set(key, before);
  await openSessionTab(target, made, computer.projectId, true);
  placeTabBy(key, tab.sessionKey);

  // Asked again: something may have been started in it since.
  if (!wasIdle || sessionId === null || from === null || fromRecord === null) return;
  if (!(await isIdle(from, own, sessionId))) return;
  cameFrom.delete(tab.sessionKey);
  await runSessionCommand(fromRecord, killSessionCommand(sessionId, projectId, 'phone.terminalComputer'), {
    closeWarmSessionId: sessionId,
    optimisticChange: { kind: 'sessionClose', sessionId, projectId },
  });
}
