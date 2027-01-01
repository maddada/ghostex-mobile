import { hasQuestion, type GhostexMobileSummary, type GhostexSession, type GhostexSummaryCapabilities } from './mobileSummary';

/** What a main session's hidden side chats wait on (gx-core sidebar_view/rows.rs `SideChatNeeds`). */
export type SideChatNeeds = {
  questions: number;
  awaitingAnswer: boolean;
  approval: boolean;
  sinceMs: number;
  /** The bell names these side chats, the persistent notification names their parent. */
  waitingIds: string[];
};

/**
 * The questions and approvals each main session's side chats wait on, by `<projectId>\n<sessionId>` of the main
 * session (gx-core rows.rs `side_chat_needs`). A side chat is not a row of the list, so its main session's row counts
 * them as its own, as the desktop's row does (CDXC:SideChats 2026-11-02 there).
 */
export function sideChatNeedsOf(
  sessions: readonly GhostexSession[],
  capabilities: GhostexSummaryCapabilities,
): Map<string, SideChatNeeds> {
  const needs = new Map<string, SideChatNeeds>();
  for (const session of sessions) {
    if (!session.sideChatParentSessionId) continue;
    const question = hasQuestion(session.pendingQuestionCount, capabilities.awaitingAnswer && session.awaitingAnswer);
    if (!question && session.awaitingApproval !== true) continue;
    const key = `${session.projectId ?? ''}\n${session.sideChatParentSessionId}`;
    const entry: SideChatNeeds = needs.get(key) ?? {
      questions: 0, awaitingAnswer: false, approval: false, sinceMs: 0, waitingIds: [],
    };
    entry.waitingIds.push(session.sessionId);
    entry.questions += session.pendingQuestionCount;
    entry.awaitingAnswer ||= session.awaitingAnswer;
    entry.approval ||= session.awaitingApproval === true;
    entry.sinceMs = Math.max(
      entry.sinceMs,
      Date.parse(session.attentionEnteredAt) || 0,
      Date.parse(session.lastUserMessageAt ?? '') || 0,
      Date.parse(session.lastInteractionAt) || 0,
    );
    needs.set(key, entry);
  }
  return needs;
}

/**
 * Apply the dots before filtering by tag or merging computers, while each parent still has its own project id.
 * The original sessions stay in the inventory for opening a side chat and answering its request.
 */
export function projectListSummary(summary: GhostexMobileSummary): GhostexMobileSummary {
  if (!summary.sessions.some((session) => session.sideChatParentSessionId)) return summary;
  const needs = sideChatNeedsOf(summary.sessions, summary.capabilities);
  const sessions: GhostexSession[] = [];
  for (const session of summary.sessions) {
    if (session.sideChatParentSessionId) continue;
    const side = needs.get(`${session.projectId}\n${session.sessionId}`);
    sessions.push(side === undefined ? session : {
      ...session,
      awaitingApproval: session.awaitingApproval || side.approval,
      awaitingAnswer: session.awaitingAnswer || side.awaitingAnswer,
      pendingQuestionCount: session.pendingQuestionCount + side.questions,
    });
  }
  return { ...summary, sessions };
}
