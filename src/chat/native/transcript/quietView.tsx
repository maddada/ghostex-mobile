/**
 * Quiet View on the phone: a chat that reads as the conversation. The core names, by row, what
 * each quiet line holds (`document.quietView.stretches`, gx-chat-core `transcript/quiet_view.rs`,
 * where the user's decision is); this draws the line in the first row's place, nothing for the
 * other rows while it is shut, and, opened, every row as the full view draws it on a rail under
 * the line. What stays in view of the row that ends a line (its reply, pages, answers and messages
 * that were not sent) is drawn after it, open or shut. An answers card is its own shut line. Port of
 * desktop `native_chat/quiet_view.rs`; the lines are drawn as Agent work Reduced's quiet lines are
 * (`quietWork.tsx`).
 *
 * CDXC:SessionChat 2026-11-11 WHY:
 * The open state of a line lives in the chat's disclosure store under the line's key, so every
 * row of one line reads the same state and Find sees which lines are open, as it does for every
 * other fold.
 */

import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { Json, ProjectedMessage, QuietAnswers, QuietStretch, TranscriptItem } from '../../rust/document';
import { QuestionExchangeCards } from '../cards';
import { WorkCardStack } from '../cards/WorkCards';
import { StatusMark } from '../cards/WorkingCard';
import { SentAgentMessageCards } from './AgentMessageCards';
import { useBubbleGapInside } from './closeBubbles';
import { useNativeChatUi, useTranscriptEnv } from './context';
import { DisclosureBody, FoldPlaceProvider } from './Disclosure';
import { Glyph } from './icons';
import { MessageRow } from './MessageRow';
import { PlanCards } from './PlanCard';
import { WorkflowCards } from './WorkflowCard';
import { foldPart, hiddenByLine, keptParts, lineCards, tailAt } from './quietLines';
import { sameItems, useQuietLines } from './quietLinesSource';
import { QuietTurnContext } from './quietTurn';
import { QuietLine, quietDim, type QuietSegment } from './quietWork';
import { SINGLE_LINE_CARD } from './singleLineCard';
import { RAIL_ROW_GAP, useRowGap } from './messageSpacing';
import { AnswersUnderQuietLine } from './PageAnswersCard';
import { AnswersUnsend } from './UnsendControls';
import { FoldInside, useDisclosure } from './state';
import { BoxedToolCards, InWorkingLine } from './ToolCard';
import { TranscriptItemView } from './TranscriptItemRow';
import { chatTextSheet } from './chatText';

/** The space between a shut line and the reply that ends it (desktop `LINE_TO_REPLY`). */
export const LINE_TO_REPLY = 8;
const HIDE_FILES = { inWorkFold: false, hideFileChanges: true };

/** Where row `index` stands among the lines, with each line's open state. */
export type QuietRowState = {
  line: QuietStretch | null;
  open: boolean;
  toggle(): void;
  after: QuietStretch | null;
  afterOpen: boolean;
  afterToggle(): void;
  /** A shut line draws nothing for this row. */
  hidden: boolean;
  /** The space the row ends with instead of the row gap, or `null` for the row gap. */
  bottom: number | null;
};

/** Row `index`'s place among the lines, or `null` for a row they leave alone. */
export function useQuietRow(index: number): QuietRowState | null {
  const line = useQuietLines((lines) => lines?.rows.get(index) ?? null);
  const after = useQuietLines((lines) => lines?.after.get(index) ?? null);
  const { disclosures } = useNativeChatUi();
  const [openRaw, toggle] = useDisclosure(disclosures, line?.key ?? '', line?.open === true);
  // A line with nothing inside stays shut whatever was pressed before (`QuietStretch.empty`).
  const open = openRaw && line?.empty !== true;
  const [afterOpen, afterToggle] = useDisclosure(disclosures, after?.key ?? '', after?.open === true);
  if (line === null && after === null) return null;
  let hidden = false;
  let bottom: number | null = null;
  if (line !== null) {
    const tailRow = line.tail?.row;
    const stays = tailAt(line, index) !== null;
    if (open) {
      // The rail runs on through the row gap to the next row of the line (`QuietRow`).
      if (!stays && index + 1 < line.end) bottom = 0;
    } else if (hiddenByLine(line, index, open)) {
      hidden = true;
    } else if (index === line.start && tailRow !== undefined && tailRow > index) {
      bottom = LINE_TO_REPLY;
    }
  }
  return { line, open, toggle, after, afterOpen, afterToggle, hidden, bottom };
}

/** The heading over row `index` when it is the first of its day (a coordinator's chat). */
export function DayHeading({ index, gap }: { index: number; gap: number }) {
  const { theme } = useTranscriptEnv();
  const day = useQuietLines((lines) => lines?.days.get(index));
  if (day === undefined) return null;
  return <Text style={[styles.day, { color: theme.muted, marginBottom: gap }]}>{day}</Text>;
}

/** A transcript item, with an answers card drawn shut as its own line under Quiet View. */
export function QuietItem({ item }: { item: TranscriptItem }) {
  const message = item.kind === 'message' ? (item as { message: ProjectedMessage }).message : null;
  const card = useQuietLines((lines) => (message !== null ? lines?.answers.get(message.id) : undefined));
  if (message === null || card === undefined) return <TranscriptItemView item={item} />;
  return (
    <AnswersLine card={card}>
      <MessageRow message={message} />
    </AnswersLine>
  );
}

/** Row `index` under Quiet View: the line, the row on its rail when open, and what stays in view. */
export function QuietRow({
  item,
  index,
  state,
  rowGap,
}: {
  item: TranscriptItem;
  index: number;
  state: QuietRowState;
  rowGap: number;
}) {
  const { disclosures } = useNativeChatUi();
  const { dispatch } = useTranscriptEnv();
  const parts: { node: ReactNode; gap: number }[] = [];
  const { line, open } = state;
  const held = useQuietLines(
    (lines) => (lines !== null && open && line !== null && index === line.start ? lineCards(lines, line) : []),
    sameItems,
  );
  const heldAfter = useQuietLines(
    (lines) => (lines !== null && state.afterOpen && state.after !== null ? lineCards(lines, state.after) : []),
    sameItems,
  );
  if (line === null) {
    parts.push({ node: <QuietItem item={item} />, gap: 0 });
  } else {
    if (index === line.start) {
      // Opening the line reads back the rows of the turns it draws straight on its rail (or a
      // deferred turn card `openInner` opens) and opens its last collapsible inner group on that
      // expanding click (gx-chat-core `QuietStretch::loads`, `QuietStretch::open_inner`).
      const onPress = () => {
        if (!open) {
          for (const load of line.loads ?? []) dispatch({ type: 'loadWork', id: load.id, work: load.work as never });
        }
        // The line closes what it held while last open, then opens its last inner group (`closeInside`).
        state.toggle();
        if (!open && line.openInner) disclosures.open(line.openInner);
      };
      parts.push({ node: <StretchLine line={line} open={open} onPress={onPress} />, gap: 0 });
    }
    const turnLook = (line.turns ?? []).find((look) => look.row === index) ?? null;
    const kept = tailAt(line, index);
    // A bubble the line goes on past is a row of its own, off the rail (desktop `quiet_row_content`).
    const bubble = kept !== null && kept.turns.length === 0;
    const tail = bubble ? null : kept;
    if (bubble) parts.push({ node: <QuietItem item={item} />, gap: parts.length === 0 ? 0 : rowGap });
    if (open && !bubble) {
      const continues = tail === null && index + 1 < line.end;
      parts.push({
        node: (
          <DisclosureBody onCollapse={state.toggle} label="Collapse" rail="work">
            <FoldInside foldKey={line.key}>
              {held.length > 0 ? <WorkCardStack cards={held} dispatch={dispatch} gap={RAIL_ROW_GAP} /> : null}
              {/* Its tool calls are cards, as its "Message to …" cards are (`ToolCard.tsx`). */}
              <BoxedToolCards.Provider value>
                <InWorkingLine.Provider value={line.running === true}>
                  <QuietTurnContext.Provider value={turnLook}>
                    <QuietItem item={tail !== null ? foldPart(item, tail) : item} />
                  </QuietTurnContext.Provider>
                </InWorkingLine.Provider>
              </BoxedToolCards.Provider>
              {/* The rail runs on through the body's own 8px gap to the line's next row, the same
                space as between the rows' parts (`RAIL_ROW_GAP` in the desktop's quiet_view.rs). */}
            </FoldInside>
            {continues ? <View /> : null}
          </DisclosureBody>
        ),
        gap: index === line.start ? 4 : 0,
      });
    }
    if (tail !== null) {
      const gap = parts.length === 0 ? 0 : open ? rowGap : LINE_TO_REPLY;
      parts.push({ node: <KeptTail item={item} tail={tail} />, gap });
    }
  }
  if (state.after !== null && state.after.hidden !== true) {
    parts.push({
      node: <StretchLine line={state.after} open={state.afterOpen} onPress={state.afterToggle} />,
      gap: LINE_TO_REPLY,
    });
    if (heldAfter.length > 0) {
      parts.push({
        node: (
          <DisclosureBody onCollapse={state.afterToggle} label="Collapse" rail="work">
            <FoldInside foldKey={state.after.key}>
              <WorkCardStack cards={heldAfter} dispatch={dispatch} gap={RAIL_ROW_GAP} />
            </FoldInside>
          </DisclosureBody>
        ),
        gap: 4,
      });
    }
  }
  return (
    <View style={styles.column}>
      {parts.map((part, at) => (
        <View key={at} style={part.gap > 0 ? { marginTop: part.gap } : null}>
          {part.node}
        </View>
      ))}
    </View>
  );
}

/** What of the row that ends a line stays in view after it (desktop `work_tail_parts`). */
function KeptTail({ item, tail }: { item: TranscriptItem; tail: NonNullable<QuietStretch['tail']> }) {
  const rowGap = useRowGap();
  const turns = keptParts(item, tail);
  const answered = useQuietLines(
    (lines) => turns.map(({ id, questions }) => (questions.length > 0 ? lines?.answers.get(`${id}#questions`) : undefined)),
    sameItems,
  );
  return (
    <View style={[styles.column, { gap: rowGap }]}>
      <FoldPlaceProvider value={HIDE_FILES}>
        {turns.map((turn, at) => {
          const answers = answered[at];
          return (
            <View key={turn.id} style={[styles.column, { gap: rowGap }]}>
              {turn.artifacts.map((message) => (
                <KeptMessage key={message.id} message={message} rowGap={rowGap} />
              ))}
              {answers !== undefined ? (
                <AnswersLine card={answers}>
                  <QuestionExchangeCards exchanges={turn.questions} />
                </AnswersLine>
              ) : (
                <QuestionExchangeCards exchanges={turn.questions} />
              )}
              <SentAgentMessageCards cards={turn.sent} />
              <WorkflowCards ids={turn.helpers} />
              <PlanCards plans={turn.plans as Json} />
              {turn.reply !== null ? <MessageRow message={turn.reply} /> : null}
            </View>
          );
        })}
      </FoldPlaceProvider>
    </View>
  );
}

/** A row a turn keeps; a bubble right after another one sits close to it. */
function KeptMessage({ message, rowGap }: { message: ProjectedMessage; rowGap: number }) {
  const closer = useBubbleGapInside(message.id, rowGap);
  return (
    <View style={closer !== 0 ? { marginTop: closer } : null}>
      <MessageRow message={message} />
    </View>
  );
}

/**
 * The quiet line itself: an icon (the messages icon on a line reports came in on, else the clock)
 * alone, its counts, then its time (desktop `quiet_view_line`). While the turn runs the turning
 * loader stands alone in its place.
 *
 * CDXC:SessionChat 2026-11-12 DECISION:
 * User, of "Working · 1 message sent · 3 tool calls so far" on the phone: "Show just the spinner
 * not spinner + icon." A running line shows the loader only. Then, of finished lines ("1 item
 * updated", "You answered …", "Worked for 19s …"): "remove check mark from all these no need": a
 * finished line shows its own icon alone. Quiet View lines never fail, so no mark is lost. The
 * desktop does the same (`quiet_view.rs`).
 */
function StretchLine({ line, open, onPress }: { line: QuietStretch; open: boolean; onPress(): void }) {
  const { theme } = useTranscriptEnv();
  const time = line.time ?? '';
  // An open line drops its counts: its rows show them (gx-chat-core quiet_view.rs, 2026-11-13).
  const text = open && (line.openText ?? '').length > 0 ? (line.openText as string) : line.text;
  const segments: QuietSegment[] = [{ text }];
  if (time.length > 0) segments.push({ text: ` ${time}` });
  // The running turn's calls so far, at the column's right end: the words are cut before them
  // (gx-chat-core `running_words`, CDXC:SessionChat 2026-12-28).
  const calls = open ? '' : (line.calls ?? '');
  // The chat's one sign of life: on this line while it is the chat's last, else on the status row
  // under it (`StatusTail` in `cards/WorkingCard.tsx`, desktop `running_line_carries_status`).
  const carriesStatus = useQuietLines((lines) => !open && lines?.runningAtEnd === line.key);
  return (
    <QuietLine
      icons={(tone) =>
        carriesStatus ? (
          <StatusMark />
        ) : (
          <Glyph name={time.length > 0 ? 'messages' : 'clock'} size={13} color={tone} />
        )
      }
      segments={segments}
      open={open}
      expandable={line.empty !== true}
      arrowStays={line.arrow === true}
      onPress={onPress}
      trailing={
        calls.length > 0 ? <Text style={[styles.calls, { color: quietDim(theme) }]}>{calls}</Text> : undefined
      }
    />
  );
}

/**
 * An answers card drawn shut as its own line, "You answered “…” · 7 answers", with the page's open
 * button; opened, the card follows it. It starts shut whatever Expand the last turn says
 * (CDXC:SessionChat 2026-12-21 DECISION on gx-chat-core `QuietAnswers`).
 */
function AnswersLine({ card, children }: { card: QuietAnswers; children: ReactNode }) {
  const { theme, dispatch } = useTranscriptEnv();
  const { disclosures } = useNativeChatUi();
  const [open, toggle] = useDisclosure(disclosures, card.key, card.open === true);
  const segments: QuietSegment[] = [{ text: card.text }];
  if ((card.count ?? '').length > 0) segments.push({ text: ` · ${card.count}` });
  const outsideColor = theme.light ? '#059669' : '#34d399';
  const pageUrl = typeof card.page?.url === 'string' ? card.page.url : '';
  return (
    <View style={[styles.column, { gap: 4 }]}>
      <QuietLine
        icons={(tone) =>
          card.outside ? (
            <Glyph name="user" size={13} color={outsideColor} />
          ) : (
            <Glyph name="message-question" size={13} color={tone} />
          )
        }
        segments={segments}
        open={open}
        expandable
        onPress={toggle}
        trailing={
          pageUrl.length > 0 ? (
            <Pressable
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Open the page"
              onPress={() => dispatch({ type: 'openMarkdownLink', href: pageUrl, external: false })}
              style={styles.openPage}
            >
              <Glyph name="arrow-up-right" size={13} color={theme.muted} />
            </Pressable>
          ) : null
        }
      />
      {open ? <AnswersUnderQuietLine.Provider value>{children}</AnswersUnderQuietLine.Provider> : null}
      <AnswersUnsend messageId={card.id} />
    </View>
  );
}

const styles = chatTextSheet({
  calls: {
    marginLeft: 'auto',
    paddingLeft: 10,
    flexShrink: 0,
    alignSelf: 'center',
    fontSize: SINGLE_LINE_CARD.pill.textSize,
    lineHeight: SINGLE_LINE_CARD.pill.lineHeight,
  },
  column: { minWidth: 0 },
  day: { textAlign: 'center', fontSize: 12, lineHeight: 18, fontWeight: '600' },
  openPage: { width: 22, height: 22, borderRadius: 5, alignItems: 'center', justifyContent: 'center', marginLeft: 2 },
});
