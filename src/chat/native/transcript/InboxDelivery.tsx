/**
 * What a coordinator's threads did, in its chat: a bubble with a small tail beside the thread's agent
 * icon. A tap on the icon names the chat and can open it. News, a delivery the user dealt with (with
 * the check on its corner) and an answered or seen Live page (with a small picture of itself, from
 * `PageCard.tsx`) all draw this way.
 *
 * CDXC:Coordinators 2027-01-01 SEE-ALSO: packages/gx-chat-core/src/transcript/inbox_deliveries.rs
 * (the user's decisions, the words and the icons) and
 * apps/desktop/src/app/native_chat/thread_bubble.rs (the desktop's bubble).
 */

import { createContext, useContext, useState, type ReactNode } from 'react';
import { Image, Pressable, Text, View, type LayoutChangeEvent } from 'react-native';

import { showToast } from '../../../components/common/toastStore';
import type { ProjectedMessage } from '../../rust/document';
import { answeredColor } from '../cards/askCard';
import { CardMoreMenu } from '../cards/CardMoreMenu';
import { Glyph, hasGlyph } from '../composer/icons';
import type { MenuRow } from '../composer/MenuSheet';
import { AgentLogo } from './AgentMessageCards';
import { chatTextSheet } from './chatText';
import { useTranscriptEnv } from './context';
import { obj, str, type JsonRecord } from './json';
import { Markdown } from './markdown/Markdown';
import { OWNS_HOLD } from './messageSelection';
import { useQuietLines } from './quietLinesSource';
import { inboxKeyOf, openWaitingCard } from './replyCardStore';
import { highlightLabel, useRowFind } from './searchHighlight';
import { steadyHold } from './steadyHold';
import type { TranscriptTheme } from './theme';

/** Set for a row that stands beside its thread's icon: its time, for the end of its words. */
export const DeliveredRow = createContext<string | null>(null);

/** `children` beside the icon of the thread `message` came from. */
export function Delivered({ message, children }: { message: ProjectedMessage; children: ReactNode }) {
  const { dispatch, theme } = useTranscriptEnv();
  // A chat without headings for its days (an older computer) names the day in each time.
  const headed = useQuietLines((lines) => (lines?.days.size ?? 0) > 0);
  const card = obj(obj(message.delivered)?.card);
  if (card === null) return <>{children}</>;
  const time = headed ? str(obj(message.delivered) ?? {}, 'time') || str(card, 'time') : str(obj(message.time) ?? {}, 'label');
  const name = str(card, 'name');
  const session = obj(obj(card.pill)?.session);
  const open = session === null ? null : () => dispatch(openThreadCommand(session) as never);
  const news = message.id.startsWith('step-line:');
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`From ${name}`}
        hitSlop={8}
        onPress={() => showToast(name, open === null ? {} : { action: { label: 'Open', onPress: open } })}
        style={[styles.avatar, { backgroundColor: theme.cardRow }]}
      >
        <AgentLogo card={card} size={17} />
      </Pressable>
      <View style={styles.beside}>
        <DeliveredRow.Provider value={time}>
          {news ? (
            <Pressable
              accessibilityRole={open === null ? undefined : 'button'}
              disabled={open === null}
              onPress={open ?? undefined}
              style={({ pressed }) => [bubbleStyle(theme), pressed && { opacity: 0.8 }]}
            >
              <View style={styles.words}>
                <View style={styles.said}>
                  <Markdown text={message.text ?? ''} realText={message.realText} references={message.markdownReferences} />
                </View>
                <BubbleTime time={time} />
              </View>
            </Pressable>
          ) : (
            children
          )}
        </DeliveredRow.Provider>
      </View>
    </View>
  );
}

const openThreadCommand = (session: JsonRecord) => ({
  type: 'openAgentSession',
  serverId: session.serverId,
  projectId: session.projectId,
  sessionId: session.sessionId,
});

const bubbleStyle = (theme: TranscriptTheme) => [
  styles.bubble,
  { backgroundColor: theme.cardRow, borderColor: theme.border },
];

function BubbleTime({ time }: { time: string }) {
  const { theme } = useTranscriptEnv();
  return time.length > 0 ? <Text style={[styles.time, { color: theme.muted }]}>{time}</Text> : null;
}

/** What the user dealt with: its icon and title, a page's picture on top and the check on the corner. */
export function InboxCard({
  id,
  icon,
  label,
  title,
  happened,
  picture,
  onPress,
  onHold,
  onLayout,
  children,
}: {
  id: string;
  icon: string;
  /** Which part of the Inbox it went to and what it is ("Pings · Question"), read aloud. */
  label: string;
  title: string;
  /** What the user did with it; empty for finished work. */
  happened: string;
  /** A page's picture, as a data address. */
  picture?: string;
  onPress(): void;
  onHold(): void;
  onLayout?: (event: LayoutChangeEvent) => void;
  /** Its menu, drawn while the card is held. */
  children?: ReactNode;
}) {
  const { theme } = useTranscriptEnv();
  const find = useRowFind();
  const time = useContext(DeliveredRow) ?? '';
  return (
    <View style={styles.checked} onLayout={onLayout}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[label, title, happened].filter((part) => part.length > 0).join(', ')}
        onPress={onPress}
        {...steadyHold(onHold)}
        nativeID={OWNS_HOLD}
        style={({ pressed }) => [
          bubbleStyle(theme),
          picture !== undefined && styles.pictured,
          pressed && { opacity: 0.8 },
        ]}
      >
        {picture !== undefined ? (
          <Image source={{ uri: picture }} style={styles.picture} accessibilityIgnoresInvertColors />
        ) : null}
        <View style={styles.words}>
          <View style={styles.icon}>
            <Glyph name={hasGlyph(icon) ? icon : 'checkbox'} size={15} color={theme.cardMuted} />
          </View>
          <Text numberOfLines={3} style={[styles.title, { color: theme.foreground }]}>
            {highlightLabel(title, find, `inbox-delivery:${id}`)}
          </Text>
          <BubbleTime time={time} />
        </View>
        {children}
      </Pressable>
      {happened.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={happened}
          hitSlop={12}
          onPress={() => showToast(happened, { kind: 'success' })}
          style={[styles.check, { backgroundColor: theme.background }]}
        >
          <Glyph name="circle-check-filled" size={17} color={answeredColor(theme.light)} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** A delivery's row (`systemCard` `inbox-delivery`). */
export function InboxDelivery({ message, card }: { message: ProjectedMessage; card: JsonRecord }) {
  const { dispatch, theme } = useTranscriptEnv();
  const [held, setHeld] = useState(false);
  const session = obj(obj(obj(obj(message.delivered)?.card)?.pill)?.session);
  const openThread = session === null ? null : openThreadCommand(session);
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

const AVATAR = 30;
const RADIUS = 15;
/** How far the check reaches over the bubble's corner. */
const CHECK_OUT = 6;

const styles = chatTextSheet({
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 9, minWidth: 0 },
  avatar: {
    width: AVATAR,
    height: AVATAR,
    borderRadius: AVATAR / 2,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Room at the right for the check, and so a bubble never reads as the user's own message.
  beside: { flex: 1, minWidth: 0, paddingRight: 24 },
  bubble: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    minWidth: 0,
    borderWidth: 1,
    borderRadius: RADIUS,
    borderBottomLeftRadius: 5,
    overflow: 'hidden',
  },
  pictured: { width: 300 },
  picture: { width: '100%', aspectRatio: 1.6 },
  words: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 13, paddingVertical: 8 },
  said: { flexShrink: 1, minWidth: 0 },
  icon: { alignSelf: 'flex-start', paddingTop: 3, marginRight: -2 },
  title: { flexShrink: 1, minWidth: 0, fontSize: 15, lineHeight: 21 },
  time: { flexShrink: 0, fontSize: 11.5, lineHeight: 18 },
  checked: { alignSelf: 'flex-start', maxWidth: '100%', minWidth: 0 },
  check: { position: 'absolute', top: -CHECK_OUT, right: -CHECK_OUT, borderRadius: 9 },
});
