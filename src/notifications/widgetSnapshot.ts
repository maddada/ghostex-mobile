/**
 * The Home Screen widgets' data (a versioned snapshot, format version 3): the app writes it into the App Group
 * container after each session refresh (`widgetWriter.ts`), the widget extension only reads it, and the extension's
 * answer intents read it to check a request before they answer it. It carries what the approved widget set
 * shows: every open agent session in the set's states (approval, question,
 * error, finished, waiting, working, idle), except a coordinator's finished threads (`isFinishedThread`), with the ids its row opens, the counts per state, the time from which the data counts
 * as old, the computers whose data is old while another one is current, and the account usage bars where the app has
 * them. The extension still draws a version 2 snapshot an older app left behind.
 *
 * A session's state is the Sessions list row's (`boardStatusOf` in `contentState.ts`), so the widgets, the Live
 * Activity and the list say the same; rows sort in the set's order (`compareShown`). A session carries its leading
 * name, resolved artwork and tint, project, state and since when; no prompt or reply text. An approval session carries
 * its request only from the app's own approval data (`approvals`): its id, the command text the app's card shows and
 * whether that card answers it with exact buttons; without it the widget pauses Approve/Deny for that session. The
 * leading name is the Live Activity row's (`leadingName`): the agent's, or the session's name where
 * Settings › Notifications › Live Activity › "Show session names" is on and the session has one.
 *
 * Kept free of React Native so the rules are testable under `bun test`.
 */

import type { AgentArtId } from '../contract/mobileSummary';
import type { UsageBar } from '../usage/usageMeters';
import { STALE_AFTER_MS } from './activityController';
import {
  approvalFields,
  approvalKey,
  boardRowFor,
  compareShown,
  cutRowNames,
  dataTimeOf,
  finishedCountsUntil,
  isFinishedThread,
  leadingName,
  onlyAsks,
  staleMachines,
  type ActivitySource,
  type ApprovalSource,
  type BoardStatus,
  type LiveActivityApproval,
  type Shown,
} from './contentState';

/** The snapshot's format; the widget shows its empty state for any version it does not know. */
export const WIDGET_SNAPSHOT_VERSION = 3;

export type WidgetSession = {
  /** The computer and session the row opens. */
  machineId: string;
  sessionId: string;
  /** The name the row leads with, as `LiveActivityRow.agentName`. */
  agentName: string;
  /** Artwork and packed RGB tint resolved as the session row's. */
  agentIcon: AgentArtId;
  agentTint: number;
  project: string;
  /** The computer's name, only while the sessions come from more than one computer. */
  computer?: string;
  status: BoardStatus;
  /**
   * Working: since the stint began; approval, question, error, waiting: since it waits; finished: when it finished;
   * idle: its last use. Absent on an active session whose computer sends no time for its state: its row shows no time.
   */
  sinceAt?: string;
  /**
   * Only on a finished session that `counts` holds: from then on the widget takes it out of them without new data. Its
   * row stays until the finish is read.
   */
  expiresAt?: string;
  /** Only while this session's computer has old data and another computer is current. */
  lastKnown?: true;
  /** Only on an approval session whose request the app has. */
  approval?: LiveActivityApproval;
  /** Only on an approval session whose card in the app offers only Terminal view; never with `approval`. */
  answerInTerminal?: true;
};

export type WidgetSnapshot = {
  schemaVersion: typeof WIDGET_SNAPSHOT_VERSION;
  /**
   * The data time (`dataTimeOf` in `contentState.ts`): when the oldest summary with a session to show was read, without
   * those of `staleComputers`.
   */
  writtenAt: string;
  /** From then on all data counts as old: the widgets say "Updated …" and pause every Approve/Deny. */
  staleAt: string;
  /**
   * Every session per state; zeros left out. Not counted: idle ones, a coordinator's finished threads
   * (`isFinishedThread`) and those that finished longer ago than `finishedCountsUntil`.
   */
  counts: Partial<Record<Exclude<BoardStatus, 'idle'>, number>>;
  sessions: WidgetSession[];
  /** Only while a computer's data is old and another one is current. */
  staleComputers?: { name: string; readAt: string }[];
  /** Only when the app has usage bars; absent otherwise, never empty bars. */
  usage?: { bars: UsageBar[] };
};

/**
 * The snapshot at `now` (epoch ms) over every given computer, with `usageBars` (the large widget's, possibly none).
 * The data time is `dataTimeOf`: the oldest read among the computers with a session to show that are not named as old,
 * which is the refresh time when these all answered. `showSessionNames` is the Settings switch
 * (`liveActivitySessionNames`): off, every session leads with its agent's name. `computerName` names a computer for the
 * rows and the stale footer; `approvals` are the app's own approval requests.
 */
export function buildSnapshot(
  sources: readonly ActivitySource[],
  now: number,
  usageBars: readonly UsageBar[] = [],
  showSessionNames = false,
  computerName: (machineId: string) => string = () => '',
  approvals: ApprovalSource = new Map(),
  /** False in Broadcast mode: the sessions keep their full names for the mask, and are cut after it (`cutRowNames`). */
  cutNames = true,
): WidgetSnapshot {
  const counts: WidgetSnapshot['counts'] = {};
  const shown: Shown[] = [];
  const readAt = new Map<string, number>();
  const machinesShown = new Set<string>();
  for (const source of sources) {
    readAt.set(source.machineId, source.loadedAt);
    for (const session of source.summary.sessions) {
      if (isFinishedThread(session, source.summary.capabilities)) continue;
      const entry = boardRowFor(source.machineId, session, source.summary.capabilities, source.summary.agents);
      if (entry === null || (entry.status === 'idle' && entry.shown === null)) continue;
      const until = entry.status === 'finished' ? finishedCountsUntil(session) : null;
      const expired = entry.status === 'finished' && (until === null || now >= until);
      if (entry.status !== 'idle' && !expired) counts[entry.status] = (counts[entry.status] ?? 0) + 1;
      machinesShown.add(source.machineId);
      if (entry.shown === null) continue;
      if (until !== null && !expired) entry.shown.row.expiresAt = new Date(until).toISOString();
      shown.push(entry.shown);
    }
  }
  const stale = staleMachines(readAt, machinesShown, now, onlyAsks(counts));
  const named = machinesShown.size > 1 || stale.size > 0;
  // Every session with a row, no cut: the widgets' pager reaches each one (X/N covers them all).
  const rows = shown.sort(compareShown).map((entry): WidgetSession => {
    const { machineId, sessionId } = entry.row.target;
    const status = entry.row.status;
    const session: WidgetSession = {
      machineId,
      sessionId,
      agentName: leadingName(entry, showSessionNames),
      agentIcon: entry.row.agentIcon,
      agentTint: entry.row.agentTint,
      project: entry.row.project,
      status,
    };
    if (entry.row.startedAt.length > 0) session.sinceAt = entry.row.startedAt;
    if (entry.row.expiresAt !== undefined) session.expiresAt = entry.row.expiresAt;
    const name = named ? computerName(machineId) : '';
    if (name.length > 0) session.computer = name;
    if (stale.has(machineId)) session.lastKnown = true;
    const approval = status === 'approval' ? approvals.get(approvalKey(machineId, sessionId)) : undefined;
    Object.assign(session, approvalFields(approval));
    return session;
  });
  const sessions = cutNames ? cutRowNames(rows) : rows;
  const writtenAt = dataTimeOf(readAt, machinesShown, stale, now);
  const snapshot: WidgetSnapshot = {
    schemaVersion: WIDGET_SNAPSHOT_VERSION,
    writtenAt: new Date(writtenAt).toISOString(),
    staleAt: new Date(writtenAt + STALE_AFTER_MS).toISOString(),
    counts,
    sessions,
  };
  if (stale.size > 0) {
    snapshot.staleComputers = [...stale].map((machineId) => ({
      name: computerName(machineId),
      readAt: new Date(readAt.get(machineId) ?? now).toISOString(),
    }));
  }
  if (usageBars.length > 0) snapshot.usage = { bars: [...usageBars] };
  return snapshot;
}
