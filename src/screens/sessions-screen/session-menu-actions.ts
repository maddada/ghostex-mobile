/**
 * What the session menu's coordinator and copy rows do, and the words they answer with, shared by the long-press menu
 * (./use-sessions-screen-menus.tsx) and the chat's and terminal's ⋯ (../terminal-screen/use-session-menu-runner.tsx),
 * so a row gives the same feedback wherever it is pressed.
 */

import * as Clipboard from 'expo-clipboard';

import {
  bringBackForkCommand,
  coordinatorResolveCommand,
  leadUnlinkCommand,
  makeMainCoordinatorCommand,
  promoteCoordinatorCommand,
  sleepInactiveCoordinatorThreadsCommand,
} from '../../commands/ghostexCli';
import { GhostexCliFailure, runGhostexCli } from '../../components/sessions/cli';
import type { GhostexSession } from '../../contract/mobileSummary';
import { FailureCopy } from '../../copy';
import { extractCliError } from '../../inventory/client';
import type { MachineRecord } from '../../machines/store';
import { sessionTitle } from './session-actions';

/** How a row reports: the screen's progress line, then a short notice (an error's own words when it fails). */
export type SessionMenuFeedback = {
  setProgress: (message: string | null) => void;
  notify: (message: string, error: boolean) => void;
};

/** What a menu's Copy rows say once the text is on the clipboard. */
export const COPY_NOTICES = { details: 'Details copied', text: 'Copied', path: 'Path copied' } as const;

/** What Goal & Instructions and Memory say once saved. */
export const COORDINATOR_UPDATED_NOTICE = 'Coordinator updated';

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Make Coordinator's dialog shows gxserver's own plain refusal sentence (e.g. already a coordinator, or a side chat),
 * while keeping `summarizeFailure`'s copy for SSH, timeout, outdated-CLI, and busy-database errors.
 */
function promoteErrorText(error: unknown): string {
  if (error instanceof GhostexCliFailure && error.message === FailureCopy.computerRefused) {
    const refused = extractCliError(error.raw);
    if (refused !== null && refused.length <= 260 && !refused.includes('\n')) return refused;
  }
  return errorText(error);
}

/** Puts `text` on the phone's clipboard and says so. */
export function copyWithNotice(text: string, notice: string, feedback: SessionMenuFeedback): void {
  void Clipboard.setStringAsync(text)
    .then(() => feedback.notify(notice, false))
    .catch((error: unknown) => feedback.notify(errorText(error), true));
}

async function cliStep(
  machine: MachineRecord,
  command: string,
  progress: string,
  done: (json: Record<string, unknown> | null | undefined) => string,
  feedback: SessionMenuFeedback,
): Promise<void> {
  feedback.setProgress(progress);
  try {
    const { json } = await runGhostexCli(machine, command);
    feedback.notify(done(json as Record<string, unknown> | null | undefined), false);
  } catch (error) {
    feedback.notify(errorText(error), true);
  } finally {
    feedback.setProgress(null);
  }
}

/**
 * Make Coordinator: gxserver promotes the session in place; its running turn is never touched. The answer is why it
 * could not, for the dialog that asked (./MakeCoordinatorDialog.tsx), or null once it is one.
 */
export async function makeCoordinator(
  machine: MachineRecord,
  session: GhostexSession,
  goal: string,
  feedback: SessionMenuFeedback,
): Promise<string | null> {
  feedback.setProgress('Making it a coordinator…');
  try {
    const { json } = await runGhostexCli(machine, promoteCoordinatorCommand(session.globalRef, goal));
    // The role is saved before its message is sent, so a message that failed leaves a coordinator without its playbook.
    if (json?.playbookQueued === false) {
      feedback.notify('Now a coordinator, but the message with its role was not sent. Ask it to run: ghostex coordinator guide', true);
    } else feedback.notify('Now a coordinator', false);
    return null;
  } catch (error) {
    return promoteErrorText(error);
  } finally {
    feedback.setProgress(null);
  }
}

/**
 * Make Main Coordinator (`ghostex coordinator make-main`). A computer from before 15.1 answers no `pickedAt`: its
 * pick counts there only, not in a project that is on several computers.
 */
export function makeMainCoordinator(machine: MachineRecord, session: GhostexSession, feedback: SessionMenuFeedback) {
  return cliStep(
    machine,
    makeMainCoordinatorCommand(session.globalRef),
    'Making it the main coordinator…',
    (json) => (typeof json?.pickedAt === 'string' ? 'Now the main coordinator' : 'Now the main coordinator on its computer'),
    feedback,
  );
}

/** Sleep Inactive Threads: gxserver picks the orchestrator's idle threads and sleeps them. */
export function sleepInactiveCoordinatorThreads(
  machine: MachineRecord,
  session: GhostexSession,
  feedback: SessionMenuFeedback,
) {
  return cliStep(
    machine,
    sleepInactiveCoordinatorThreadsCommand(session.globalRef),
    'Sleeping inactive threads…',
    (json) => {
      const slept = Array.isArray(json?.slept) ? json.slept.length : 0;
      return slept === 0 ? 'No inactive threads to sleep' : `Slept ${slept} inactive thread${slept === 1 ? '' : 's'}`;
    },
    feedback,
  );
}

/** Mark Thread Done / Reopen Thread: gxserver resolves the thread, closing or waking its session. */
export function resolveCoordinatorThread(
  machine: MachineRecord,
  session: GhostexSession,
  resolved: boolean,
  feedback: SessionMenuFeedback,
) {
  return cliStep(
    machine,
    coordinatorResolveCommand(session.globalRef, resolved),
    resolved ? 'Marking the thread done…' : 'Reopening the thread…',
    () => (resolved ? 'Thread marked done' : 'Thread reopened'),
    feedback,
  );
}

/** Unlink from Lead (lead links): the session stops reporting to its lead. */
export function unlinkLead(
  machine: MachineRecord,
  session: GhostexSession,
  feedback: SessionMenuFeedback,
) {
  return cliStep(
    machine,
    leadUnlinkCommand(session.globalRef),
    'Unlinking…',
    () => 'Unlinked from its lead',
    feedback,
  );
}

/** Bring Back to Parent (Q5394): sends a fork's new turns back into its parent conversation. */
export function bringBackFork(machine: MachineRecord, session: GhostexSession, feedback: SessionMenuFeedback) {
  return cliStep(
    machine,
    bringBackForkCommand(session.sessionId, session.projectId),
    'Bringing back to parent…',
    () => 'Brought back. Its new messages are in the chat it came from now.',
    feedback,
  );
}
