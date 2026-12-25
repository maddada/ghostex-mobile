/**
 * The Live Activity's content state, built from the mobile summaries the app already polls, never from the
 * notification feed. A row carries its leading name, the agent's artwork, the project, the state, when that state
 * began and the session's identifiers; no prompt or reply text. The leading name is the agent's, or the session's
 * name where Settings › Live Activity › "Show session names" is on and the session has one (`leadingName`).
 *
 * Which host data a row needs: `startedAt` of a working row is the top-level `workingStartedAt`, which means only the
 * current run; of a waiting row `attention.enteredAt`; of a finished row `attention.workingStartedAt`, when the stint
 * that ended began, so the row shows how long the agent worked (`attention.enteredAt` − `attention.workingStartedAt`,
 * as the design), while the 2-minute window runs from `attention.enteredAt`. Finished vs waiting is
 * `attention.kind` (`finished` or `needsInput`). A waiting row says "has a question" when the session has an open
 * question card (`awaitingAnswer`, read only from a computer whose summary announces it in `capabilities`) or a
 * counted pending question (`pendingQuestionCount`). The Live Activity runs only when every computer with agents
 * sends these start times and `attention.kind`; `computersNeedingUpdate` names the ones that do not. An approval or a
 * question without `attention.enteredAt` (an approval that stands only on the agent's screen, a question of a session
 * whose turn is over and read) gets its row without a time: `startedAt` '', after the timed rows of its state; no time
 * is invented. Another waiting or failed agent without it is counted, in "+N more" too, but gets no row. Likewise a
 * finished agent without `attention.workingStartedAt`, which a current computer leaves out when the attention came from
 * idle (also after an acknowledgement): no row, since its duration is unknown, but its computer is current.
 *
 * The computer drops `attention` once a finished session is acknowledged on any device, so the app remembers every
 * finished event it has seen (`FinishedMemory`) and keeps it a row candidate for its 2 minutes. The memory lives
 * only as long as the app runs: after a restart, a finish acknowledged in the meantime is not shown.
 *
 * Kept free of React Native so the rules are testable under `bun test`.
 */

import type {
  GhostexAgentLauncher,
  GhostexMobileSummary,
  GhostexSession,
  GhostexSummaryCapabilities,
} from '../contract/mobileSummary';
import {
  agentIconTint,
  hasQuestion,
  resolveAgentArtId,
  sessionAgentName,
  type AgentArtId,
} from '../contract/mobileSummary';
import { rowActivityIndicator } from '../components/sessions/sessionStatus';
import { STALE_AFTER_MS } from './activityController';

export type LiveActivityAgentState = 'working' | 'waiting' | 'finished';

/**
 * A session's state on the widgets and the Live Activity, in its urgency order: the
 * session row's own dot (`rowActivityIndicator`) plus the question indicator, so the surfaces say what the Sessions
 * list says. `finished`: a turn that is over and unread; it shares the dot, the place in the order and the colour of
 * `waiting`, and has its own word and count. `idle`: an open session that neither works nor waits (grey, no dot).
 */
export type BoardStatus = 'approval' | 'question' | 'error' | 'finished' | 'waiting' | 'working' | 'idle';
/** The order of the dots; `finished` stands at `waiting` (`boardRank`). */
const BOARD_STATUS_ORDER: readonly BoardStatus[] = ['approval', 'question', 'error', 'waiting', 'working', 'idle'];

function boardRank(status: BoardStatus): number {
  return BOARD_STATUS_ORDER.indexOf(status === 'finished' ? 'waiting' : status);
}

/**
 * The request of an approval, from the app's own approval card data only (never from a computer's push): its id, the
 * command text the card shows (absent when the app does not have it: Approve/Deny pause) and whether the card answers
 * it with exact buttons. Never derived from command text. Where Claude Code's screen card stands in for the hook's
 * card, it is a request only while that card draws the hook approval's command, and whether it answers also rests on
 * that card's Yes and No rows as the chat shows them (`approvalSource.ts`). `display` is the command with its hidden
 * characters written out, as the app's cards draw it, only where that differs from `command`; an answer is always for
 * `command`.
 */
export type LiveActivityApproval = { requestId: string; command?: string; display?: string; answerable: boolean };

/**
 * A waiting approval whose card in the app offers only Terminal view, no Approve or Deny (`answeredOnlyInTerminal` in
 * `approvalSource.ts`): the widgets and the Live Activity show the "Terminal view" card for it.
 */
export type TerminalOnlyApproval = { answerInTerminal: true };

/** What the app's approval card shows per computer and session (`approvalKey`): a request, or only Terminal view. */
export type ApprovalSource = ReadonlyMap<string, LiveActivityApproval | TerminalOnlyApproval>;

/** The row keys a session's entry in `ApprovalSource` adds: its request, or the "Terminal view" mark. */
export function approvalFields(entry: LiveActivityApproval | TerminalOnlyApproval | undefined): {
  approval?: LiveActivityApproval;
  answerInTerminal?: true;
} {
  if (entry === undefined) return {};
  return 'answerInTerminal' in entry ? { answerInTerminal: true } : { approval: entry };
}

export function approvalKey(machineId: string, sessionId: string): string {
  return `${machineId}\n${sessionId}`;
}

const NO_APPROVALS: ApprovalSource = new Map();

export type LiveActivityTarget = { machineId: string; sessionId: string };

export type LiveActivityRow = {
  target: LiveActivityTarget;
  /**
   * The name the row leads with (`leadingName`): the agent's, or the session's where session names are shown.
   *
   * CDXC:Notifications 2026-11-10 WHY: The session's name travels in this key instead of one of its own. The widget extension draws `agentName` as a row's leading text and tells the agent by `agentIcon`, and it is native code: a new key would be drawn only by a new app build, while this key reaches the apps already installed with an over-the-air update.
   */
  agentName: string;
  /** Artwork identity resolved exactly as the session row, including an explicit icon and the cloud artwork. */
  agentIcon: AgentArtId;
  /** RGB tint from the app's registry, packed as 0xRRGGBB for the native view. */
  agentTint: number;
  project: string;
  state: LiveActivityAgentState;
  /**
   * Working: since the stint began; waiting: since the agent waits; finished: when its last stint began. '' on an
   * approval, a question or an error whose computer sends no time for it: the row shows none.
   */
  startedAt: string;
  finishedAt?: string;
  expiresAt?: string;
  /** Only on waiting rows with a pending question. */
  hasQuestion?: true;
  /**
   * The computer the session runs on, by its name, only while the content shows more than one computer. A
   * computer that pushes the banner while the phone is locked fills it the same way (gxserver's
   * server/src/live_activity/content.rs), so the open app and the pushed banner agree; a build that does not draw
   * it ignores it.
   */
  computer?: string;
  /**
   * The set's state beside `state`, which keeps its three values for older builds (a new value there would fail
   * the whole content on an old phone); a build that does not know it ignores it.
   */
  status: BoardStatus;
  /** Only on an approval row whose request the app has. */
  approval?: LiveActivityApproval;
  /**
   * Only on an approval row whose card in the app offers only Terminal view; never with `approval`, never from a
   * computer's push. A build that does not know it draws the row as before.
   */
  answerInTerminal?: true;
  /** Only while this row's computer has old data and another computer is current. */
  lastKnown?: true;
};

/** A computer whose data is old while another one is current: the footer names it. */
export type StaleComputer = { name: string; readAt: string };

export type LiveActivityContentState = {
  /** The data time (`dataTimeOf`): when the oldest summary with an agent to show was read, without `staleComputers`. */
  updatedAt: string;
  counts: { working: number; waiting: number };
  agents: LiveActivityRow[];
  moreCount: number;
  /** Every counted agent per state of the set (zeros left out), beside `counts` for older builds. */
  statusCounts?: Partial<Record<Exclude<BoardStatus, 'idle'>, number>>;
  staleComputers?: StaleComputer[];
  /**
   * For each agent in `moreCount` that finished: how many whole seconds after `updatedAt` its 2 minutes end. From then on
   * it is in no number any more, also without new content. Absent without one; an older build does not read it.
   */
  hiddenFinishedUntil?: number[];
};

/** One computer's summary as the inventory store holds it. */
export type ActivitySource = {
  machineId: string;
  summary: GhostexMobileSummary;
  /** When the summary was read (epoch ms). */
  loadedAt: number;
};

/**
 * Rows the content carries at most: the Lock Screen pages through every session (24 sessions on 6 pages of four
 * at most, the expanded island on 8 pages of three). Fewer when they do not fit `MAX_CONTENT_BYTES`: rows go from the end into `moreCount`, so the urgent stay.
 */
export const MAX_ACTIVITY_ROWS = 24;
/**
 * ActivityKit takes at most 4 KB of content state; the content as JSON stays below this, which leaves room for the
 * pager's `place` the native module adds and for its own encoding of the same keys.
 */
export const MAX_CONTENT_BYTES = 3_584;
/** A finished agent stays a row candidate this long. */
export const FINISHED_ROW_MS = 120_000;
/**
 * `agentName`, the session's name and `project` are cut to this many characters as a row leaves for the Live Activity
 * or the widgets (`cutRowNames`), never before Broadcast mode masks them.
 *
 * CDXC:ScreenshotMode 2026-12-17 WHY: the names were cut where a row was built and masked afterwards, so a value the
 * cut split (`alice@exam`) was no longer found and reached the lock screen; the same rule as the Reply sheet's title
 * (Astra fifteenth check). The full names are masked first, then cut.
 */
export const MAX_NAME_CHARACTERS = 64;

/** The pattern for `target.machineId` and `target.sessionId`: printable ASCII, 1 to 64 characters. */
const TARGET_ID = /^[\x21-\x7e]{1,64}$/;

/** The set's state of a session (`BoardStatus`). */
export function boardStatusOf(session: GhostexSession, capabilities: GhostexSummaryCapabilities): BoardStatus {
  const dot = rowActivityIndicator(session);
  if (dot === 'approval') return 'approval';
  if (hasQuestion(session.pendingQuestionCount, capabilities.awaitingAnswer && session.awaitingAnswer)) {
    return 'question';
  }
  if (dot === 'failed') return 'error';
  if (dot === 'working') return 'working';
  if (dot === 'attention') {
    // A finished turn whose last message needs the user waits, as the Sessions list groups it.
    return session.attentionKind === 'finished' && !session.attentionHandoverNeedsYou ? 'finished' : 'waiting';
  }
  return 'idle';
}

/**
 * Until when a finished session counts (epoch ms): 2 minutes after its finish, on the widgets and the Live Activity
 * alike; null without a readable finish time, and then it does not count.
 */
export function finishedCountsUntil(session: GhostexSession): number | null {
  const finishedAt = hostTime(session.attentionEnteredAt);
  return finishedAt === null ? null : finishedAt + FINISHED_ROW_MS;
}

/**
 * A coordinator's thread whose turn is over, seen or not, while it waits for nobody: the widgets and the Live Activity
 * leave it out of their rows and counts. A thread that works, asks, waits for an approval or failed stays.
 *
 * CDXC:Notifications 2026-12-22 WHY: A coordinator reads its threads' results itself, so a finished one is nothing for
 * the user to look at. A thread is what a computer's own Live Activity takes for one (gxserver's
 * server/src/live_activity/content.rs, `is_worker_thread`), a coordinator under another coordinator included, so the
 * open app and the banner a computer pushes agree. `isCoordinatorWorker` leaves every coordinator out and does not fit.
 * A computer without these fields sends no thread, and an attention without its kind may still wait for the user: both
 * stay as they are.
 */
export function isFinishedThread(session: GhostexSession, capabilities: GhostexSummaryCapabilities): boolean {
  const thread =
    session.coordinatorSessionId.length > 0 ||
    session.coordinatorThreadState.length > 0 ||
    session.startedByCoordinator === true;
  if (!thread) return false;
  const status = boardStatusOf(session, capabilities);
  if (status === 'approval' || status === 'question' || status === 'error') return false;
  return session.activity === 'attention' ? session.attentionKind === 'finished' : session.activity !== 'working';
}

/**
 * A row under its agent's name, the time it sorts by (working, waiting: its start; finished: when it finished) and
 * the session's name as the Sessions list shows it ('' for a session without one).
 */
export type Shown = { row: LiveActivityRow; sortTime: number; sessionName: string };

/**
 * A working, waiting or recently finished agent; `shown` is null when it cannot have a row (see buildContentState).
 * A finished one carries when it finished (epoch ms), from which its 2 minutes run. `status` is the set's state
 * (`boardStatusOf`), also for a candidate without a row, so the header counts it. The widgets classify the sessions
 * the same way (`widgetSnapshot.ts`), so both surfaces show the same agents.
 */
export type Candidate =
  | { state: 'working' | 'waiting'; status: BoardStatus; shown: Shown | null }
  | { state: 'finished'; status: BoardStatus; shown: Shown | null; finishedAt: number };

/** A finished event the app has seen: its computer and its candidate, with the names, start and finish seen then. */
type RememberedFinish = { machineId: string; candidate: Extract<Candidate, { state: 'finished' }> };

/**
 * The finished events the app has seen, one per computer and session. Each stays a row candidate until 2 minutes
 * after its finish, also once the computer no longer sends its `attention` (it drops it when the finish is
 * acknowledged on any device); it goes earlier when the session works again, enters a new attention or asks a question. Held in
 * memory only: an app restart forgets it.
 */
export type FinishedMemory = Map<string, RememberedFinish>;

/**
 * A finish the user has read: nothing waits for the user any more, also where the last message asked for them, and an
 * error it ended with is seen. A session that is still blocked does not come here (`buildContentState`).
 */
function readFinish(finish: RememberedFinish['candidate']): RememberedFinish['candidate'] {
  if (finish.status !== 'waiting' && finish.status !== 'error') return finish;
  const { shown } = finish;
  return {
    ...finish,
    status: 'finished',
    shown: shown === null ? null : { ...shown, row: { ...shown.row, status: 'finished' } },
  };
}

/** Cuts by code points, so a four-byte character is never split into half a surrogate pair. */
export function truncateName(value: string): string {
  const characters = Array.from(value);
  return characters.length <= MAX_NAME_CHARACTERS ? value : characters.slice(0, MAX_NAME_CHARACTERS).join('');
}

/** Epoch ms of an ISO time from the host, or null when it is missing or unreadable. */
function hostTime(value: string): number | null {
  if (value.length === 0) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

function isoTime(time: number): string {
  return new Date(time).toISOString();
}

/**
 * A session's agent name as the Sessions list shows it ("Claude"), from the summary's launchers (`agents`); '' for a
 * plain terminal, which is not an agent and never a row.
 */
export function agentNameOf(session: GhostexSession, agents: readonly GhostexAgentLauncher[] = []): string {
  return sessionAgentName(session, agents);
}

/** What every row of a session carries, whatever its state: its target, names, artwork, project and set state. */
function rowBase(
  machineId: string,
  session: GhostexSession,
  capabilities: GhostexSummaryCapabilities,
  agentName: string,
) {
  const agentIcon = resolveAgentArtId(
    session.agentIcon,
    session.agentName.length > 0 ? session.agentName : session.agent,
  );
  return {
    target: { machineId, sessionId: session.sessionId },
    agentName,
    agentIcon,
    agentTint: Number.parseInt(agentIconTint(agentIcon).slice(1), 16),
    project: session.projectName,
    status: boardStatusOf(session, capabilities),
  };
}

/**
 * The widgets' view of an agent session: its set state (`boardStatusOf`), as the Sessions list shows every open
 * session, and its row: since its stint began (working), since it waits (approval, question, waiting; error: since it
 * is blocked where the computer says so) or since its last use (idle). Null for a plain terminal; `shown` null for ids
 * outside the pattern (counted, no row: the row could not open its session) and for an idle session without its last
 * use (left out). An active session without a readable time for its state keeps its row without a time: `startedAt`
 * '' and `sortTime` Infinity, so it sorts after the timed rows of its state; no time is invented.
 */
export function boardRowFor(
  machineId: string,
  session: GhostexSession,
  capabilities: GhostexSummaryCapabilities,
  agents: readonly GhostexAgentLauncher[] = [],
): { status: BoardStatus; shown: Shown | null } | null {
  const agentName = agentNameOf(session, agents);
  if (agentName.length === 0) return null;
  const base = rowBase(machineId, session, capabilities, agentName);
  const status = base.status;
  const since =
    status === 'working'
      ? hostTime(session.workingStartedAt)
      : status === 'idle'
        ? hostTime(session.lastInteractionAt)
        : status === 'error'
          ? (hostTime(session.blockedSince ?? '') ?? hostTime(session.attentionEnteredAt))
          : hostTime(session.attentionEnteredAt);
  if ((since === null && status === 'idle') || !TARGET_ID.test(machineId) || !TARGET_ID.test(session.sessionId)) {
    return { status, shown: null };
  }
  const state: LiveActivityAgentState = status === 'working' ? 'working' : 'waiting';
  const row: LiveActivityRow = { ...base, state, startedAt: since === null ? '' : isoTime(since) };
  if (status === 'question') row.hasQuestion = true;
  return {
    status,
    shown: { row, sortTime: since ?? Number.POSITIVE_INFINITY, sessionName: session.displayTitle },
  };
}

/**
 * The computers that do not send the start times and the attention kind yet: a working agent without
 * `workingStartedAt`, or an agent in attention without `attention.kind`. A finished agent without
 * `attention.workingStartedAt` does not count: a current computer leaves it out when the attention came from idle. A
 * summary without working or attention agents proves nothing and is not listed. While any computer is listed, no Live
 * Activity runs.
 */
export function computersNeedingUpdate(sources: readonly ActivitySource[]): string[] {
  return sources
    .filter((source) =>
      source.summary.sessions.some(
        (session) =>
          agentNameOf(session).length > 0 &&
          ((session.activity === 'working' && session.workingStartedAt.length === 0) ||
            (session.activity === 'attention' && session.attentionKind.length === 0)),
      ),
    )
    .map((source) => source.machineId);
}

export function candidateFor(
  machineId: string,
  session: GhostexSession,
  capabilities: GhostexSummaryCapabilities,
  now: number,
  agents: readonly GhostexAgentLauncher[] = [],
): Candidate | null {
  const agentName = agentNameOf(session, agents);
  // A row names its agent (never empty); a session without one is a plain terminal, not an agent.
  if (agentName.length === 0) return null;
  const attention = session.activity === 'attention';
  // An open question card counts only from a computer that announces the field; the counted questions always.
  const question = hasQuestion(session.pendingQuestionCount, capabilities.awaitingAnswer && session.awaitingAnswer);
  const waitsOnUser = session.awaitingApproval || question;
  const base = rowBase(machineId, session, capabilities, agentName);
  const status = base.status;
  // The Sessions list's title of the row (`displayTitle`), without its "Ghostex Session" stand-in for an empty one.
  const sessionName = session.displayTitle;
  const routable = TARGET_ID.test(machineId) && TARGET_ID.test(session.sessionId);

  const until = attention && session.attentionKind === 'finished' && !waitsOnUser ? finishedCountsUntil(session) : null;
  if (until !== null && now < until) {
    const finishedAt = until - FINISHED_ROW_MS;
    const workStart = hostTime(session.attentionWorkingStartedAt);
    if (!routable || workStart === null || workStart > finishedAt)
      return { state: 'finished', status, shown: null, finishedAt };
    const row: LiveActivityRow = {
      ...base,
      state: 'finished',
      startedAt: isoTime(workStart),
      finishedAt: isoTime(finishedAt),
      expiresAt: isoTime(until),
    };
    return { state: 'finished', status, shown: { row, sortTime: finishedAt, sessionName }, finishedAt };
  }
  // Finished longer ago: no candidate, unless its last message needs the user; then it waits since its finish.
  if (attention && session.attentionKind === 'finished' && !waitsOnUser && status !== 'waiting') return null;

  if (attention || session.awaitingApproval) {
    const since = hostTime(session.attentionEnteredAt);
    // An approval or a question keeps its row without a time, in the form of `boardRowFor`.
    const timeless = since === null && (status === 'approval' || status === 'question');
    if (!routable || (since === null && !timeless)) return { state: 'waiting', status, shown: null };
    const row: LiveActivityRow = { ...base, state: 'waiting', startedAt: since === null ? '' : isoTime(since) };
    if (question) row.hasQuestion = true;
    return { state: 'waiting', status, shown: { row, sortTime: since ?? Number.POSITIVE_INFINITY, sessionName } };
  }

  if (session.activity === 'working') {
    const since = hostTime(session.workingStartedAt);
    if (!routable || since === null) return { state: 'working', status, shown: null };
    return {
      state: 'working',
      status,
      shown: { row: { ...base, state: 'working', startedAt: isoTime(since) }, sortTime: since, sessionName },
    };
  }

  return null;
}

/**
 * Display priority in urgency order (approval, question, error, finished and waiting together, working, idle);
 * inside a state the one waiting or working longest first; ties by session id, then machine id.
 */
export function compareShown(a: Shown, b: Shown): number {
  const rank = boardRank(a.row.status) - boardRank(b.row.status);
  if (rank !== 0) return rank;
  if (a.sortTime !== b.sortTime) return a.sortTime - b.sortTime;
  if (a.row.target.sessionId !== b.row.target.sessionId)
    return a.row.target.sessionId < b.row.target.sessionId ? -1 : 1;
  if (a.row.target.machineId === b.row.target.machineId) return 0;
  return a.row.target.machineId < b.row.target.machineId ? -1 : 1;
}

/** `rows` with their names cut to `MAX_NAME_CHARACTERS`, the last step before they leave the app. */
export function cutRowNames<T extends { agentName: string; project: string }>(rows: readonly T[]): T[] {
  return rows.map((row) => ({ ...row, agentName: truncateName(row.agentName), project: truncateName(row.project) }));
}

/**
 * Broadcast mode's rows when their names could not be masked in time (`broadcastRows.ts`): the name "Agent" and no
 * project. Not the agent's own name, since a custom launcher may be named like `alice@example.com` (Astra re-review).
 */
export function genericRowNames<T extends { agentName: string; project: string }>(rows: readonly T[]): T[] {
  return rows.map((row) => ({ ...row, agentName: 'Agent', project: '' }));
}

/**
 * The name a row leads with: the session's name where session names are shown and the session has one, else its
 * agent's name, as before the names. The Live Activity's rows and the widgets' agents both take it from here.
 */
export function leadingName(shown: Shown, showSessionNames: boolean): string {
  return showSessionNames && shown.sessionName.length > 0 ? shown.sessionName : shown.row.agentName;
}

/**
 * The data time of what the activity or the widgets show (epoch ms): when the oldest summary that has an agent to
 * show was read; with no agent to show anywhere, when the newest summary was read; `now` only when none was read.
 * `readAt` holds each computer's read time, `shown` the computers with an agent to show, `stale` those of them that are
 * named as old by themselves (`staleMachines`): they do not count, so one computer that sleeps makes only its own rows
 * old and pauses only its own approvals.
 *
 * CDXC:Notifications 2026-11-11 FIX: User: "why does it always say Not current? pls fix both". The data time was
 * the oldest read of every enabled computer, and a computer that does not answer (asleep, off, out of reach) keeps
 * its last read time, so one such computer made the Live Activity "Not current" for good, also with Ghostex open and
 * every other computer read 5 s ago. A computer with nothing to show adds no row, so its age says nothing about
 * what is on screen; one that shows an agent makes the content as old as its read, unless its rows say so themselves.
 */
export function dataTimeOf(
  readAt: ReadonlyMap<string, number>,
  shown: ReadonlySet<string>,
  stale: ReadonlySet<string>,
  now: number,
): number {
  let oldestShown: number | null = null;
  let newest: number | null = null;
  for (const [machineId, time] of readAt) {
    newest = newest === null ? time : Math.max(newest, time);
    if (!shown.has(machineId) || stale.has(machineId)) continue;
    oldestShown = oldestShown === null ? time : Math.min(oldestShown, time);
  }
  return oldestShown ?? newest ?? now;
}

/** `content` with one more finished agent without a row, which counts until `until` (epoch ms). */
function withHiddenFinish(content: LiveActivityContentState, until: number): LiveActivityContentState {
  const seconds = Math.ceil((until - Date.parse(content.updatedAt)) / 1000);
  return { ...content, hiddenFinishedUntil: [...(content.hiddenFinishedUntil ?? []), seconds] };
}

/** `content` within `MAX_CONTENT_BYTES`: rows go from the end into `moreCount`. */
function fitContentState(content: LiveActivityContentState): LiveActivityContentState {
  let fitted = content;
  const encoder = new TextEncoder();
  while (fitted.agents.length > 0 && encoder.encode(JSON.stringify(fitted)).length > MAX_CONTENT_BYTES) {
    const dropped = fitted.agents[fitted.agents.length - 1];
    fitted = { ...fitted, agents: fitted.agents.slice(0, -1), moreCount: fitted.moreCount + 1 };
    if (dropped.status === 'finished' && dropped.expiresAt !== undefined)
      fitted = withHiddenFinish(fitted, Date.parse(dropped.expiresAt));
  }
  return fitted;
}

/**
 * Broadcast mode's content, from one built with `cutNames` false: `masked` are its rows with masked names, null when
 * they could not be masked in time (`genericRowNames`). The names are cut and the rows fitted only here, because a mask
 * changes how long a name is, and its dots take three bytes each.
 */
export function maskedContentState(
  content: LiveActivityContentState,
  masked: readonly LiveActivityRow[] | null,
): LiveActivityContentState {
  return fitContentState({ ...content, agents: cutRowNames(masked ?? genericRowNames(content.agents)) });
}

/**
 * The content state at `now` (epoch ms) for every working and waiting agent plus every agent that finished
 * less than 2 minutes ago, over all given computers, without the finished threads of a coordinator
 * (`isFinishedThread`). `counts` hold every working and waiting agent (finished
 * excluded); `statusCounts` every agent session by the set's state as the widgets count, idle and the agents that
 * finished longer ago excluded; `moreCount` the counted ones without a row, including one whose
 * identifiers cannot be routed (outside the id pattern) or, neither approval nor question, whose start the summary does
 * not give: counted, never given a row. A session at rest that has an open question, is still blocked, or failed and is
 * unread has its row and is in `statusCounts`, but not in `counts`. The finished agents come from `memory`, which this
 * call updates with what the summaries show; without one, only the finishes the summaries still show count.
 * `showSessionNames` is the Settings switch (`liveActivitySessionNames`): off, every row leads with its agent's name.
 * `approvals`: the app's own requests (`approvalKey`); an approval row without one carries no request, so its
 * Approve/Deny pause. A computer read longer ago than the stale interval while another one is current is named in
 * `staleComputers` and its rows are `lastKnown` (`staleMachines`).
 */
export function buildContentState(
  sources: readonly ActivitySource[],
  now: number,
  memory: FinishedMemory = new Map(),
  showSessionNames = false,
  computerName: (machineId: string) => string = () => '',
  hideProjectNames = false,
  approvals: ApprovalSource = NO_APPROVALS,
  /**
   * False in Broadcast mode: the rows keep their full names for the mask, and are cut and fitted after it
   * (`maskedContentState`).
   */
  cutNames = true,
): LiveActivityContentState {
  const candidates: Candidate[] = [];
  const counts = { working: 0, waiting: 0 };
  /** The candidates per set state, without the idle ones, as the widgets count. */
  const statusCounts: NonNullable<LiveActivityContentState['statusCounts']> = {};
  /** When each computer's summary was read. */
  const machinesRead = new Map<string, number>();
  /** The computers with an agent to show (a working, waiting or recently finished candidate). */
  const machinesShown = new Set<string>();
  /** The computers with a question or error of a session at rest: while current they do not decide the data time. */
  const machinesResting = new Set<string>();
  /** The computers with a session that waits for its quota. */
  const machinesOnQuota = new Set<string>();
  /** The remembered finishes the summaries still show as unread. */
  const unread = new Set<string>();
  /** The remembered finishes whose sessions are read and still blocked: these have their row and count as an error. */
  const blocked = new Set<string>();
  for (const source of sources) {
    machinesRead.set(source.machineId, source.loadedAt);
    for (const session of source.summary.sessions) {
      const key = `${source.machineId}\n${session.sessionId}`;
      if (isFinishedThread(session, source.summary.capabilities)) {
        // Also when it finished before it became a thread.
        memory.delete(key);
        continue;
      }
      const candidate = candidateFor(
        source.machineId,
        session,
        source.summary.capabilities,
        now,
        source.summary.agents,
      );
      if (candidate?.state === 'finished') {
        memory.set(key, { machineId: source.machineId, candidate });
        unread.add(key);
        // One whose last message needs the user waits from its finish on, so the activity stays as for any other wait.
        if (candidate.status === 'waiting') counts.waiting += 1;
        continue;
      }
      // Working, waiting or in another attention: a finish remembered for this session is over.
      if (candidate !== null || session.activity === 'attention') memory.delete(key);
      if (candidate === null) {
        const resting = boardRowFor(source.machineId, session, source.summary.capabilities, source.summary.agents);
        if (resting?.status !== 'question' && resting?.status !== 'error') continue;
        // Its turn is over, but its question is still open, or it is still blocked or failed and is unread: a row, but
        // not in `counts`, which start and end the activity.
        const finish = memory.get(key)?.candidate;
        if (resting.status === 'question') {
          // A new wait, so a finish remembered for the session is over.
          memory.delete(key);
        } else if (finish !== undefined && now - finish.finishedAt < FINISHED_ROW_MS) {
          // Blocked while its finish is remembered: its one row stands in the finish's place.
          candidates.push({ state: 'waiting', ...resting });
          machinesShown.add(source.machineId);
          blocked.add(key);
          continue;
        }
        candidates.push({ state: 'waiting', ...resting });
        machinesResting.add(source.machineId);
        continue;
      }
      if (candidate.state === 'working') counts.working += 1;
      if (candidate.state === 'waiting') counts.waiting += 1;
      candidates.push(candidate);
      (candidate.status === 'idle' ? machinesOnQuota : machinesShown).add(source.machineId);
    }
  }
  for (const [key, { machineId, candidate }] of memory) {
    if (now - candidate.finishedAt >= FINISHED_ROW_MS) memory.delete(key);
    else if (machinesRead.has(machineId) && !blocked.has(key)) {
      candidates.push(unread.has(key) ? candidate : readFinish(candidate));
      (candidate.status === 'idle' ? machinesOnQuota : machinesShown).add(machineId);
    }
  }
  // One that waits for its quota is idle in the Sessions list: it has no number in the header and no row, and
  // "+N more" stands only for sessions the header counts.
  const counted: Candidate[] = [];
  for (const candidate of candidates) {
    const { status } = candidate;
    if (status === 'idle') continue;
    statusCounts[status] = (statusCounts[status] ?? 0) + 1;
    counted.push(candidate);
  }
  const isOld = (machineId: string): boolean => isOldRead(machinesRead, machineId, now);
  // A computer with nothing but such a session shows nothing. It counts as shown only while all data is current or
  // nothing else is there: an old one would be named without a word on what it has.
  const quotaCounts =
    machinesShown.size + machinesResting.size === 0 ||
    ![...machinesShown, ...machinesResting, ...machinesOnQuota].some(isOld);
  if (quotaCounts) for (const machineId of machinesOnQuota) machinesShown.add(machineId);
  const machinesWithRows = new Set([...machinesShown, ...machinesResting]);
  const stale = staleMachines(machinesRead, machinesWithRows, now, onlyAsks(statusCounts));
  // A session at rest makes current content no older, but content that is old as a whole says its oldest read.
  const machinesTimed = new Set([...machinesShown, ...[...machinesResting].filter(isOld)]);
  const withRow = counted
    .flatMap((candidate) => (candidate.shown === null ? [] : [candidate.shown]))
    .sort(compareShown)
    .slice(0, MAX_ACTIVITY_ROWS);
  const rows = withRow.map((shown): LiveActivityRow => {
    const row: LiveActivityRow = {
      ...shown.row,
      agentName: leadingName(shown, showSessionNames),
      project: hideProjectNames ? '' : shown.row.project,
    };
    const named = machinesWithRows.size > 1 || stale.size > 0;
    const name = named ? truncateName(computerName(row.target.machineId)) : '';
    if (name.length > 0) row.computer = name;
    const entry =
      row.status === 'approval' ? approvals.get(approvalKey(row.target.machineId, row.target.sessionId)) : undefined;
    Object.assign(row, approvalFields(entry));
    if (stale.has(row.target.machineId)) row.lastKnown = true;
    return row;
  });
  const agents = cutNames ? cutRowNames(rows) : rows;
  let content: LiveActivityContentState = {
    updatedAt: new Date(dataTimeOf(machinesRead, machinesTimed, stale, now)).toISOString(),
    counts,
    agents,
    moreCount: counted.length - agents.length,
    statusCounts,
  };
  if (stale.size > 0) {
    content.staleComputers = [...stale].map((machineId) => ({
      name: truncateName(computerName(machineId)),
      readAt: new Date(machinesRead.get(machineId) ?? now).toISOString(),
    }));
  }
  for (const candidate of counted) {
    // One whose last message needs the user counts as waiting and has no such end.
    if (candidate.state !== 'finished' || candidate.status !== 'finished') continue;
    if (candidate.shown !== null && withRow.includes(candidate.shown)) continue;
    content = withHiddenFinish(content, candidate.finishedAt + FINISHED_ROW_MS);
  }
  return cutNames ? fitContentState(content) : content;
}

/** Whether the last summary of `machineId` is older than the stale interval. */
function isOldRead(readAt: ReadonlyMap<string, number>, machineId: string, now: number): boolean {
  return now - (readAt.get(machineId) ?? now) > STALE_AFTER_MS;
}

/** Whether nothing but questions and errors is counted. */
export function onlyAsks(counts: Partial<Record<Exclude<BoardStatus, 'idle'>, number>>): boolean {
  const states = Object.keys(counts);
  return states.length > 0 && states.every((status) => status === 'question' || status === 'error');
}

/**
 * The shown computers whose summary is older than the stale interval while at least one other shown computer is
 * current. When every shown computer is old, the whole content is old (its stale date passes) and none is
 * named alone. `onlyAsking`: only questions and errors are left; then any current computer is enough, also one with
 * nothing to show, so that the question keeps its computer's name and does not look like a broken connection.
 */
export function staleMachines(
  readAt: ReadonlyMap<string, number>,
  shown: ReadonlySet<string>,
  now: number,
  onlyAsking: boolean,
): Set<string> {
  const compared = onlyAsking ? readAt.keys() : shown;
  if ([...compared].every((machineId) => isOldRead(readAt, machineId, now))) return new Set();
  return new Set([...shown].filter((machineId) => isOldRead(readAt, machineId, now)));
}

/**
 * One key per working agent over all given computers: its computer, its session and the start of its current
 * stint (`workingStartedAt`). A key that was not there before is a working stint that began:
 * an agent that starts working, also the same session starting its next turn between two refreshes (a new
 * `workingStartedAt`), and also an agent without a row (behind four rows, in `moreCount`). Not part of the
 * content state: the activity never shows it.
 */
export function workingStints(sources: readonly ActivitySource[], now: number): string[] {
  const stints: string[] = [];
  for (const source of sources) {
    for (const session of source.summary.sessions) {
      if (
        candidateFor(source.machineId, session, source.summary.capabilities, now, source.summary.agents)?.state !==
        'working'
      )
        continue;
      stints.push(`${source.machineId}\n${session.sessionId}\n${session.workingStartedAt}`);
    }
  }
  return stints;
}
