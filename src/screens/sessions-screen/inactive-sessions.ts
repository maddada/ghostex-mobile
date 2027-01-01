/**
 * Which sessions a project's Sleep Inactive and Close Inactive take: gx-core `is_inactive` and
 * `has_busy_threads` (packages/gx-core/src/sidebar_actions/bulk.rs in the main repo), which must keep the same test.
 */

import { displayStatus, hasQuestion, type GhostexSession } from '../../contract/mobileSummary';
import { hasBackgroundWork, isBlocked } from '../../components/sessions/sessionStatus';

/**
 * Whether `thread` is one of `coordinator`'s own threads: not one it only stands in for while the thread's own
 * coordinator is closed (gx-core `is_thread_of`, bulk.rs).
 */
export function isThreadOf(thread: GhostexSession, coordinator: GhostexSession): boolean {
  return (
    thread.coordinatorStandsIn !== true &&
    thread.coordinatorProjectId === coordinator.projectId &&
    thread.coordinatorSessionId === coordinator.sessionId
  );
}

function isBusyState(state: string): boolean {
  return state === 'working' || state === 'waiting';
}

/**
 * Whether work is left under `session`: a thread of its or a subworker it opened, or one under those, works, waits on the
 * user, runs a background process or stands still with a red dot. True as well for any chat that stands still itself.
 *
 * CDXC:SessionSleep 2026-12-27 DECISION:
 * User: "yea it should leave coordinator that has working workers or sub workers alone for sure. working or has bg process then let's please leave it".
 */
export function hasBusyThreads(session: GhostexSession, all: readonly GhostexSession[]): boolean {
  const openers = [session];
  for (const opener of openers) {
    if (isBlocked(opener)) return true;
    const busyElsewhere = opener.coordinatorRemoteThreads.some(
      (thread) => thread.coordinatorStandsIn !== true && (thread.backgroundWork || isBusyState(thread.threadState)),
    );
    if (busyElsewhere) return true;
    if (!opener.isCoordinator && !opener.isLead) continue;
    for (const thread of all) {
      const isSubworker =
        thread.isSubworker === true &&
        thread.leadProjectId === opener.projectId &&
        thread.leadSessionId === opener.sessionId;
      if ((!isThreadOf(thread, opener) && !isSubworker) || openers.includes(thread)) continue;
      // Of the sleeping rows only a coordinator's still counts what waits on the user, and any still shows what only the user may allow.
      if (hasQuestion(thread.pendingQuestionCount, thread.awaitingAnswer) || thread.awaitingApproval) return true;
      if (
        thread.status === 'running' &&
        (displayStatus(thread) === 'working' || hasBackgroundWork(thread) || isBusyState(thread.coordinatorThreadState))
      ) {
        return true;
      }
      openers.push(thread);
    }
  }
  return false;
}
