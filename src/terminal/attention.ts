/**
 * Session-attention acknowledgement (desktop parity): opening a session clears its attention status, exactly like
 * clicking a session in the desktop gpui sidebar, and so does a turn that finishes in the chat on screen
 * (`setSessionOnScreen`). The dot goes at once (inventory/readMarks.ts) and `ghostex acknowledge-session-attention` tells
 * the computer, again later if it can't be reached now.
 */

import { AppState } from 'react-native';

import { isInFront } from '../app/foregroundClock';
import { chatMachineLink } from '../chat/rust/machine-link';
import { acknowledgeAttentionCommand, acknowledgeCoordinatorThreadsCommand } from '../commands/ghostexCli';
import { runGhostexCli } from '../components/sessions/cli';
import {
  displayStatus,
  hasQuestion,
  NO_SUMMARY_CAPABILITIES,
  type GhostexSession,
  type GhostexSummaryCapabilities,
} from '../contract/mobileSummary';
import { isDemoMachine } from '../demo/identity';
import {
  addReadMark,
  attentionEvent,
  dropReadMarks,
  inAttention,
  loadReadMarks,
  readMarks,
  type ReadMark,
} from '../inventory/readMarks';
import { useInventoryStore } from '../inventory/store';
import { useMachinesStore } from '../machines/store';
import { useTerminalStore } from './sessions';

const TERMINAL_ESCAPE_RPC_TIMEOUT_MS = 5_000;

/**
 * Fire-and-forget: no-op unless the session is in attention, which a sleeping one can be too: its row keeps the dot of
 * the turn it finished before it fell asleep (like the desktop's `attention::acknowledge`, which never clears
 * working/done/error states on click).
 *
 * CDXC:Notifications 2027-01-02 WHY: this asked `displayStatus`, which names a sleeping chat "idle" or "sleep". The dot of
 * a chat that had finished and then fallen asleep was drawn but never cleared by opening it.
 */
export function acknowledgeSessionAttention(machineId: string, sessionId: string): void {
  // The computer's own list: the drawn one holds a coordinator's finished turn back (`holdFinishedTurns`).
  const inventory = useInventoryStore.getState().inventoriesByMachineId[machineId];
  const summary = inventory?.serverSummary ?? inventory?.summary;
  const sessions = summary?.sessions ?? [];
  const session = sessions.find((entry) => entry.sessionId === sessionId);
  if (session === undefined) return;
  const machine = useMachinesStore.getState().machines.find((entry) => entry.id === machineId);
  if (machine === undefined) return;
  acknowledgeRemoteSubworkers(machineId, session);
  if (hasFinishedThread(sessions, session, summary?.capabilities ?? NO_SUMMARY_CAPABILITIES)) {
    void runGhostexCli(machine, acknowledgeCoordinatorThreadsCommand(session.globalRef))
      .then(() => useInventoryStore.getState().refreshMachine(machine))
      .catch(() => {
        // Best effort, like the desktop's: the threads keep their dot until the next view.
      });
  }
  if (inAttention(session)) markRead(machineId, session);
}

function markRead(machineId: string, session: GhostexSession): void {
  const mark = { machineId, sessionId: session.sessionId, event: attentionEvent(session) };
  // Adding it draws the lists again, which goes through the marks (`settleReadMarks`): this one is being sent already.
  sent.set(mark, { at: Date.now(), times: 0 });
  if (addReadMark(mark)) sendReadMark(mark);
}

/** When each mark was last sent and how often, so a computer that refuses it is not asked on every list. */
const sent = new WeakMap<ReadMark, { at: number; times: number }>();
const SEND_AGAIN_MS = 15_000;
const SEND_AGAIN_MAX_MS = 60 * 60_000;

function sendReadMark(mark: ReadMark): void {
  const machine = useMachinesStore.getState().machines.find((entry) => entry.id === mark.machineId);
  if (machine === undefined) return;
  sent.set(mark, { at: Date.now(), times: (sent.get(mark)?.times ?? 0) + 1 });
  void runGhostexCli(machine, acknowledgeAttentionCommand(mark.sessionId))
    .then(() => useInventoryStore.getState().refreshMachine(machine))
    .catch(() => {
      // The mark stays, and goes again with a later list of that computer (`settleReadMarks`).
    });
}

/**
 * Goes through the marks with the lists the computers sent: one whose event the computer no longer shows is done, one it
 * still shows is sent again. Only a list read after the last sending counts.
 */
function settleReadMarks(): void {
  if (readMarks().length === 0) return;
  const { inventoriesByMachineId } = useInventoryStore.getState();
  const { hydrated, machines } = useMachinesStore.getState();
  const now = Date.now();
  const done: ReadMark[] = [];
  const again: ReadMark[] = [];
  for (const mark of readMarks()) {
    if (hydrated && !machines.some((entry) => entry.id === mark.machineId)) {
      done.push(mark);
      continue;
    }
    const inventory = inventoriesByMachineId[mark.machineId];
    if (inventory === undefined || inventory.fromCache || inventory.lastError !== null) continue;
    if (inventory.serverSummary === null || inventory.loadedAt === null) continue;
    const session = inventory.serverSummary.sessions.find((entry) => entry.sessionId === mark.sessionId);
    if (session === undefined || !inAttention(session) || attentionEvent(session) !== mark.event) {
      done.push(mark);
      continue;
    }
    const last = sent.get(mark);
    const wait = last === undefined ? 0 : Math.min(SEND_AGAIN_MS * 2 ** (last.times - 1), SEND_AGAIN_MAX_MS);
    if (last === undefined || (inventory.loadedAt > last.at && now - last.at >= wait)) again.push(mark);
  }
  dropReadMarks(done);
  again.forEach(sendReadMark);
}

/** The session whose chat or terminal the user looks at, never one that is only loaded beside it. */
let onScreen: { machineId: string; sessionId: string } | null = null;

/**
 * The terminal screen names the session it shows, or null while another screen covers it. Opening one, however it was
 * opened (the list, a swipe, a notification, a link, after a restart), reads it.
 */
export function setSessionOnScreen(next: { machineId: string; sessionId: string } | null): void {
  onScreen = next;
  if (next !== null && isInFront()) acknowledgeSessionAttention(next.machineId, next.sessionId);
}

/**
 * A turn that finished in front of the user is read, and so is one the list only now tells of (the chat was opened
 * before its computer answered). What waits for an answer keeps its mark: it is not done by being on screen.
 */
function readOnScreen(): void {
  if (onScreen === null || !isInFront()) return;
  const { machineId, sessionId } = onScreen;
  const inventory = useInventoryStore.getState().inventoriesByMachineId[machineId];
  const summary = inventory?.serverSummary;
  const session = summary?.sessions.find((entry) => entry.sessionId === sessionId);
  if (session !== undefined && isFinishedUnseen(session, summary?.capabilities ?? NO_SUMMARY_CAPABILITIES)) {
    markRead(machineId, session);
  }
}

let installed = false;

/** Keeps what was read until each computer knows it. */
export function initReadMarks(): void {
  if (installed) return;
  installed = true;
  void loadReadMarks().then(settleReadMarks);
  useInventoryStore.subscribe((state, previous) => {
    if (state.inventoriesByMachineId === previous.inventoriesByMachineId) return;
    readOnScreen();
    settleReadMarks();
  });
  AppState.addEventListener('change', (next) => {
    if (next === 'active' && onScreen !== null) acknowledgeSessionAttention(onScreen.machineId, onScreen.sessionId);
  });
}

/**
 * Bare Escape pressed in the phone's SSH terminal (key bar or command pad): clears any local
 * attention dot immediately and reports `event: "escape"` to gxserver over the computer's HTTP
 * forward so an interrupted turn settles to idle without raising a blue finished dot or
 * notification, matching desktop (`gx_store_terminal_escape`) and web (`terminal_ws.rs`).
 */
export function reportTerminalEscape(sessionKey: string): void {
  const tab = useTerminalStore.getState().tabs.find((entry) => entry.sessionKey === sessionKey);
  if (tab === undefined || tab.kind !== 'attach' || tab.ghostexSessionId === undefined) return;
  const sessionId = tab.ghostexSessionId;
  const machine = useMachinesStore.getState().machines.find((entry) => entry.id === tab.machineId);
  if (machine === undefined || isDemoMachine(machine)) return;
  const inventory = useInventoryStore.getState().inventoriesByMachineId[machine.id];
  const session = (inventory?.serverSummary ?? inventory?.summary)?.sessions.find(
    (entry) => entry.sessionId === sessionId,
  );
  const projectId = tab.ghostexProjectId?.trim() || session?.projectId.trim() || '';
  if (projectId.length === 0) return;
  if (session !== undefined && displayStatus(session) === 'attention') {
    useInventoryStore.getState().acknowledgeAttentionLocally(machine.id, sessionId);
  }
  void (async () => {
    const link = chatMachineLink(machine);
    const route = await link.routeOrRepair();
    if (route !== 'socket') return;
    await link.rpc(
      'updateAgentActivity',
      {
        projectId,
        sessionId,
        event: 'escape',
      },
      TERMINAL_ESCAPE_RPC_TIMEOUT_MS,
    );
  })().catch(() => {
    // Best effort: the Escape keystroke already went straight to the SSH terminal.
  });
}

/**
 * Viewing a session marks the finished turns of its subworkers on other computers seen, each on its own computer
 * (gx-core `attention::acknowledge_remote_subworkers`).
 */
function acknowledgeRemoteSubworkers(machineId: string, session: GhostexSession): void {
  const refs = new Set(
    session.coordinatorRemoteThreads.filter((thread) => thread.isSubworker).map((thread) => thread.globalRef),
  );
  if (refs.size === 0) return;
  const { inventoriesByMachineId } = useInventoryStore.getState();
  for (const machine of useMachinesStore.getState().machines) {
    if (machine.id === machineId) continue;
    const { sessions = [], capabilities = NO_SUMMARY_CAPABILITIES } = inventoriesByMachineId[machine.id]?.summary ?? {};
    for (const subworker of sessions) {
      // Not `acknowledgeSessionAttention`: a helper asleep after its turn shows as asleep there, dot or not.
      if (refs.has(subworker.globalRef) && isFinishedUnseen(subworker, capabilities))
        markRead(machine.id, subworker);
    }
  }
}

/** A finished turn the user may not have seen: no question card, and not gxserver's `waiting`. */
function isFinishedUnseen(session: GhostexSession, capabilities: GhostexSummaryCapabilities): boolean {
  return (
    session.activity === 'attention' &&
    !session.awaitingApproval &&
    !hasQuestion(session.pendingQuestionCount, capabilities.awaitingAnswer && session.awaitingAnswer) &&
    session.coordinatorThreadState !== 'waiting'
  );
}

/**
 * Whether the session is an orchestrator, or a chat that opened subworkers, with one under it (at any depth) that may hold a
 * finished turn the user has not seen: in attention, no question card, and not gxserver's `waiting` (a permission
 * prompt or a bell). gxserver decides
 * which really finished, since only it knows why a session is in attention.
 * CDXC:Coordinators 2026-10-24 SEE-ALSO: the user's decision on `acknowledge_coordinator_threads` in server/src/coordinators/seen_threads.rs ("when i see the main thread itself then that should clear the blue dot on all the sub threads below it"); the desktop's twin is gx-core `attention::has_finished_thread`.
 */
function hasFinishedThread(
  sessions: readonly GhostexSession[],
  coordinator: GhostexSession,
  capabilities: GhostexSummaryCapabilities,
): boolean {
  if ((!coordinator.isCoordinator && !coordinator.isLead) || coordinator.globalRef.length === 0) return false;
  const key = (projectId: string, sessionId: string) => JSON.stringify([projectId, sessionId]);
  // A subworker nests by the lead fields; a session merely linked to a lead keeps its own row and dot.
  // A coordinator that only stands in does not answer for the worker's finished turn.
  const isUnder = (thread: GhostexSession, parent: GhostexSession) =>
    (thread.coordinatorSessionId !== '' && thread.coordinatorStandsIn !== true) || !thread.isSubworker
      ? thread.coordinatorStandsIn !== true &&
        thread.coordinatorProjectId === parent.projectId &&
        thread.coordinatorSessionId === parent.sessionId
      : thread.leadProjectId === parent.projectId && thread.leadSessionId === parent.sessionId;
  const visited = new Set([key(coordinator.projectId, coordinator.sessionId)]);
  const pending = [coordinator];
  for (let parent = pending.pop(); parent !== undefined; parent = pending.pop()) {
    for (const thread of sessions) {
      if (!isUnder(thread, parent)) continue;
      const threadKey = key(thread.projectId, thread.sessionId);
      if (visited.has(threadKey)) continue;
      visited.add(threadKey);
      if (isFinishedUnseen(thread, capabilities)) return true;
      pending.push(thread);
    }
  }
  return false;
}
