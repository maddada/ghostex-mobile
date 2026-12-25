/**
 * Runs the app's approval source (`approvalSource.ts`) for the app's lifetime, for the widgets and the Live Activity:
 * every change of the inventory (each summary refresh) or of the machines holds the chats of the sessions waiting for
 * an approval and lets the others go; a change of the requests tells the widgets and the Live Activity to write again.
 * Installed by `initWidgets` and `initLiveActivity` (iOS only), once. An answer from a widget or the Live Activity finds
 * here what the app knows of its session (`approvalWaitFor`); the approval itself it reads from the computer
 * (`answerDirect.ts`), so one whose command must not be drawn yet (Broadcast mode, `MaskState`) can still be answered.
 */

import { logAppEvent } from '../app/appLog';
import { isWasmScreenMaskUnsupported, wasmMaskGeneration } from '../broadcast/wasmMask';
import { acquireRustChatHost, holdAnsweredApproval, openRustChatHost, type AnsweredApproval } from '../chat/rust/host';
import { chatMachineLink } from '../chat/rust/machine-link';
import { isCloudBoxMachineId } from '../cloudBoxes/types';
import { useInventoryStore } from '../inventory/store';
import { enabledMachines, useMachinesStore } from '../machines/store';
import { connectionTrace, readGxserverVersion } from '../remote/connectionTrace';
import { machineTargetFor } from '../screens/terminal-screen/session-lookups';
import { broadcastModeForOutsideText, isBroadcastModeOn } from '../settingsSync/broadcastMode';
import { useSyncedEntriesStore } from '../settingsSync/syncedEntries';
import {
  ANSWER_LIMIT_MS,
  approvalWaits,
  createApprovalHolder,
  gxserverBindsNamedAnswers,
  type ApprovalHolder,
  type ApprovalWait,
  type TappedApproval,
} from './approvalSource';
import { approvalKey, type ActivitySource, type ApprovalSource } from './contentState';

let holder: ApprovalHolder | null = null;
let shownSources: () => readonly ActivitySource[] = () => [];
const listeners = new Set<() => void>();
const NO_APPROVALS: ApprovalSource = new Map();

/**
 * Whether the computer's gxserver, by the version it last answered with, refuses an answer meant for another card; null
 * while it has not told its version since the app started.
 */
export function computerBindsNamedAnswers(machineId: string): boolean | null {
  const version = connectionTrace(machineId)?.gxserverVersion ?? null;
  return version === null ? null : gxserverBindsNamedAnswers(version);
}

/** The widgets and the Live Activity got a first content since the app started. */
let contentBegun = false;
/** The taps the app got before that first content, each until the time an answer may take is up. */
const tapsAtStart = new Set<TappedApproval>();

/**
 * Whether the widgets and the Live Activity may be written from `sources`. What they show from before the app started
 * stays until a session list was read and, for every tap in `tapsAtStart`, the app can draw its session: written
 * earlier, the tapped approval would stand there without its command, its buttons and what became of the answer.
 */
export function mayWriteContent(sources: readonly ActivitySource[]): boolean {
  if (!contentBegun) contentBegun = sources.length > 0 && ![...tapsAtStart].some(lacksCard);
  return contentBegun;
}

/** Whether the tapped approval may still wait while the app does not know its card. */
function lacksCard({ machineId, sessionId, requestId }: TappedApproval): boolean {
  const wait = approvalWaitFor(machineId, sessionId);
  if (wait === null || wait === 'unread') return wait === 'unread';
  const shown = currentApprovals().get(approvalKey(machineId, sessionId));
  return shown === undefined || ('requestId' in shown && shown.requestId === requestId && shown.command === undefined);
}

/** Keeps what the widgets and the Live Activity show for a tap that came before their first content. */
export function keepShownFor(tap: TappedApproval & { handedOverAt: number }): void {
  if (contentBegun) return;
  tapsAtStart.add(tap);
  setTimeout(
    () => {
      tapsAtStart.delete(tap);
      for (const listener of [...listeners]) listener();
    },
    Math.max(0, tap.handedOverAt + ANSWER_LIMIT_MS - Date.now()),
  );
}

/** How often a computer with a waiting approval is asked for its gxserver's version until it has told it. */
const VERSION_ASK_EVERY_MS = 5_000;
/** The connected computers that gave no answer, each logged once until its connection ends. */
const withoutVersion = new Set<string>();
let nextVersionAsk: ReturnType<typeof setTimeout> | null = null;

/**
 * Asks the computers of `waits` that have not told their gxserver's version for it, and runs `sync` after each answer
 * and before each repeat. The chat link's handshake asks only once: without a repeat, one lost answer would leave
 * every approval of that computer without Approve and Deny until the next handshake. Only over a connection that is
 * up, so a computer that is off is not dialled for it, and never a Cloud Box.
 */
function askForVersions(waits: readonly ApprovalWait[], sync: () => void): void {
  if (nextVersionAsk !== null) return;
  const unknown = (machineId: string): boolean => computerBindsNamedAnswers(machineId) === null;
  const ask = async (machine: ApprovalWait['machine']): Promise<void> => {
    const localPort = await chatMachineLink(machine).healthLocalPort(VERSION_ASK_EVERY_MS);
    if (localPort !== null && unknown(machine.id)) await readGxserverVersion(machine.id, localPort);
    if (localPort === null || !unknown(machine.id)) withoutVersion.delete(machine.id);
    else if (!withoutVersion.has(machine.id)) {
      withoutVersion.add(machine.id);
      logAppEvent(`Approvals: ${machine.id} did not tell its gxserver version, no Approve and Deny until it does`);
    }
    sync();
  };
  const machines = new Map(waits.map(({ machine }) => [machine.id, machine]));
  for (const machine of machines.values()) {
    if (isCloudBoxMachineId(machine.id) || !unknown(machine.id)) continue;
    nextVersionAsk ??= setTimeout(() => {
      nextVersionAsk = null;
      sync();
    }, VERSION_ASK_EVERY_MS);
    void ask(machine);
  }
}

/** Install once; `sources` are the enabled computers' summaries the widgets and the Live Activity show. */
export function initApprovals(sources: () => readonly ActivitySource[]): void {
  if (holder !== null) return;
  shownSources = sources;
  const installed = createApprovalHolder({
    acquire: (wait) =>
      acquireRustChatHost({ machine: wait.machine, projectId: wait.projectId, sessionId: wait.sessionId }),
    bindsNamedAnswers: (machineId) => computerBindsNamedAnswers(machineId) === true,
    maskState: () => ({
      outsideText: broadcastModeForOutsideText(),
      inChat: isBroadcastModeOn() && !isWasmScreenMaskUnsupported(),
      generation: wasmMaskGeneration(),
    }),
    after: (ms, run) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    onChange: () => {
      for (const listener of [...listeners]) listener();
    },
  });
  holder = installed;
  const sync = (): void => {
    const waits = approvalWaits(sources(), machineTargetFor);
    installed.sync(waits);
    askForVersions(waits, sync);
  };
  useInventoryStore.subscribe(sync);
  useMachinesStore.subscribe(sync);
  // The setting becoming known to be off changes no chat, but a request kept without its command gets it back.
  useSyncedEntriesStore.subscribe(sync);
  sync();
}

/**
 * A session's wait for an approval; null when it waits for none or its computer is not one the app shows, `unread`
 * while that computer's session list was not read since the app started. A read that failed leaves it `unread`.
 */
export function approvalWaitFor(machineId: string, sessionId: string): ApprovalWait | null | 'unread' {
  const machines = useMachinesStore.getState();
  if (!machines.hydrated) return 'unread';
  if (!enabledMachines(machines).some((machine) => machine.id === machineId)) return null;
  if (!shownSources().some((source) => source.machineId === machineId)) return 'unread';
  const waits = approvalWaits(shownSources(), machineTargetFor);
  return waits.find((entry) => entry.machine.id === machineId && entry.sessionId === sessionId) ?? null;
}

/** Reads the computer's session list, together with a read under way; false when the app does not know it (yet). */
export function readSessionList(machineId: string): boolean {
  const machine = enabledMachines(useMachinesStore.getState()).find((entry) => entry.id === machineId);
  if (machine === undefined) return false;
  void useInventoryStore.getState().refreshMachine(machine);
  return true;
}

/** Whether the app's own chat of the session has an answer to its approval on the way. */
export function answeredInChat({ machine, projectId, sessionId }: ApprovalWait): boolean {
  const document = openRustChatHost(machine.id, projectId, sessionId)?.getState().document;
  return document?.questionCard?.busy === true || (document?.approvalPending ?? null) !== null;
}

/**
 * The computer took an answer to this approval: the app's chat of the session holds its card, dimmed, until it is gone,
 * and the widgets and the Live Activity, which read that chat, give it no buttons again.
 */
export function holdInChat({ machine, projectId, sessionId }: ApprovalWait, answered: AnsweredApproval): void {
  holdAnsweredApproval(machine.id, projectId, sessionId, answered);
}

/** Keeps the tapped approval on the widgets and the Live Activity until the returned call (`ApprovalHolder.hold`). */
export function holdApproval(tapped: TappedApproval): () => void {
  return holder?.hold(tapped) ?? (() => undefined);
}

/** The requests by `approvalKey`; the same map until they change. */
export function currentApprovals(): ApprovalSource {
  return holder?.approvals() ?? NO_APPROVALS;
}

/** Called after the requests changed. */
export function onApprovalsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
