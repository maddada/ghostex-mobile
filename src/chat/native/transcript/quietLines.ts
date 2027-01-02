/**
 * Quiet View's lines as the rows read them (gx-chat-core `transcript/quiet_view.rs`, desktop
 * `native_chat/quiet_view.rs` `QuietLines`): which line each row belongs to, which reply a line of
 * work item lines follows, the work item lines the lines hold and the answers cards drawn shut.
 * No React here, so the transcript's context can read it too; `quietView.tsx` draws them.
 */

import type {
  ChatDocument,
  CompletedWorkItem,
  GroupedWorkItem,
  ProjectedMessage,
  QuietAnswers,
  QuietBubble,
  QuietStretch,
  QuietTurnTail,
  TranscriptItem,
} from '../../rust/document';
import type { WorkCardIndex } from '../cards/WorkCards';
import { arr, obj, str, type JsonRecord } from './json';

export type QuietLines = {
  /** The line each row belongs to, by row index. */
  rows: ReadonlyMap<number, QuietStretch>;
  /** The line of work item lines drawn after a reply's row, by row index. */
  after: ReadonlyMap<number, QuietStretch>;
  /** The work item lines the lines hold, which the replies no longer draw. */
  cards: ReadonlySet<string>;
  /** The answers cards drawn shut as a line of their own, by row id (`<turn id>#questions` for a turn's answered questions). */
  answers: ReadonlyMap<string, QuietAnswers>;
  /** The heading over the first row of each day, in a coordinator's chat, by row index. */
  days: ReadonlyMap<number, string>;
  /** The bubbles right after another one, by message id. */
  bubbles: ReadonlyMap<string, QuietBubble>;
  /** The same by the row of the bubble above, for those in another row than that one. */
  bubblesBelow: ReadonlyMap<number, QuietBubble>;
  /** The running line's key while nothing in the chat follows it: shut, it carries the agent's status (desktop `running_line_at_end`). */
  runningAtEnd: string | null;
  /** The document's work item cards, for the lines that hold some. */
  workCards: readonly JsonRecord[];
};

/** The document's lines, or `null` when Quiet View draws nothing in it. */
export function quietLinesOf(document: ChatDocument | null): QuietLines | null {
  const quiet = obj(document?.quietView);
  if (quiet === null) return null;
  const stretches = arr(quiet.stretches)
    .map(obj)
    .filter((line): line is JsonRecord => line !== null && typeof line.key === 'string')
    .map((line) => line as unknown as QuietStretch);
  const answers = arr(quiet.answers)
    .map(obj)
    .filter((card): card is JsonRecord => card !== null && typeof card.id === 'string')
    .map((card) => card as unknown as QuietAnswers);
  const days = new Map<number, string>();
  for (const day of arr(quiet.days).map(obj)) {
    if (day !== null && typeof day.row === 'number') days.set(day.row, str(day, 'text'));
  }
  const bubbles = arr(quiet.bubbles)
    .map(obj)
    .filter((bubble): bubble is JsonRecord => bubble !== null && typeof bubble.id === 'string')
    .map((bubble) => bubble as unknown as QuietBubble);
  if (stretches.length === 0 && answers.length === 0 && days.size === 0 && bubbles.length === 0) return null;
  const rows = new Map<number, QuietStretch>();
  const after = new Map<number, QuietStretch>();
  const cards = new Set<string>();
  for (const line of stretches) {
    for (let row = line.start; row < line.end; row += 1) rows.set(row, line);
    if (typeof line.after === 'number') after.set(line.after, line);
    for (const key of line.cards ?? []) cards.add(key);
  }
  return {
    rows,
    after,
    cards,
    answers: new Map(answers.map((card) => [card.id, card])),
    days,
    bubbles: new Map(bubbles.map((bubble) => [bubble.id, bubble])),
    bubblesBelow: new Map(bubbles.filter((bubble) => bubble.row !== bubble.above).map((bubble) => [bubble.above, bubble])),
    runningAtEnd: null,
    workCards: arr(document?.workCards)
      .map(obj)
      .filter((card): card is JsonRecord => card !== null),
  };
}

/** Whether `line` draws nothing for row `index` (`useQuietRow`). */
export function hiddenByLine(line: QuietStretch, index: number, open: boolean): boolean {
  return !open && (index !== line.start || line.hidden === true) && tailAt(line, index) === null;
}

/** The agent works (or a live activity runs) and has words for it (desktop `status_shown`). */
export function statusShown(document: ChatDocument | null): boolean {
  const card = document?.workingCard;
  if (card === undefined || card.visible !== true || card.label === null) return false;
  return card.working === true || card.labelKind === 'activity';
}

/**
 * `lines` with the running line that ends the chat, if one does; `rowsEnd` is the index after the
 * chat's last row. Apart from `quietLinesOf`, which every message reads: only the list needs this.
 */
export function withRunningEnd(lines: QuietLines | null, document: ChatDocument, rowsEnd: number): QuietLines | null {
  if (lines === null || !statusShown(document) || document.workingCard?.labelKind === 'activity') return lines;
  const line = lines.rows.get(rowsEnd - 1);
  if (line?.running !== true || line.hidden === true || line.tail !== undefined) return lines;
  return { ...lines, runningAtEnd: line.key };
}

/** `index` without the reply-anchored work item lines a quiet line holds (desktop `quiet_holds_card`). */
export function withoutHeldCards(index: WorkCardIndex, document: ChatDocument | null): WorkCardIndex {
  const lines = quietLinesOf(document);
  if (lines === null || lines.cards.size === 0) return index;
  const byAnchor: WorkCardIndex['byAnchor'] = {};
  for (const [anchor, cards] of Object.entries(index.byAnchor)) {
    const kept = cards.filter((card) => !lines.cards.has(str(card, 'key')));
    if (kept.length > 0) byAnchor[anchor] = kept;
  }
  return { ...index, byAnchor };
}

/** What of `row` stays in view while `line` is shut (gx-chat-core `QuietStretch::tail_at`). */
export function tailAt(line: QuietStretch, row: number): NonNullable<QuietStretch['tail']> | null {
  if (line.tail?.row === row) return line.tail;
  return line.kept?.find((kept) => kept.row === row) ?? null;
}

/** The work item cards `line` holds. */
export function lineCards(lines: QuietLines, line: QuietStretch): JsonRecord[] {
  const held = line.cards ?? [];
  if (held.length === 0) return [];
  return lines.workCards.filter((card) => held.includes(str(card, 'key')));
}

type TurnParts = {
  artifacts: ProjectedMessage[];
  questions: unknown[];
  plans?: unknown[];
  workflows?: unknown[];
  sentMessages?: unknown[];
  final?: ProjectedMessage;
};

/** Whether a workflow card id is an Antigravity helpers card's (the core's `HELPERS_CARD_PREFIX`). */
const isHelpersCard = (id: unknown) => typeof id === 'string' && id.startsWith('antigravity-helpers-');

/** What one turn keeps in view after its line. */
export type KeptTurn = {
  /** The turn's id: the `completed-work` row's, or the merged turn's. */
  id: string;
  artifacts: ProjectedMessage[];
  questions: unknown[];
  plans: unknown[];
  sent: unknown[];
  reply: ProjectedMessage | null;
  /** The ids of its Antigravity helpers cards, which stay in view (the core's `helpers`). */
  helpers: string[];
};

function turnsOf(item: TranscriptItem): { id: string; parts: TurnParts }[] {
  if (item.kind === 'completed-work') {
    const work = item as CompletedWorkItem;
    return [{ id: work.id, parts: work }];
  }
  if (item.kind === 'grouped-work') {
    return (item as GroupedWorkItem).turns.map((turn) => ({ id: turn.id, parts: turn as unknown as TurnParts }));
  }
  return [];
}

/** `item` without what of it stays in view after its line (desktop `fold_part`). */
export function foldPart(item: TranscriptItem, tail: { turns: QuietTurnTail[] }): TranscriptItem {
  const trim = (parts: TurnParts, turn: QuietTurnTail): TurnParts => {
    const keptIds = new Set(turn.artifacts ?? []);
    const sends = new Set(turn.sends ?? []);
    // `final` is always written, so merging this over the row drops a reply that stays in view.
    return {
      artifacts: parts.artifacts.filter((row) => !keptIds.has(row.id)),
      questions: turn.questions === true ? [] : parts.questions,
      plans: turn.plans === true ? [] : arr(parts.plans),
      workflows:
        turn.helpers === true ? arr(parts.workflows).filter((id) => !isHelpersCard(id)) : arr(parts.workflows),
      sentMessages: arr(parts.sentMessages).filter((_, at) => !sends.has(at)),
      final: turn.reply === true ? undefined : parts.final,
    };
  };
  if (item.kind === 'completed-work') {
    let work = item as CompletedWorkItem;
    for (const turn of tail.turns) work = { ...work, ...trim(work, turn) } as CompletedWorkItem;
    return work as unknown as TranscriptItem;
  }
  if (item.kind === 'grouped-work') {
    const grouped = item as GroupedWorkItem;
    const turns = grouped.turns.slice();
    for (const turn of tail.turns) {
      const at = turns[turn.turn];
      if (at !== undefined) turns[turn.turn] = { ...at, ...trim(at as unknown as TurnParts, turn) } as typeof at;
    }
    return { ...grouped, turns } as unknown as TranscriptItem;
  }
  return item;
}

/** What each turn of `item` keeps in view after its line (desktop `kept_parts`). */
export function keptParts(item: TranscriptItem, tail: { turns: QuietTurnTail[] }): KeptTurn[] {
  const turns = turnsOf(item);
  const single = item.kind === 'completed-work';
  const kept: KeptTurn[] = [];
  for (const turn of tail.turns) {
    const found = single ? turns[0] : turns[turn.turn];
    if (found === undefined) continue;
    const { id, parts } = found;
    const keptIds = new Set(turn.artifacts ?? []);
    const sent = arr(parts.sentMessages);
    kept.push({
      id,
      artifacts: parts.artifacts.filter((row) => keptIds.has(row.id)),
      questions: turn.questions === true ? parts.questions : [],
      plans: turn.plans === true ? arr(parts.plans) : [],
      sent: (turn.sends ?? []).map((at) => sent[at]).filter((card) => card !== undefined),
      reply: turn.reply === true && parts.final !== undefined ? parts.final : null,
      helpers: turn.helpers === true ? (arr(parts.workflows).filter(isHelpersCard) as string[]) : [],
    });
  }
  return kept;
}

/**
 * Names what the core has folded in the transcript: the Summary view's shut replies and the open
 * working sections. It changes when rows fold or open together (`readerPlace.ts`), not while text streams.
 */
export function foldsKeyOf(document: ChatDocument | null): string {
  const folds = obj(document?.replyFolds);
  const shut = folds === null ? 'none' : arr(folds.replies).join(',');
  const open = arr(obj(document?.quietView)?.stretches)
    .map(obj)
    .filter((line) => line !== null && line.open === true)
    .map((line) => str(line, 'key'));
  return `${shut}|${open.join(',')}`;
}
