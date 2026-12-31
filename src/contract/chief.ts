/**
 * Chief on the phone: each computer's Ghostex-wide coordinator (server/src/chief/), the session
 * its summary flags `isChief`.
 *
 * CDXC:Chief 2026-12-28 DECISION:
 * User (Q84 "Ghostex AI is always exactly one row" and Q83, 2026-12-24; Q3448 B, 2026-12-28): the list has one Ghostex
 * AI row, with no chevron, no rows under it and none per computer. In the one list of every computer it is the main
 * computer's (settingsSync/primary.ts) while that one is connected with its list read; the other computers' chats are
 * opened from the pill above the chat box (Q3465, `../chat/native/ghostexAiComputers.ts`). Supersedes the "+N" fold of
 * the other computers' rows (Q1745, Q1747, 2026-11-08) and one row per computer (Q5286, Q5287 B, 2026-11-27).
 * CDXC:Chief 2026-11-24 DECISION: Main Hub is always on and can no longer be turned off, so
 * `builtInFeaturesOff` no longer gates Chief of Staff.
 * SEE-ALSO: packages/gx-core/src/sidebar_view/chief.rs (the desktop's rows), components/sessions/ChiefRow.tsx.
 */

import type { GhostexSession, GhostexMobileSummary } from './mobileSummary';

/**
 * The chat's own name on its row, its menus and the Earlier Chats sheet: "Ghostex AI". The one place
 * the phone spells it, as server/src/chief/mod.rs `CHIEF_TITLE` is gxserver's (CDXC:Chief 2026-11-28
 * there: "Ask Ghostex AI" before).
 */
export const CHIEF_LABEL = 'Ghostex AI';
/**
 * Its name inside a sentence: "Ghostex AI" too since CDXC:Chief 2026-11-28 (server/src/chief/mod.rs).
 */
export const CHIEF_NAME = 'Ghostex AI';

/**
 * Whether the computer's Ghostex AI keeps its chat when its agent changes (`ghostex chief status`): the phone then asks
 * only while the agent works. An older computer starts a new chat, which asks first.
 */
export function chiefChangesAgentInPlace(json: Record<string, unknown> | null): boolean {
  return json?.changesAgentInPlace === true;
}

/** Why `ghostex chief set-agent --ask` did not change the agent yet, or null when it did. */
export function chiefSetAgentAsks(json: Record<string, unknown> | null): 'working' | 'newChat' | null {
  if (json?.status !== 'asks') return null;
  return json.reason === 'agentNeedsNewChat' ? 'newChat' : 'working';
}

/** The question while Ghostex AI's agent works. */
export const CHIEF_WORKING_TITLE = `${CHIEF_NAME} is still working`;
export const CHIEF_WORKING_BODY =
  'Changing its agent stops it. Anything it was in the middle of stays unfinished.';
export const CHIEF_WORKING_CONFIRM = 'Stop and switch';

/** The new agent has to start before the computer answers. */
export const CHIEF_SET_AGENT_TIMEOUT_MS = 100_000;

/** What a Change Agent that takes a new chat asks first, from its row and from its chat's model picker. */
export const CHIEF_CHANGE_AGENT_TITLE = `Move ${CHIEF_NAME} to another agent?`;
export const CHIEF_CHANGE_AGENT_BODY = `A new chat starts on that agent. This chat stays under ${CHIEF_NAME} as an earlier chat, and its goal, memory and threads carry over.`;

/**
 * The home project's name on its header and menu: "Ghostex AI".
 *
 * CDXC:Chief 2026-11-27 DECISION:
 * User (Q5286): rename Main Hub to Ghostex AI everywhere the user sees it. Chats without a project moved to No project
 * (Q5260 C).
 */
export const HOME_LABEL = 'Ghostex AI';

/**
 * The No project group's heading in the lists.
 *
 * CDXC:Projects 2026-12-28 DECISION:
 * User (Q3449 "Chats", with the note 'remove "without a project" show it when hovering on General'): the group reads "Chats" with no hint beside it. A phone has no hover, so a screen reader alone hears `CHATS_SPOKEN_LABEL`. The switch in a new chat and the setting "No project chats start in" still say No project.
 */
export const CHATS_LABEL = 'Chats';
export const CHATS_SPOKEN_LABEL = 'Chats without a project';

/**
 * What Main Hub is, said where the desktop shows its hover card (apps/desktop/src/app/native_sidebar/chief_row_view.rs
 * `main_hub_tooltip_lines`): at the top of its long-press menu and its first-open picker, since a phone has no hover.
 *
 * CDXC:Chief 2026-11-08 SEE-ALSO: the Q1931 DECISION on `main_hub_tooltip_content` in that file.
 */
export const MAIN_HUB_EXPLANATION = [
  'The agent that sees and steers every Ghostex agent on this computer, and talks to Ghostex AI on your other computers. Their chats are under Earlier Chats.',
  'Autopilot has its own list, next to your Spaces or in the menu at the top. Chats, terminals and coordinators started without a project are under Chats.',
] as const;

/** The one dot a Chief's row draws, in the session card's order. */
export function chiefCounts(session: GhostexSession) {
  const approval = session.awaitingApproval;
  const question = !approval && (session.pendingQuestionCount > 0 || session.awaitingAnswer);
  const working = !approval && !question && session.activity === 'working';
  const attention = !approval && !question && session.activity === 'attention';
  const background = !approval && !question && !working && !attention && session.backgroundWorkDetectedAt.length > 0;
  return {
    approvalCount: approval ? 1 : 0,
    questionCount: question ? 1 : 0,
    workingCount: working ? 1 : 0,
    attentionCount: attention ? 1 : 0,
    backgroundWorkCount: background ? 1 : 0,
  };
}

export function chiefHasDot(counts: ReturnType<typeof chiefCounts>): boolean {
  return Object.values(counts).some((count) => count > 0);
}

/**
 * Whether the computer has a home project (server/src/chief/home.rs): then its Ghostex AI row leads the project list,
 * instead of standing under the Spaces tabs.
 */
export function hasHomeProject(summary: Pick<GhostexMobileSummary, 'projects'> | null | undefined): boolean {
  return homeProjectIdIn(summary) !== null;
}

/** The computer's home project id (Main Hub, server/src/chief/home.rs), or `null` when absent. */
export function homeProjectIdIn(summary: Pick<GhostexMobileSummary, 'projects'> | null | undefined): string | null {
  const id = summary?.projects.find((project) => project.isHome === true)?.projectId?.trim() ?? '';
  return id.length > 0 ? id : null;
}

/**
 * Where a new chat with no project starts on a computer: its No project project (`isNoProject`), else its home
 * project on a computer from before No project (gxserver then starts it in the home folder as before).
 */
export function noProjectIdIn(summary: Pick<GhostexMobileSummary, 'projects'> | null | undefined): string | null {
  const id = summary?.projects.find((project) => project.isNoProject === true)?.projectId?.trim() ?? '';
  return id.length > 0 ? id : homeProjectIdIn(summary);
}

/** The computer's Chief session, if it has one. */
export function chiefSessionIn(
  summary: Pick<GhostexMobileSummary, 'sessions'> | null | undefined,
): GhostexSession | null {
  return summary?.sessions.find((session) => session.isChief) ?? null;
}

export type ChiefRowModel = {
  machineId: string;
  machineLabel: string;
  /** `null` before its first open: the row asks which agent runs it. */
  session: GhostexSession | null;
};

/**
 * The computer the one Ghostex AI row stands for: the main computer while it can be used, else the one the list is drawn
 * for, else (while that one has no Ghostex AI chat) the first other one that has.
 */
export function chiefComputer(pick: {
  main: string | null;
  lead: string;
  /** The computers with a Ghostex AI chat, in list order. */
  withChat: readonly string[];
}): string {
  if (pick.main !== null) return pick.main;
  return pick.withChat.includes(pick.lead) ? pick.lead : (pick.withChat[0] ?? pick.lead);
}

/** The one row outside the project list: a computer without a home project, and Gx Air. `null` before the list is read. */
export function chiefRowOf(
  machines: readonly { id: string; label: string; summary: GhostexMobileSummary | null; connected: boolean }[],
  leadId: string,
  mainId: string | null,
): ChiefRowModel | null {
  const lead = machines.find((machine) => machine.id === leadId);
  if (lead === undefined || lead.summary === null) return null;
  const main = lead.summary.separateByMachine === true ? undefined : machines.find((machine) => machine.id === mainId);
  const row = main !== undefined && main.connected && main.summary !== null ? main : lead;
  return { machineId: row.id, machineLabel: row.label, session: chiefSessionIn(row.summary) };
}

/**
 * The agent Chief of Staff's first open starts on (`defaultAgentId` of `ghostex chief status`: the computer's
 * default agent, server/src/chief/model.rs). `null` from a computer whose Ghostex predates it, which keeps the
 * agent question.
 */
export function parseChiefDefaultAgent(json: unknown): string | null {
  const root = typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : {};
  return typeof root.defaultAgentId === 'string' && root.defaultAgentId.length > 0 ? root.defaultAgentId : null;
}

/** `ghostex chief status --json`: the agents Chief can run on, and the model family each belongs to. */
export function parseChiefAgents(json: unknown): { agentId: string; name: string; family: string | null }[] {
  const root = typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : {};
  const agents = Array.isArray(root.agents) ? root.agents : [];
  return agents.flatMap((agent) => {
    if (typeof agent !== 'object' || agent === null) return [];
    const row = agent as Record<string, unknown>;
    const agentId = typeof row.agentId === 'string' ? row.agentId : '';
    const name = typeof row.name === 'string' && row.name.length > 0 ? row.name : agentId;
    const family = typeof row.family === 'string' && row.family.length > 0 ? row.family : null;
    return agentId.length === 0 ? [] : [{ agentId, name, family }];
  });
}

/** An agent a GBot can run on, from `ghostex chief status --json`. */
export type GbotAgentChoice = {
  agentId: string;
  name: string;
  family: string | null;
  /** False when the computer can't find its CLI; such an agent is offered only as the GBot's own. */
  installed: boolean;
  /**
   * Whether Ghostex has a switch that stops this agent asking, so Full permissions does what it says
   * (server/src/chief/endpoint.rs). `null` from a computer whose Ghostex predates the field.
   */
  skipsAsking: boolean | null;
};

/**
 * `ghostex chief status --json`: the agents a GBot can run on. `gbotAgents` lists every agent turned on (CDXC:GBots
 * 2026-11-30 in server/src/gbots/session.rs, "allow all please"); a computer whose Ghostex predates it answers only
 * `agents`, Chief of Staff's list, which was the GBots' list there.
 */
export function parseGbotAgents(json: unknown): GbotAgentChoice[] {
  const root = typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : {};
  const rows = Array.isArray(root.gbotAgents) ? root.gbotAgents : Array.isArray(root.agents) ? root.agents : [];
  return rows.flatMap((agent) => {
    if (typeof agent !== 'object' || agent === null) return [];
    const row = agent as Record<string, unknown>;
    const agentId = typeof row.agentId === 'string' ? row.agentId : '';
    const name = typeof row.name === 'string' && row.name.length > 0 ? row.name : agentId;
    const family = typeof row.family === 'string' && row.family.length > 0 ? row.family : null;
    const installed = row.installed !== false;
    const skipsAsking = typeof row.skipsAsking === 'boolean' ? row.skipsAsking : null;
    return agentId.length === 0 ? [] : [{ agentId, name, family, installed, skipsAsking }];
  });
}

/** One past Ghostex AI chat from `ghostex chief status --json` (`pastChats`, server/src/chief/session.rs `past_chats`). */
export type ChiefEarlierChat = {
  projectId: string;
  sessionId: string;
  title: string;
  /** ISO timestamp from `lastActiveAt` (or `createdAt` on the server); `null` when absent. */
  lastActiveAt: string | null;
  /** It is restored to open it. */
  closed: boolean;
};

/** `ghostex chief status --json`: Ghostex AI's past chats, newest first; an older computer names only the open ones. */
export function parseChiefEarlierChats(json: unknown): ChiefEarlierChat[] {
  const root = typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : {};
  const past = root.pastChats ?? root.earlierChats;
  const chats = Array.isArray(past) ? past : [];
  const parsed = chats.flatMap((entry): ChiefEarlierChat[] => {
    if (typeof entry !== 'object' || entry === null) return [];
    const row = entry as Record<string, unknown>;
    const projectId = typeof row.projectId === 'string' ? row.projectId.trim() : '';
    const sessionId = typeof row.sessionId === 'string' ? row.sessionId.trim() : '';
    if (projectId.length === 0 || sessionId.length === 0) return [];
    const title = typeof row.title === 'string' && row.title.trim().length > 0 ? row.title.trim() : CHIEF_LABEL;
    const lastActiveAt =
      typeof row.lastActiveAt === 'string' && row.lastActiveAt.trim().length > 0 ? row.lastActiveAt.trim() : null;
    return [{ projectId, sessionId, title, lastActiveAt, closed: row.closed === true }];
  });
  return parsed.sort((left, right) => (right.lastActiveAt ?? '').localeCompare(left.lastActiveAt ?? ''));
}

/** A row of Earlier Chats. */
export type ChiefEarlierRow = {
  machineId: string;
  /** Another computer's name; `null` on the computer whose row opened the list. */
  machineLabel: string | null;
  chat: ChiefEarlierChat;
};

/**
 * Earlier Chats: every computer's past Ghostex AI chats in one list, newest first (Q3465: "in history we show all past ones from all sessinos"). Each
 * computer's list as the phone holds it already names them; what the computer answers (`answered`) comes on top, so one
 * that can't answer leaves the rest standing.
 */
export function earlierChiefRows(
  rowMachineId: string,
  computers: readonly { id: string; label: string; summary: Pick<GhostexMobileSummary, 'sessions'> | null }[],
  answered: Readonly<Record<string, readonly ChiefEarlierChat[]>>,
): ChiefEarlierRow[] {
  const earlier: ChiefEarlierRow[] = [];
  const newestFirst = (left: ChiefEarlierRow, right: ChiefEarlierRow): number =>
    (right.chat.lastActiveAt ?? '').localeCompare(left.chat.lastActiveAt ?? '');
  for (const { id, label, summary } of computers) {
    const machineLabel = id === rowMachineId ? null : label;
    const now = chiefSessionIn(summary);
    const chats = new Map<string, ChiefEarlierChat>();
    for (const session of summary?.sessions ?? []) {
      if (session.chiefEarlier === true) chats.set(session.sessionId, chatOf(session));
    }
    for (const chat of answered[id] ?? []) chats.set(chat.sessionId, chat);
    if (now !== null) chats.delete(now.sessionId);
    for (const chat of chats.values()) earlier.push({ machineId: id, machineLabel, chat });
  }
  return earlier.sort(newestFirst);
}

function chatOf(session: GhostexSession): ChiefEarlierChat {
  const at = session.lastActiveAt || session.lastInteractionAt || session.createdAt;
  return {
    projectId: session.projectId,
    sessionId: session.sessionId,
    title: session.displayTitle.length > 0 ? session.displayTitle : CHIEF_LABEL,
    lastActiveAt: at.length > 0 ? at : null,
    closed: false,
  };
}

/** An earlier chat's timestamp in the phone's local time ("22 Nov, 10:58", or with the year when older). */
export function formatChiefEarlierChatDate(iso: string | null, nowMs = Date.now()): string {
  if (iso === null || iso.length === 0) return '';
  const time = new Date(iso);
  if (Number.isNaN(time.getTime())) return '';
  const sameYear = time.getFullYear() === new Date(nowMs).getFullYear();
  const day = time.toLocaleDateString(
    undefined,
    sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' },
  );
  const clock = time.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day}, ${clock}`;
}
