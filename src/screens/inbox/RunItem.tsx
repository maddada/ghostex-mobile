/**
 * One item of Catch up that is no Live page, as a card: what it says.
 * Its answers (`RunFoot.tsx`) stand at the card's lower end (CDXC:Inbox 2026-12-31 on `CatchUpLine.tsx`); what it is, who sent
 * it and why are in the line over it and behind that.
 */

import { SessionNameChip } from '../../chat/native/transcript/SessionPill';
import { SenderLine } from '../../chat/native/cards/SenderLine';
import { openInboxChat, openInboxSender } from '../../inbox/open';
import * as Clipboard from 'expo-clipboard';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ApprovalCommandBox } from '../../chat/native/cards/ApprovalText';
import { PlainStep } from '../../chat/native/cards/PlainStep';
import { askColor } from '../../chat/native/cards/askCard';
import { DeckCard } from '../../chat/native/cards';
import { ToolsOf, ToolsTo, type ToolsSlot } from '../../chat/native/cards/CatchUpLine';
import { ReadOn } from '../../chat/native/cards/ReadOn';
import { Glyph } from '../../chat/native/cards/icons';
import { ageLabel } from '../../chat/native/cards/questionAge';
import MarkdownBox from '../../components/common/MarkdownBox';
import { InboxCopy } from '../../copy';
import { coreText } from '../../i18n/coreText';
import { plainTitle, type InboxItem } from '../../inbox/list';
import { ratingOf, withoutRating } from '../../inbox/rating';
import { RatingMark } from '../../inbox/RatingMark';
import type { InboxRunProject, InboxRunStep } from '../../inbox/run';
import { GhostexRadii, GhostexStrokeWidth, SidebarPalette } from '../../theme/palette';
import { useAppearance } from '../../theme/useAppearance';

/** The widest an item's words and answers run, on a tablet or a phone on its side. */
export const RUN_COLUMN = 640;
/** What a card has under its last line: its own edge, the cards behind it and the room under them. */
const CARD_EDGE = 44;

function kindOf(item: InboxItem): string {
  const { kinds } = InboxCopy;
  if (item.review !== null) return kinds.review;
  if (item.finished) return kinds.finished;
  if (item.page !== null) return kinds.page;
  switch (item.kind) {
    case 'secret':
    case 'approval':
    case 'todo':
    case 'blocked':
    case 'wait':
    case 'suggestion':
      return kinds[item.kind];
    default:
      return kinds.question;
  }
}

/** What an item is and how old: the line at the top of its card ("Suggestion · Bug · 4h"), after its rating. */
export function runItemKind(item: InboxItem, nowMs: number, withRating = true): string {
  return [
    withRating ? (ratingOf(item.rating)?.toUpperCase() ?? '') : '',
    kindOf(item),
    item.suggestion === null ? '' : coreText(item.suggestion.word),
    item.at === null ? '' : ageLabel(nowMs, item.at),
  ]
    .filter((part) => part.length > 0)
    .join(' · ');
}

/** That its agent waits; for a permission it is red like its shield. */
export function AgentWaits({ permission = false }: { permission?: boolean }) {
  const { light } = useAppearance();
  return (
    <Text style={[styles.small, { color: permission ? SidebarPalette.ROW_APPROVAL : askColor(light) }]}>
      {InboxCopy.agentWaits}
    </Text>
  );
}

/** A card of the deck in the middle of the room, which scrolls when it is longer than that. */
export function Card({ left, children, fills = false }: { left: number; children: ReactNode; fills?: boolean }) {
  return (
    <ReadOn style={styles.fill} contentContainerStyle={styles.room} edge={CARD_EDGE} column={RUN_COLUMN - 28}>
      <View style={[styles.column, fills && styles.fills]}>
        <DeckCard left={left} fills={fills}>
          {children}
        </DeckCard>
      </View>
    </ReadOn>
  );
}

export default function RunItem({
  step,
  project,
  left,
  tools,
  slot,
  answers,
  masked,
  forAgents,
}: {
  step: InboxRunStep;
  /** Where its chat is; without it the sender opens nothing. */
  project: InboxRunProject | undefined;
  /** How many cards are still to come. */
  left: number;
  /** The item's ⋯, which goes into the line over the card. */
  tools: ReactNode;
  slot: ToolsSlot;
  /** Where its answers come from. */
  answers: ToolsSlot;
  masked: (text: string) => string;
  /** The item's links and numbers show too, picked in its ⋯. */
  forAgents: boolean;
}) {
  const appearance = useAppearance();
  const { foreground, muted, border } = appearance;
  const [first] = step.entries;
  if (first === undefined) return null;
  const { item } = first;
  const { allows, review, step: plain } = item;
  const toCheck = review?.what ?? '';
  return (
    <Card left={left} fills>
      <ToolsTo slot={slot} tools={tools} />
      {step.urgent && !item.nobodyWaits ? <AgentWaits permission={item.kind === 'approval'} /> : null}
      <Text accessibilityRole="header" style={[styles.title, { color: foreground }]}>
        {masked(plainTitle(item))}
      </Text>
      {/* Who asks for a permission stays with what it asks. */}
      {item.kind === 'approval' ? <ItemSender item={item} project={project} masked={masked} /> : null}
      {plain !== null ? <PlainStep step={plain} masked={masked} /> : null}
      {allows !== null && plain === null ? (
        <>
          {allows.path.length > 0 ? <Text style={[styles.words, { color: muted }]}>{masked(allows.path)}</Text> : null}
          <ApprovalCommandBox display={null} command={masked(allows.code)} shell={false} cut={allows.more} />
          {allows.why.length > 0 ? <Text style={[styles.words, { color: muted }]}>{masked(allows.why)}</Text> : null}
        </>
      ) : null}
      {item.body.length > 0 ? (
        <MarkdownBox text={item.body} />
      ) : item.detail.length > 0 && plain === null ? (
        <Text style={[styles.words, { color: foreground }]}>{masked(item.detail)}</Text>
      ) : null}
      {toCheck.length > 0 ? (
        <View style={styles.why}>
          <Text style={[styles.words, styles.toCheck, { color: foreground }]}>{InboxCopy.whatToCheck}</Text>
          <Text style={[styles.words, { color: foreground }]}>{masked(toCheck)}</Text>
        </View>
      ) : null}
      {item.copies.length > 0 ? (
        <View style={[styles.command, { backgroundColor: appearance.neutralFill }]}>
          <Text style={[styles.commandText, { color: foreground }]}>{masked(item.copies)}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={InboxCopy.copy}
            hitSlop={8}
            onPress={() => void Clipboard.setStringAsync(item.copies)}
            style={({ pressed }) => pressed && { opacity: 0.6 }}
          >
            <Glyph name="copy" size={17} color={muted} />
          </Pressable>
        </View>
      ) : null}
      {forAgents && item.forAgents.length > 0 ? (
        <View style={[styles.agents, { borderColor: border }]}>
          <Text style={[styles.small, { color: muted }]}>{InboxCopy.forAgents}</Text>
          <MarkdownBox text={item.forAgents} />
        </View>
      ) : null}
      <View style={styles.answers}>
        <ToolsOf slot={answers} />
      </View>
    </Card>
  );
}

/** Who sent an item, or the words its card had for that. */
function ItemSender({
  item,
  project,
  masked,
}: {
  item: InboxItem;
  project: InboxRunProject | undefined;
  masked: (text: string) => string;
}) {
  const { muted, light } = useAppearance();
  if (item.heldAgent) {
    return (
      <View style={styles.heldIn}>
        <Text style={[styles.small, { color: muted }]}>Held in</Text>
        <SessionNameChip label={masked(item.heldAgent.label)} agentIcon={item.heldAgent.agentIcon} light={light} />
      </View>
    );
  }
  return (
    <>
      {item.sender === null && item.from.length > 0 && item.from !== kindOf(item) ? (
        <Text style={[styles.small, { color: muted }]}>{masked(withoutRating(item.rating, item.from))}</Text>
      ) : null}
      {item.sender !== null ? (
        <SenderLine
          row={{ sender: { title: masked(item.sender.title), agent: item.sender.agent }, openThread: project === undefined ? null : {} }}
          onOpen={() =>
            project !== undefined &&
            void openInboxSender(project, item).then((opened) => {
              if (!opened) openInboxChat(project, item);
            })
          }
        />
      ) : null}
    </>
  );
}

/** Behind the line over the card: whose chat it is, who sent it, and the words that led to it. */
export function ItemDetails(props: {
  item: InboxItem;
  project: InboxRunProject | undefined;
  masked: (text: string) => string;
}) {
  const { item, project, masked } = props;
  const { foreground, muted } = useAppearance();
  const { why } = item;
  return (
    <>
      {project !== undefined ? (
        <Text style={[styles.small, { color: foreground }]}>{masked(project.name)}</Text>
      ) : null}
      <ItemSender {...props} />
      {why !== null ? (
        <View style={styles.why}>
          <Text style={[styles.small, { color: muted }]}>{why.label}</Text>
          <Text numberOfLines={4} style={[styles.small, { color: muted }]}>
            {masked(why.text)}
          </Text>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  heldIn: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  fill: { flex: 1 },
  room: { flexGrow: 1, justifyContent: 'center', paddingTop: 12, paddingBottom: 16 },
  column: { width: '100%', maxWidth: RUN_COLUMN, alignSelf: 'center' },
  fills: { flexGrow: 1 },
  answers: { marginTop: 'auto', paddingTop: 6 },
  title: { fontSize: 20, lineHeight: 27, fontWeight: '600' },
  words: { fontSize: 15, lineHeight: 22 },
  toCheck: { fontWeight: '500' },
  small: { fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
  command: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 12,
    borderRadius: GhostexRadii.card,
  },
  commandText: { flex: 1, fontSize: 13, lineHeight: 19, fontFamily: 'monospace' },
  why: { paddingTop: 4 },
  agents: {
    gap: 2,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: GhostexStrokeWidth,
    borderRadius: GhostexRadii.card,
  },
});
