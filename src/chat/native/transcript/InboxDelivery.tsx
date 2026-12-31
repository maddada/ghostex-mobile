/**
 * What a thread sent to the Inbox, in its coordinator's chat: the line "From <thread>" with the time,
 * and under it a row without a box, which shows while it is pressed. A thread's Live page has the same
 * line over its window card, and takes the row once it is answered (`PageCard.tsx`).
 *
 * CDXC:Coordinators 2026-12-30 SEE-ALSO: packages/gx-chat-core/src/transcript/inbox_deliveries.rs
 * (the user's decisions, the words and the icons) and
 * apps/desktop/src/app/native_chat/inbox_delivery_card.rs (the desktop's card, whose title shares its
 * one row with the icon: here the word and the check have the top row and the title up to two lines).
 */

import { createContext, useContext, useState, type ReactNode } from 'react';
import { Pressable, Text, View, type LayoutChangeEvent } from 'react-native';

import { showToast } from '../../../components/common/toastStore';
import type { ProjectedMessage } from '../../rust/document';
import { answeredColor } from '../cards/askCard';
import { CardMoreMenu } from '../cards/CardMoreMenu';
import { Glyph, hasGlyph } from '../composer/icons';
import type { MenuRow } from '../composer/MenuSheet';
import { SenderLine } from './AgentMessageCards';
import { chatTextSheet } from './chatText';
import { useTranscriptEnv } from './context';
import { obj, str, type JsonRecord } from './json';
import { OWNS_HOLD } from './messageSelection';
import { QuietLinesContext } from './quietView';
import { inboxKeyOf, openWaitingCard } from './replyCardStore';
import { highlightLabel, useRowFind } from './searchHighlight';
import { SINGLE_LINE_CARD, SINGLE_LINE_TITLE } from './singleLineCard';
import { steadyHold } from './steadyHold';

/** Set for a row that stands under its "From" line, which has the time. */
export const DeliveredRow = createContext(false);

/** `children` under the line that names the thread `message` came from. */
export function Delivered({ message, children }: { message: ProjectedMessage; children: ReactNode }) {
  // A chat without headings for its days (an older computer) names the day in each time.
  const headed = (useContext(QuietLinesContext)?.days.size ?? 0) > 0;
  const named = obj(obj(message.delivered)?.card);
  if (named === null) return <>{children}</>;
  const card = headed ? named : { ...named, time: str(obj(message.time) ?? {}, 'label') };
  return (
    <View style={styles.column}>
      <SenderLine card={card} lead="From" />
      <DeliveredRow.Provider value>{children}</DeliveredRow.Provider>
    </View>
  );
}

/** The row: its icon, word and check mark on the top line, the title under them. */
export function InboxCard({
  id,
  icon,
  word,
  label,
  title,
  happened,
  onPress,
  onHold,
  onLayout,
  children,
}: {
  id: string;
  icon: string;
  /** Which part of the Inbox it went to ("Pings"). */
  word: string;
  /** The same with what it is ("Pings · Question"), read aloud. */
  label: string;
  title: string;
  /** What the user did with it; empty while it waits and for finished work. */
  happened: string;
  onPress(): void;
  onHold(): void;
  onLayout?: (event: LayoutChangeEvent) => void;
  /** Its menu, drawn while the card is held. */
  children?: ReactNode;
}) {
  const { theme } = useTranscriptEnv();
  const find = useRowFind();
  const settled = happened.length > 0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[label, title, happened].filter((part) => part.length > 0).join(', ')}
      onPress={onPress}
      {...steadyHold(onHold)}
      nativeID={OWNS_HOLD}
      onLayout={onLayout}
      style={({ pressed }) => [styles.card, pressed && { backgroundColor: theme.cardRow }]}
    >
      <View style={styles.top}>
        <Glyph name={hasGlyph(icon) ? icon : 'checkbox'} size={15} color={theme.cardMuted} />
        <Text numberOfLines={1} style={[styles.word, { color: theme.cardMuted }]}>
          {word}
        </Text>
        {settled ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={happened}
            hitSlop={12}
            onPress={() => showToast(happened, { kind: 'success' })}
          >
            <Glyph name="circle-check-filled" size={17} color={answeredColor(theme.light)} />
          </Pressable>
        ) : null}
      </View>
      <Text numberOfLines={2} style={[SINGLE_LINE_TITLE, { color: settled ? theme.cardMuted : theme.foreground }]}>
        {highlightLabel(title, find, `inbox-delivery:${id}`)}
      </Text>
      {children}
    </Pressable>
  );
}

/** A delivery's row (`systemCard` `inbox-delivery`). */
export function InboxDelivery({ message, card }: { message: ProjectedMessage; card: JsonRecord }) {
  const { dispatch, theme } = useTranscriptEnv();
  const [held, setHeld] = useState(false);
  const session = obj(obj(obj(obj(message.delivered)?.card)?.pill)?.session);
  const openThread =
    session === null
      ? null
      : {
          type: 'openAgentSession',
          serverId: session.serverId,
          projectId: session.projectId,
          sessionId: session.sessionId,
        };
  const title = str(card, 'title');
  const pageUrl = str(obj(card.page), 'url');
  // Its Live page, its card in the Inbox while the Inbox still has it, else the thread that sent it.
  const open = () => {
    if (pageUrl.length > 0) {
      dispatch({ type: 'openMarkdownLink', href: pageUrl, external: false });
      return;
    }
    const key = inboxKeyOf(dispatch, str(card, 'itemId'));
    if (key !== null) openWaitingCard(key);
    else if (openThread !== null) dispatch(openThread as never);
  };
  const menu: MenuRow[] = [
    ...(openThread !== null
      ? [{ label: 'Open thread', iconPath: 'titlebar/message-circle.svg', command: openThread }]
      : []),
    { label: 'Copy title', iconPath: 'titlebar/copy.svg', command: { local: 'copyText', text: title } },
  ];
  return (
    <InboxCard
      id={message.id}
      icon={str(card, 'icon')}
      word={str(card, 'word')}
      label={str(card, 'tooltip')}
      title={title}
      happened={str(card, 'happened')}
      onPress={open}
      onHold={() => setHeld(true)}
    >
      <CardMoreMenu
        rows={menu}
        dispatch={dispatch}
        color={theme.muted}
        button={false}
        held={held}
        onHeldClose={() => setHeld(false)}
      />
    </InboxCard>
  );
}

const ROW_PADDING = 8;

const styles = chatTextSheet({
  column: { minWidth: 0 },
  card: {
    minWidth: 0,
    gap: 3,
    // The box of a pressed row reaches past its words, which stand at the column's edge.
    alignSelf: 'flex-start',
    maxWidth: '100%',
    marginHorizontal: -ROW_PADDING,
    paddingHorizontal: ROW_PADDING,
    paddingVertical: 4,
    borderRadius: SINGLE_LINE_CARD.radius,
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 18 },
  word: { flexShrink: 1, minWidth: 0, fontSize: 12, lineHeight: 16, fontWeight: '500' },
});
