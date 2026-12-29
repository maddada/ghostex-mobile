/**
 * A session wall tile's status badge: the dot its list row shows (`SessionRow`, rules in `sessionStatus.ts`), in the
 * row's colours, plus a word, so colour is not the only carrier (the session wall design). The order is the
 * row's: waiting for approval wins over everything, then a question (an announced open card or counted questions),
 * its pink dot paired behind the working or waiting dot, then the row's activity dot. A folded coordinator shows its stack:
 * the dots of the threads the fold hides plus its own (`shownFoldedStatus`), named by the most urgent in that same
 * order. A session without one has no badge; the tile shows the row's time label instead, as the row does. Free of
 * React Native, so it loads in a plain `bun test`.
 */

import {
  isAwaitingApproval,
  rowActivityIndicator,
  statusStackColors,
  type RowActivityIndicator,
} from '../../components/sessions/sessionStatus';
import type { FoldedStatus } from '../../contract/coordinatorTree';
import { hasQuestion, type GhostexSession, type GhostexSummaryCapabilities } from '../../contract/mobileSummary';
import { WallCopy } from '../../copy';
import { SidebarPalette } from '../../theme/palette';

export type WallBadgeKind = keyof typeof WallCopy.badge;

export type WallBadge = {
  readonly kind: WallBadgeKind;
  readonly label: string;
  /** The dots back to front, as the row's `StatusDotStack` overlaps them. */
  readonly dots: string[];
};

const DOT: Record<NonNullable<RowActivityIndicator>, string> = {
  approval: SidebarPalette.ROW_APPROVAL,
  failed: SidebarPalette.ROW_FAILED,
  working: SidebarPalette.ROW_WORKING,
  attention: SidebarPalette.ROW_ATTENTION,
  backgroundWork: SidebarPalette.ROW_BACKGROUND_WORK,
};

/** A folded stack's word: the most urgent of its dots, in the order of a single session's badge below. */
const FOLDED_ORDER = ['approval', 'question', 'attention', 'working', 'backgroundWork'] as const;

/** The session's own computer capabilities and, when folded, its row's shown status stack. */
export function statusBadge(
  session: GhostexSession,
  capabilities: GhostexSummaryCapabilities,
  foldedStatus?: FoldedStatus,
): WallBadge | null {
  if (foldedStatus !== undefined) {
    const kind = FOLDED_ORDER.find((key) => foldedStatus[key] && !(key === 'attention' && foldedStatus.working));
    if (kind !== undefined) return { kind, label: WallCopy.badge[kind], dots: statusStackColors(foldedStatus) };
  }
  if (session.muted) return null;
  if (isAwaitingApproval(session)) return { kind: 'approval', label: WallCopy.badge.approval, dots: [DOT.approval] };
  if (hasQuestion(session.pendingQuestionCount, capabilities.awaitingAnswer && session.awaitingAnswer)) {
    // The row pairs the question with the working or the waiting dot (`QuestionIndicator`), the pink one in front.
    const paired = session.activity === 'working' || session.activity === 'attention' ? [DOT[session.activity]] : [];
    return { kind: 'question', label: WallCopy.badge.question, dots: [...paired, SidebarPalette.ROW_QUESTION] };
  }
  const indicator = rowActivityIndicator(session);
  if (indicator === null || indicator === 'approval') return null;
  return { kind: indicator, label: WallCopy.badge[indicator], dots: [DOT[indicator]] };
}
