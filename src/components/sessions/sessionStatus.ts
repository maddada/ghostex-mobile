/**
 * What a session row shows about its session's state: the status dot, the
 * question indicator, the time or countdown beside it, the leading timer clock
 * and the completion flash. Each rule is a port of the desktop sidebar row, cited
 * per function, so the phone draws the same thing for the same session. When the
 * phone moves onto gx-core (docs/2026-09-25/mobile-gx-core/PLAN.md), this file is
 * replaced by the core's row view.
 *
 * SessionRow.tsx draws it; the colors are the row tokens in theme/palette.ts.
 */

import type { FoldedStatus } from '../../contract/coordinatorTree';
import { hasQuestion, type GhostexSession, type GhostexSummaryCapabilities } from '../../contract/mobileSummary';
import { SessionCopy } from '../../copy';
import { SidebarPalette } from '../../theme/palette';
import { formatTimerCountdown, isDelayedSendWaitingLabel } from './timerCountdown';

type RowSession = Pick<
  GhostexSession,
  | 'sessionId'
  | 'muted'
  | 'activity'
  | 'pendingQuestionCount'
  | 'awaitingAnswer'
  | 'awaitingApproval'
  | 'backgroundWorkDetectedAt'
  | 'programStatusFailed'
  | 'blockedSince'
  | 'quotaResetsAt'
  | 'quotaWaitState'
  | 'lastInteractionAt'
  | 'delayedSendDeadlineAt'
  | 'delayedSendRemainingLabel'
  | 'sendWhenAgentStopsActive'
  | 'sendWhenAllProjectSessionsStopActive'
  | 'closeAfterDone'
  | 'closeAfterDoneDeadlineAt'
  | 'attentionAcknowledged'
  | 'attentionEventId'
  | 'attentionEnteredAt'
>;

/** The dot in the row's status slot (apps/desktop/src/app/native_sidebar/status.rs `activity_indicator`). */
export type RowActivityIndicator =
  | 'approval'
  | 'failed'
  | 'working'
  | 'attention'
  | 'backgroundWork'
  | null;

/**
 * CDXC:SessionStatus 2026-10-27 DECISION:
 * User: "Please for permissions let's show a new red dot so user knows stuff is stuck and waiting on him to approve", and (Q3) "Yes, phone too". A session waiting for approval (gxserver's `awaitingApproval`) draws the red approval dot ahead of every other status, the question dot and the time included, as the desktop row does (apps/desktop/src/app/native_sidebar/sessions.rs).
 */
export function isAwaitingApproval(session: RowSession): boolean {
  return session.awaitingApproval;
}

/**
 * CDXC:Notifications 2026-11-08 SEE-ALSO: packages/gx-core/src/sidebar_view/rows.rs `failure`. A blocked session (out
 * of usage on every account, an API or sign-in error Ghostex could not get past) draws the failed red dot, and its
 * long-press menu says why. A computer that predates `blockedSince` sends none, so its rows draw no blocked dot.
 */
export function isBlocked(session: Pick<GhostexSession, 'blockedSince' | 'quotaWaitState'>): boolean {
  return (session.blockedSince ?? '').length > 0 || session.quotaWaitState === 'blocked';
}

/** The blocked dot's detail, as the desktop row's hover words it; null while the session is not blocked. */
export function blockedDetail(
  session: Pick<GhostexSession, 'blockedSince' | 'blockedReason' | 'quotaWaitState'>,
): string | null {
  if (!isBlocked(session)) return null;
  const reason = session.blockedReason?.trim() ?? '';
  return reason.length > 0 ? reason : 'Blocked: it needs you to carry on.';
}

export type QuotaBadge = {
  state: 'blocked' | 'waiting';
  /** Compact remaining countdown (`45s`, `13m`, `1h 20m`); null when reset time is unknown or already past. */
  label: string | null;
};

/**
 * Formats remaining time until a quota reset (`45s`, `13m`, `1h`, `1h 20m`), matching desktop
 * `apps/desktop/src/app/native_sidebar/status.rs` `quota_countdown_badge`. Returns null when absent,
 * unparseable, or already past reset.
 */
export function formatQuotaCountdown(quotaResetsAt: string | undefined, nowMs: number): string | null {
  if (quotaResetsAt === undefined || quotaResetsAt.length === 0) return null;
  const resetMs = Date.parse(quotaResetsAt);
  if (Number.isNaN(resetMs)) return null;
  const remaining = resetMs - nowMs;
  if (remaining <= 0) return null;
  const secs = Math.ceil(remaining / 1000);
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.ceil(secs / 60)}m`;
  const hours = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
}

/**
 * Compact amber clock + countdown badge for a session on a quota limit (Antigravity CLI or Autopilot
 * pool wait). Shown beside the red dot while `blocked` (when a future reset time is known), and alone
 * while `waiting`. Returns null on older computers that omit `quotaWaitState`.
 */
export function quotaCountdownBadge(
  session: Pick<GhostexSession, 'quotaResetsAt' | 'quotaWaitState'>,
  nowMs: number,
): QuotaBadge | null {
  const state = session.quotaWaitState;
  if (state !== 'blocked' && state !== 'waiting') return null;
  const label = formatQuotaCountdown(session.quotaResetsAt, nowMs);
  if (state === 'blocked' && label === null) return null;
  return { state, label };
}

export function quotaBadgeAccessibilityLabel(badge: QuotaBadge): string {
  if (badge.state === 'waiting') {
    return badge.label !== null ? `Waiting for quota reset in ${badge.label}` : 'Waiting for quota reset';
  }
  return badge.label !== null ? `Quota reached, resets in ${badge.label}` : 'Quota reached';
}

/** packages/gx-core/src/sidebar_view/rows.rs `has_background_work`. */
export function hasBackgroundWork(session: RowSession): boolean {
  return session.backgroundWorkDetectedAt.length > 0;
}

/**
 * apps/desktop/src/app/native_sidebar/status.rs `activity_indicator`: working,
 * then attention, then the grey background-work dot on an otherwise idle row.
 * Lifecycle (sleeping, stopped, error) draws no dot. A session in `quotaWaitState === 'waiting'`
 * replaces its status dot with the calm amber clock + countdown badge (desktop sessions.rs).
 */
export function rowActivityIndicator(session: RowSession): RowActivityIndicator {
  if (session.muted) return null;
  if (isAwaitingApproval(session)) return 'approval';
  if (session.quotaWaitState === 'waiting') return null;
  // CDXC:SessionStatus 2026-10-15 DECISION: User (Q118): the phone shows the same red dot as the desktop when a session's program reports an error (OSC 7501, while its reports drive the status); it wins over the other dots and lasts until the user has seen it (the session leaves attention).
  if (session.programStatusFailed && session.activity === 'attention') return 'failed';
  if (isBlocked(session)) return 'failed';
  if (session.activity === 'working') return 'working';
  if (session.activity === 'attention') return 'attention';
  if (hasBackgroundWork(session)) return 'backgroundWork';
  return null;
}

/**
 * The user's own messages that wait for the agent, for the small blue dot on the row's icon.
 *
 * CDXC:Sessions 2026-12-28 DECISION: User, of the circle with the number of waiting messages: "Why can't we just show a
 * blue dot", and of the other numbers with a circle behind them on the list's rows: "let's get rid of those". The row's
 * icon wears the small blue dot of a typed and unsent text: both are words of the user the agent does not have yet.
 * SEE-ALSO: apps/desktop/src/app/native_sidebar/decorations.rs `unsent_messages_line`.
 */
export function hasUnsentMessages(session: Pick<GhostexSession, 'queuedPromptCount'>): boolean {
  return session.queuedPromptCount > 0;
}

/** The small blue dot on the row's icon, as a screen reader says it; null without a dot. */
export function unsentDotLabel(session: Pick<GhostexSession, 'queuedPromptCount' | 'hasComposerDraft'>): string | null {
  if (hasUnsentMessages(session)) return SessionCopy.messagesNotDelivered(session.queuedPromptCount);
  return session.hasComposerDraft === true ? SessionCopy.unsentDraft : null;
}

type SendingSession = RowSession & Pick<GhostexSession, 'sendFailed' | 'unseenNewsAt'>;

/**
 * The dot of a row in the sessions list: `rowActivityIndicator`, and red while gxserver says a message could not be sent
 * (`sendFailure`, which Dismiss on the chat's card takes away), as on the desktop's row (gx-core rows.rs `failure`).
 * With none of these, a coordinator with updates the user has not seen has the blue dot of a finished turn.
 *
 * CDXC:SessionStatus 2027-01-02 SEE-ALSO: the user's decision at the desktop's `updates_indicator` (apps/desktop/src/app/native_sidebar/status.rs): the regular blue dot, no hollow ring.
 */
export function sessionRowIndicator(session: SendingSession): RowActivityIndicator {
  const dot = rowActivityIndicator(session);
  const failed = session.sendFailed === true && session.quotaWaitState !== 'waiting';
  if (failed && dot !== 'approval') return 'failed';
  const quiet = dot === null && session.muted !== true && session.quotaWaitState !== 'waiting';
  return quiet && (session.unseenNewsAt ?? '').length > 0 ? 'attention' : dot;
}

/**
 * The folded coordinator's stack (coordinatorTree.ts `foldedStatus`) the row draws in its status slot, in place of its
 * own dot, question and time: unless the coordinator itself waits for approval, shows a program error or has a
 * message that could not be sent, whose red dot wins.
 */
export function shownFoldedStatus(
  session: SendingSession,
  foldedStatus: FoldedStatus | undefined,
): FoldedStatus | undefined {
  const ownRedDot =
    isAwaitingApproval(session) ||
    (session.programStatusFailed && session.activity === 'attention') ||
    isBlocked(session) ||
    session.sendFailed === true;
  return ownRedDot ? undefined : foldedStatus;
}

/**
 * apps/desktop/src/app/native_sidebar/status.rs `stack_colors`: the colours of an overlapping stack, back to front,
 * least urgent first: grey furthest left (never together with orange), orange, blue, pink, and the red blocker dot
 * (approval, failed or stuck) rightmost and on top. CDXC:SessionStatus 2026-11-20 DECISION: User: "make question and
 * blocker higher priority here than the working indicator"; the most urgent dot is in front, red > pink > blue >
 * orange > grey, the order the Space and computer tiles pick their one dot (StatusDotStack.tsx `tileStatusColor`).
 */
export function statusStackColors(stack: FoldedStatus): string[] {
  const colors: string[] = [];
  if (stack.backgroundWork && !stack.working) colors.push(SidebarPalette.ROW_BACKGROUND_WORK);
  if (stack.working) colors.push(SidebarPalette.ROW_WORKING);
  if (stack.attention && !stack.working) colors.push(SidebarPalette.ROW_ATTENTION);
  if (stack.question) colors.push(SidebarPalette.ROW_QUESTION);
  if (stack.approval) colors.push(SidebarPalette.ROW_APPROVAL);
  return colors;
}

/**
 * packages/gx-core/src/sidebar_view/rows.rs `delayed_send`: the computer
 * published a Delayed Send for this session (the phone has no host timers of
 * its own, so this is the only source).
 */
function hasPublishedDelayedSend(session: RowSession): boolean {
  return (
    session.delayedSendDeadlineAt.length > 0 ||
    session.delayedSendRemainingLabel.length > 0 ||
    session.sendWhenAllProjectSessionsStopActive ||
    session.sendWhenAgentStopsActive
  );
}

/**
 * apps/desktop/src/app/native_sidebar/icons.rs `render_session_icon`: an armed
 * Delayed Send (yellow) or Close After Done (pastel red) replaces the leading
 * icon with a clock; the Delayed Send wins. `null` when neither is armed.
 */
export function rowClockKind(session: RowSession): 'delayedSend' | 'closeAfterDone' | null {
  if (session.delayedSendDeadlineAt.length > 0 || session.delayedSendRemainingLabel.length > 0) {
    return 'delayedSend';
  }
  if (session.closeAfterDone || session.closeAfterDoneDeadlineAt.length > 0) return 'closeAfterDone';
  return null;
}

/** packages/gx-core/src/sidebar_view/session_text.rs `deadline_countdown`. */
function deadlineCountdown(deadlineAt: string, nowMs: number): string | null {
  const deadlineMs = Date.parse(deadlineAt);
  return Number.isNaN(deadlineMs) ? null : formatTimerCountdown(deadlineMs - nowMs);
}

/**
 * packages/gx-core/src/sidebar_view/session_text.rs `timer_trailing_label`: a
 * Delayed Send owns the slot (its countdown, or its label unless it is still
 * waiting for agents), then an armed Close After Done's countdown. An armed
 * Close After Done still waiting for its agent to finish draws no time.
 */
export function timerTrailingLabel(session: RowSession, nowMs: number): string | null {
  if (hasPublishedDelayedSend(session)) {
    if (session.delayedSendDeadlineAt.length > 0) {
      return deadlineCountdown(session.delayedSendDeadlineAt, nowMs);
    }
    if (session.delayedSendRemainingLabel.length > 0) {
      return isDelayedSendWaitingLabel(session.delayedSendRemainingLabel) ? null : session.delayedSendRemainingLabel;
    }
  }
  if (!session.closeAfterDone || session.closeAfterDoneDeadlineAt.length === 0) return null;
  return deadlineCountdown(session.closeAfterDoneDeadlineAt, nowMs);
}

/** packages/gx-core/src/sidebar_view/session_text.rs `last_interaction_label`: 32s / 5m / 3h / 2d. */
export function lastInteractionLabel(session: RowSession, nowMs: number): string | null {
  return elapsedLabel(session.lastInteractionAt, nowMs);
}

/** The time since an ISO instant in the row's words (32s / 5m / 3h / 2d); null when the instant is unknown. */
export function elapsedLabel(atIso: string, nowMs: number): string | null {
  if (atIso.length === 0) return null;
  const atMs = Date.parse(atIso);
  if (Number.isNaN(atMs)) return null;
  const seconds = Math.floor(Math.max(0, nowMs - atMs) / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/**
 * apps/desktop/src/app/native_sidebar/sessions.rs: the text after the status
 * dot. A question (`hasQuestion`, read with the computer's `capabilities`) hides
 * it; a timer label always shows; the relative time shows only on a row that is
 * neither working, in attention, nor running background work, which draw their
 * own dot instead.
 */
export function rowTimeLabel(
  session: RowSession,
  capabilities: GhostexSummaryCapabilities,
  nowMs: number,
): string | null {
  // A muted project's row draws no dot, so its time stands there whatever waits.
  if (session.muted) return timerTrailingLabel(session, nowMs) ?? lastInteractionLabel(session, nowMs);
  if (
    isAwaitingApproval(session) ||
    hasQuestion(session.pendingQuestionCount, capabilities.awaitingAnswer && session.awaitingAnswer)
  ) return null;
  // The desktop row draws no time beside a failed dot or while waiting for a quota reset (apps/desktop/src/app/native_sidebar/sessions.rs).
  if (isBlocked(session) || session.quotaWaitState === 'waiting') return null;
  const timer = timerTrailingLabel(session, nowMs);
  if (timer !== null) return timer;
  if (session.activity === 'working' || session.activity === 'attention' || hasBackgroundWork(session)) {
    return null;
  }
  return lastInteractionLabel(session, nowMs);
}

/**
 * packages/gx-core/src/sidebar_view/session_text.rs `next_label_deadline`: the
 * next moment the row's time reads differently, so a countdown ticks every
 * second, a quota countdown wakes on minute boundaries above 60s and every second
 * below 60s, and a relative time wakes only when its digit changes. `null` when the
 * row draws no time or one that never moves.
 */
export function nextLabelDeadline(session: RowSession, nowMs: number): number | null {
  const deadlines: string[] = [];
  if (hasPublishedDelayedSend(session) && session.delayedSendDeadlineAt.length > 0) {
    deadlines.push(session.delayedSendDeadlineAt);
  }
  if (session.closeAfterDone && session.closeAfterDoneDeadlineAt.length > 0) {
    deadlines.push(session.closeAfterDoneDeadlineAt);
  }
  let countdown: number | null = null;
  for (const value of deadlines) {
    const deadline = Date.parse(value);
    // A countdown that has run out reads 00:00 and stands still.
    if (Number.isNaN(deadline) || deadline <= nowMs) continue;
    // The shown seconds are rounded up, so they change on second boundaries counted back from the deadline.
    const next = deadline - Math.floor((deadline - nowMs - 1) / 1000) * 1000;
    countdown = countdown === null ? next : Math.min(countdown, next);
  }
  if (
    (session.quotaWaitState === 'blocked' || session.quotaWaitState === 'waiting') &&
    session.quotaResetsAt !== undefined &&
    session.quotaResetsAt.length > 0
  ) {
    const deadline = Date.parse(session.quotaResetsAt);
    if (!Number.isNaN(deadline) && deadline > nowMs) {
      const remaining = deadline - nowMs;
      const step = remaining > 60_000 ? 60_000 : 1_000;
      const next = deadline - Math.floor((remaining - 1) / step) * step;
      countdown = countdown === null ? next : Math.min(countdown, next);
    }
  }
  if (countdown !== null) return Math.max(countdown, nowMs + 1);
  if (isBlocked(session) || session.quotaWaitState === 'waiting') return null;
  if (timerTrailingLabel(session, nowMs) !== null) return null;
  if (session.activity === 'working' || session.activity === 'attention' || hasBackgroundWork(session)) {
    return null;
  }
  if (session.lastInteractionAt.length === 0) return null;
  const at = Date.parse(session.lastInteractionAt);
  if (Number.isNaN(at)) return null;
  const elapsed = Math.max(0, nowMs - at);
  const step = elapsed < 60_000 ? 1_000 : elapsed < 3_600_000 ? 60_000 : elapsed < 86_400_000 ? 3_600_000 : 86_400_000;
  const deadline = at + (Math.floor(elapsed / step) + 1) * step;
  return deadline > nowMs ? deadline : null;
}

/** apps/desktop/src/app/native_sidebar/status.rs `completion_opacity`: three dips over three seconds. */
export const COMPLETION_FLASH_MS = 3_000;
export const COMPLETION_FLASH_PROGRESS = [0, 0.08, 0.16, 0.24, 0.36, 0.44, 0.52, 0.64, 0.72, 0.8, 1];
export const COMPLETION_FLASH_OPACITY = [1, 0.9, 0.58, 1, 0.9, 0.58, 1, 0.9, 0.58, 1, 1];

/** packages/gx-core/src/attention.rs `COMPLETION_SOUND_EVENT_CACHE_LIMIT`. */
const FLASHED_EVENT_LIMIT = 2_048;
const flashedEvents = new Set<string>();
const flashedEventOrder: string[] = [];

/**
 * packages/gx-core/src/attention.rs `track`: the card flashes when a session the
 * row already showed with another activity moves into unacknowledged attention,
 * once per attention event, and only while the completion sound is on, because
 * the desktop flashes the card together with that sound
 * (apps/desktop/src/app/workspace_terminals.rs `play_session_completion`).
 * `previousActivity` is null when the row has not shown the session before.
 */
export function shouldStartCompletionFlash(
  previousActivity: string | null,
  session: RowSession,
  completionSoundEnabled: boolean,
): boolean {
  if (session.activity !== 'attention' || session.attentionAcknowledged) return false;
  if (previousActivity === null || previousActivity === 'attention') return false;
  const eventId = session.attentionEventId.length > 0 ? session.attentionEventId : session.attentionEnteredAt;
  if (eventId.length > 0) {
    const key = `${session.sessionId}\u001f${eventId}`;
    if (flashedEvents.has(key)) return false;
    flashedEvents.add(key);
    flashedEventOrder.push(key);
    while (flashedEventOrder.length > FLASHED_EVENT_LIMIT) {
      const oldest = flashedEventOrder.shift();
      if (oldest !== undefined) flashedEvents.delete(oldest);
    }
  }
  return completionSoundEnabled;
}
