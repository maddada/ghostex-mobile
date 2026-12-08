/**
 * The cards for messages between agents (desktop `inter_agent_message.rs`): one another agent sent
 * this session, one this session's agent sent another, and a subagent's reply. Each is one 36pt row
 * (the agent's logo, one sentence such as `Message from "<session>"` that reads the same collapsed and
 * opened, the time and the status as a pill, no chevron) that opens to the whole message. Everything a card says is the core's
 * `card` object (`agent_message_card.rs`; the user's pick is the `CDXC:SessionChat 2026-10-12 DECISION` there);
 * this file only lays it out, in the shell, height and title type every one-line card shares
 * (`singleLineCard.tsx`). The session's name in the row is a pill that opens the session (no Go to session
 * button, CDXC:SessionChat 2026-11-02 DECISION: User: "let's remove \"Go to session\" button since we already can click on
 * the session's name to jump to it ... in the \"Message from\" and \"Message to\" header cards basically");
 * a message sent to several sessions lists each of them in the opened message, each name opening its session.
 */

import { memo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { ProjectedMessage } from '../../rust/document';
import { CoordinatorGlyph } from '../../../components/sessions/icons';
import { SidebarPalette } from '../../../theme/palette';
import { AgentMark } from '../cards/agentMark';
import { useNativeChatUi, useTranscriptEnv, useTranscriptFlags } from './context';
import { RelayedApprovalCard } from '../cards/RelayedApprovalCard';
import { HeldNotesLine } from './HeldNotesLine';
import { Glyph, type GlyphName } from './icons';
import { arr, obj, str, type JsonRecord } from './json';
import { dottedUnderline } from './LinkWords';
import { Markdown } from './markdown/Markdown';
import { SessionPill } from './SessionPill';
import {
  SINGLE_LINE_CARD,
  SINGLE_LINE_HEADER_HEIGHT,
  SINGLE_LINE_TITLE,
  SingleLineBadge,
  SingleLinePill,
  SingleLineTileBox,
  singleLinePressed,
  singleLineShell,
  SingleLineOpenBody,
  singleLineOpenBody,
  useSingleLineTitleFit,
} from './singleLineCard';
import { useDisclosure } from './state';
import type { TranscriptTheme } from './theme';
import { ROW_GAP, cardStackMargin } from './cardSpacing';
import { useCardStackGap } from './messageSpacing';
import { chatTextSheet } from './chatText';

/** A status tone's colour on a message card: `failed` red, `waiting` amber, otherwise green (the advisor card's red and amber too, `SystemRows.tsx`). */
export function toneColor(tone: string, theme: TranscriptTheme): string {
  if (tone === 'failed') return theme.light ? '#e11d48' : '#fb7185';
  if (tone === 'waiting') return theme.light ? '#d97706' : '#fbbf24';
  return theme.light ? '#059669' : '#34d399';
}

/**
 * The agent's own logo (a coordinator's crown, `CDXC:Coordinators 2026-10-15` in the core's
 * agent_message_card.rs) with a small arrow badge (prose grey coming in, sky going out), or a
 * subagent's sparkle, inside the fold's tile (`SingleLineTileBox`) so the left icons look alike.
 */
function Mark({ card }: { card: JsonRecord }) {
  const { theme } = useTranscriptEnv();
  const direction = str(card, 'direction');
  const size = SINGLE_LINE_CARD.tile.glyphSize;
  if (direction === 'subagent') {
    return (
      <SingleLineTileBox>
        <Glyph name="sparkles" size={size} color={theme.prose} />
      </SingleLineTileBox>
    );
  }
  const sent = direction === 'sent';
  const icon = str(card, 'agentIcon');
  return (
    <SingleLineTileBox>
      {card.coordinator === true ? (
        <CoordinatorGlyph size={size} color={theme.light ? '#000000' : SidebarPalette.ROW_COORDINATOR_CROWN} />
      ) : (
        <AgentMark icon={icon.length > 0 ? icon : null} size={size} />
      )}
      <SingleLineBadge fill={sent ? (theme.light ? '#0284c7' : '#7dd3fc') : theme.prose}>
        <Glyph
          name={sent ? 'arrow-up-right' : 'arrow-down-left'}
          size={SINGLE_LINE_CARD.badge.glyphSize}
          color={theme.cardPanel}
          strokeWidth={2.8}
        />
      </SingleLineBadge>
    </SingleLineTileBox>
  );
}

/** A pill (`singleLineCard.tsx`) with its glyph and word: Delivered in green, like Answered; Queued, Waiting for agent and Not sent in their colour. */
function Status({ status }: { status: JsonRecord }) {
  const { theme } = useTranscriptEnv();
  const color = toneColor(str(status, 'tone'), theme);
  const icon = str(status, 'icon');
  const glyph: GlyphName = icon === 'alert' ? 'alert-triangle' : icon === 'clock' ? 'clock' : 'mail-check';
  return (
    <View accessibilityRole="text" accessibilityLabel={str(status, 'hint')}>
      <SingleLinePill icon={glyph} label={str(status, 'label')} color={color} />
    </View>
  );
}

const AgentCard = memo(function AgentCard({
  disclosureKey,
  card,
  body,
  references,
}: {
  disclosureKey: string;
  card: JsonRecord;
  body: string;
  references: unknown;
}) {
  const { theme, dispatch } = useTranscriptEnv();
  const { disclosures } = useNativeChatUi();
  const [openState, toggle] = useDisclosure(disclosures, disclosureKey);
  const expandable = body.length > 0;
  const open = expandable && openState;
  const status = obj(card.status);
  const failure = str(card, 'failure');
  // A message still waiting says why in the same footer, once gxserver has held it a minute.
  const footer = failure.length > 0 ? failure : str(card, 'waitReason');
  const retry = typeof card.retryPromptId === 'string' ? card.retryPromptId : null;
  const remove = typeof card.removePromptId === 'string' ? card.removePromptId : null;
  const time = str(card, 'time');
  const recipients = arr(card.recipients)
    .map((recipient) => obj(recipient))
    .filter((recipient): recipient is JsonRecord => recipient !== null);
  const pill = obj(card.pill);
  // The session's name is cut, never collapsed: on a tight row the time steps aside, then the
  // name's marks (`singleLineTitleFit`, the user's Q3300 A).
  const [marks, setMarks] = useState(0);
  const fit = useSingleLineTitleFit({ hasTime: time.length > 0, marks: pill !== null ? marks : 0, leadGap: TITLE_GAP });

  return (
    <View style={[styles.card, singleLineShell(theme)]}>
      <Pressable
        disabled={!expandable}
        onPress={toggle}
        accessibilityRole={expandable ? 'button' : undefined}
        accessibilityLabel={str(card, 'title')}
        accessibilityState={expandable ? { expanded: open } : undefined}
        style={({ pressed }) => [styles.row, pressed && expandable && singleLinePressed(theme)]}
      >
        <Mark card={card} />
        {pill !== null ? (
          // `Message from` / `Message to`, then the other session's pill (`session_mentions.rs`).
          <View style={[styles.name, styles.pillTitle]} onLayout={fit.onTitleLayout}>
            <Text
              style={[SINGLE_LINE_TITLE, styles.fixed, { color: theme.foreground }]}
              numberOfLines={1}
              onLayout={fit.onLeadLayout}
            >
              {str(pill, 'prefix')}
            </Text>
            <View style={styles.pillName}>
              <SessionPill
                pill={pill}
                textStyle={[SINGLE_LINE_TITLE, { color: theme.foreground }]}
                showMarks={fit.showMarks}
                onMarksWidth={setMarks}
              />
            </View>
          </View>
        ) : (
          <Text style={[SINGLE_LINE_TITLE, styles.name, { color: theme.foreground }]} numberOfLines={1}>
            {str(card, 'name')}
          </Text>
        )}
        {fit.showTime ? (
          <Text
            style={[styles.small, styles.fixed, { color: theme.muted }]}
            numberOfLines={1}
            onLayout={fit.onTimeLayout}
          >
            {time}
          </Text>
        ) : null}
        {status !== null ? (
          <View style={styles.fixed}>
            <Status status={status} />
          </View>
        ) : null}
      </Pressable>
      {open ? (
        <SingleLineOpenBody foldKey={disclosureKey} onClose={toggle} style={styles.opened}>
          {recipients.length > 0 ? (
            <View style={styles.recipients}>
              {recipients.map((recipient, index) => {
                const target = obj(recipient.session);
                const shown = obj(recipient.status);
                return (
                  <Pressable
                    key={index}
                    disabled={target === null}
                    onPress={() => {
                      if (target === null) return;
                      dispatch({
                        type: 'openAgentSession',
                        projectId: str(target, 'projectId'),
                        sessionId: str(target, 'sessionId'),
                        ...(str(target, 'serverId').length > 0 ? { serverId: str(target, 'serverId') } : {}),
                      });
                    }}
                    accessibilityRole={target !== null ? 'button' : undefined}
                    accessibilityLabel={target !== null ? `Go to ${str(recipient, 'name')}` : undefined}
                    hitSlop={4}
                    style={({ pressed }) => [
                      styles.recipient,
                      pressed && target !== null && { backgroundColor: theme.ink(0.08) },
                    ]}
                  >
                    <Mark card={recipient} />
                    {obj(recipient.pill) !== null ? (
                      <View style={styles.recipientName}>
                        <SessionPill pill={obj(recipient.pill) ?? {}} textStyle={{ color: theme.foreground }} />
                      </View>
                    ) : (
                      <Text
                        style={[
                          styles.recipientName,
                          { color: theme.foreground },
                          target !== null ? dottedUnderline(theme.foreground) : null,
                        ]}
                        numberOfLines={1}
                      >
                        {str(recipient, 'name')}
                      </Text>
                    )}
                    {shown !== null ? <Status status={shown} /> : null}
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          <Markdown text={body} references={references} color={theme.cardMuted} />
        </SingleLineOpenBody>
      ) : null}
      {footer.length > 0 ? (
        <View style={[styles.failure, singleLineOpenBody(theme)]}>
          <Text style={[styles.small, styles.failureText, { color: theme.muted }]}>{footer}</Text>
          {retry !== null ? (
            <>
              <Pressable style={styles.action} onPress={() => dispatch({ type: 'retryQueue', promptId: retry })}>
                <Text style={[styles.small, { color: theme.primary }]}>Retry</Text>
              </Pressable>
              <Pressable style={styles.action} onPress={() => dispatch({ type: 'removeQueue', promptId: retry })}>
                <Text style={[styles.small, { color: theme.primary }]}>Remove</Text>
              </Pressable>
            </>
          ) : null}
          {remove !== null ? (
            <Pressable style={styles.action} onPress={() => dispatch({ type: 'removeQueue', promptId: remove })}>
              <Text style={[styles.small, { color: theme.primary }]}>Remove</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

/** A message another agent sent this session. */
export const InterAgentCard = memo(function InterAgentCard({ message }: { message: ProjectedMessage }) {
  const { dispatch } = useTranscriptEnv();
  const relayed = useTranscriptFlags().relayedApprovals[message.id];
  const inter = obj(message.interAgentMessage);
  const card = obj(inter?.card);
  if (inter === null || card === null) return null;
  const agentCard = (
    <AgentCard
      disclosureKey={`inter-agent:${message.id}`}
      card={card}
      body={str(inter, 'body')}
      references={message.markdownReferences}
    />
  );
  // "2 held notes went in with this message" under the card, as under a bubble: a message sent with
  // `ghostex agents send --with-next` goes in with the next one, often another agent's (the desktop's
  // `inter_agent_message_card`).
  const held = obj(message.heldNotes) !== null ? <HeldNotesLine message={message} end={false} /> : null;
  // A thread's "waiting for an answer" report carries its relayed approval card under it. Once the
  // card ended the report goes with it: answered here, the card's one line stands in for both;
  // ended anywhere else, neither shows (gx-chat-core `report_look`, which holds the decision).
  if (relayed === undefined) {
    if (held === null) return agentCard;
    return (
      <View style={styles.held}>
        {agentCard}
        {held}
      </View>
    );
  }
  if (relayed.report === 'hidden') return null;
  if (relayed.report === 'line') return <RelayedApprovalCard card={relayed} dispatch={dispatch} />;
  return (
    <View style={styles.relayed}>
      {agentCard}
      <RelayedApprovalCard card={relayed} dispatch={dispatch} />
      {held}
    </View>
  );
});

/** A subagent's reply that arrived as a system turn (`Message from <agent>`). */
export function SubagentMessageCard({ id, card, references }: { id: string; card: JsonRecord; references: unknown }) {
  const shown = obj(card.card);
  if (shown === null) return null;
  const marked = str(card, 'markdown');
  return (
    <AgentCard
      disclosureKey={`agent-message:${id}`}
      card={shown}
      body={marked.length > 0 ? marked : str(card, 'body')}
      references={references}
    />
  );
}

/** The messages this session's agent sent other agents, one row each. */
export function SentAgentMessageCards({
  cards,
  aboveIsCard = false,
  columnGap = 0,
}: {
  cards: unknown;
  aboveIsCard?: boolean;
  columnGap?: number;
}) {
  // The rail's gap on an opened Quiet View line (`useCardStackGap`).
  const rowGap = useCardStackGap();
  const list = arr(cards)
    .map((card) => obj(card))
    .filter((card): card is JsonRecord => card !== null && obj(card.card) !== null);
  if (list.length === 0) return null;
  return (
    <View
      style={[
        styles.column,
        rowGap !== ROW_GAP && { gap: rowGap },
        { marginTop: cardStackMargin(aboveIsCard, columnGap, rowGap) },
      ]}
    >
      {list.map((sent) => {
        const marked = str(sent, 'markdown');
        return (
          <AgentCard
            key={str(sent, 'key')}
            disclosureKey={`sent-message:${str(sent, 'key')}`}
            card={obj(sent.card) ?? {}}
            body={marked.length > 0 ? marked : str(sent, 'body')}
            references={sent.markdownReferences}
          />
        );
      })}
    </View>
  );
}

/** The space between `Message from` and the session's name. */
const TITLE_GAP = 6;

const styles = chatTextSheet({
  /** A report row with its relayed approval card under it. */
  relayed: {
    gap: 6,
  },
  held: {
    gap: 4,
  },
  column: { gap: ROW_GAP, minWidth: 0 },
  card: { minWidth: 0 },
  row: {
    height: SINGLE_LINE_HEADER_HEIGHT,
    paddingHorizontal: SINGLE_LINE_CARD.paddingX,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  name: { flex: 1, minWidth: 0 },
  /**
   * `Message to` / `Message from`, the time and the status pill keep their whole width; only the
   * session's name shortens, with an ellipsis (`SessionPill`'s label).
   */
  fixed: { flexShrink: 0 },
  // `Message to` / `Message from`, then the session's name (`SessionPill`), a little apart; the
  // title clips, so a name's marks never paint over the time beside it.
  pillTitle: { flexDirection: 'row', alignItems: 'center', gap: TITLE_GAP, overflow: 'hidden' },
  // The name keeps at least a few letters (`SINGLE_LINE_CARD.nameMin`) and ends in "…".
  pillName: { flexDirection: 'row', flexShrink: 1, minWidth: SINGLE_LINE_CARD.nameMin },
  small: { fontSize: 12, lineHeight: 16 },
  opened: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 10, gap: 6 },
  recipients: { gap: 4, paddingBottom: 4 },
  recipient: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
    paddingVertical: 2,
    paddingHorizontal: 6,
    marginLeft: -6,
    borderRadius: 6,
  },
  recipientName: { flexShrink: 1, minWidth: 0, fontSize: 13 },
  failure: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 4,
    borderTopWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  failureText: { flex: 1, minWidth: 0 },
  action: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5 },
});
