/**
 * What a coordinator's threads did, in its chat: the thread's agent icon and name, and below them a
 * bubble for each thing it said, its time below. A tap on the name opens the chat. Bubbles of one
 * thread that follow each other stand under one name (`closeBubbles.ts`). News, a delivery the user
 * dealt with (a small check beside its time) and an answered or seen Live page (with a small picture
 * of itself, from `PageCard.tsx`) all draw this way. A bubble that opens something stands out a little
 * and ends in an arrow; one with nothing to open is flat.
 *
 * CDXC:Coordinators 2027-01-01 SEE-ALSO: packages/gx-chat-core/src/transcript/inbox_deliveries.rs
 * (the user's decisions, the words and the icons) and
 * apps/desktop/src/app/native_chat/thread_bubble.rs (the desktop's bubble).
 */

import { createContext, useContext, useState, type ReactNode } from 'react';
import { Image, Pressable, Text, View, type LayoutChangeEvent } from 'react-native';

import { showToast } from '../../../components/common/toastStore';
import type { ProjectedMessage } from '../../rust/document';
import { GhostexUiScale } from '../../../theme/palette';
import { answeredColor } from '../cards/askCard';
import { CardMoreMenu } from '../cards/CardMoreMenu';
import { Glyph, hasGlyph } from '../composer/icons';
import type { MenuRow } from '../composer/MenuSheet';
import { AgentLogo } from './AgentMessageCards';
import { chatTextSheet } from './chatText';
import { useFollowsItsThread } from './closeBubbles';
import { useTranscriptEnv } from './context';
import { obj, str, type JsonRecord } from './json';
import { Markdown } from './markdown/Markdown';
import { OWNS_HOLD } from './messageSelection';
import { useQuietLines } from './quietLinesSource';
import { inboxKeyOf, openWaitingCard } from './replyCardStore';
import { highlightLabel, useRowFind } from './searchHighlight';
import { steadyHold } from './steadyHold';
import type { TranscriptTheme } from './theme';

/** Set for a row that is a thread's bubble: its time, for the line below it. */
export const DeliveredRow = createContext<string | null>(null);

/** Whether the bubble stands right below its thread's name, where its corner is small. */
const UnderName = createContext(false);

/** `children` below the icon and name of the thread `message` came from. */
export function Delivered({ message, children }: { message: ProjectedMessage; children: ReactNode }) {
  const { dispatch, theme } = useTranscriptEnv();
  // A chat without headings for its days (an older computer) names the day in each time.
  const headed = useQuietLines((lines) => (lines?.days.size ?? 0) > 0);
  const named = !useFollowsItsThread(message.id);
  const card = obj(obj(message.delivered)?.card);
  if (card === null) return <>{children}</>;
  const time = headed ? str(obj(message.delivered) ?? {}, 'time') || str(card, 'time') : str(obj(message.time) ?? {}, 'label');
  const name = str(card, 'name');
  const session = obj(obj(card.pill)?.session);
  const open = session === null ? null : () => dispatch(openThreadCommand(session) as never);
  const news = message.id.startsWith('step-line:');
  return (
    <View style={styles.column}>
      {named ? (
        <Pressable
          accessibilityRole={open === null ? undefined : 'button'}
          accessibilityLabel={`From ${name}`}
          disabled={open === null}
          hitSlop={8}
          onPress={open ?? undefined}
          style={({ pressed }) => [styles.who, pressed && styles.pressed]}
        >
          <View style={[styles.avatar, { backgroundColor: theme.cardRow }]}>
            <AgentLogo card={card} size={14} />
          </View>
          <Text numberOfLines={1} style={[styles.name, { color: theme.foreground }]}>
            {name}
          </Text>
        </Pressable>
      ) : null}
      <UnderName.Provider value={named}>
        <DeliveredRow.Provider value={time}>
          {news ? (
            <>
              <Pressable
                accessibilityRole={open === null ? undefined : 'button'}
                disabled={open === null}
                onPress={open ?? undefined}
                style={({ pressed }) => bubbleStyle(theme, open !== null, pressed, named)}
              >
                <View style={styles.words}>
                  <View style={styles.said}>
                    <Markdown text={message.text ?? ''} realText={message.realText} references={message.markdownReferences} />
                  </View>
                  {open !== null ? <BubbleArrow /> : null}
                </View>
              </Pressable>
              <UnderBubble time={time} />
            </>
          ) : (
            children
          )}
        </DeliveredRow.Provider>
      </UnderName.Provider>
    </View>
  );
}

const openThreadCommand = (session: JsonRecord) => ({
  type: 'openAgentSession',
  serverId: session.serverId,
  projectId: session.projectId,
  sessionId: session.sessionId,
});

/** A bubble's look; one that `opens` something is a little above the chat, and sinks under a finger. */
const bubbleStyle = (theme: TranscriptTheme, opens: boolean, pressed: boolean, named: boolean) => [
  styles.bubble,
  named && styles.named,
  { backgroundColor: theme.cardRow, borderColor: theme.border },
  opens && !pressed && { backgroundColor: theme.light ? theme.cardPanel : theme.neutralFill },
  opens && { borderColor: pressed ? theme.cardMuted : theme.controlBorder },
];

/** What a bubble opens, at the end of its words: something in Ghostex, or a pull request. */
function BubbleArrow({ out = false }: { out?: boolean }) {
  const { theme } = useTranscriptEnv();
  return (
    <View style={styles.arrow}>
      <Glyph name={out ? 'arrow-up-right' : 'chevron-right'} size={15} color={theme.cardMuted} />
    </View>
  );
}

/** The line below a bubble: its time, and the check of what the user did, which a tap names. */
function UnderBubble({ time, happened = '' }: { time: string; happened?: string }) {
  const { theme } = useTranscriptEnv();
  return (
    <View style={styles.under}>
      {time.length > 0 ? <Text style={[styles.time, { color: theme.muted }]}>{time}</Text> : null}
      {happened.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={happened}
          hitSlop={12}
          onPress={() => showToast(happened, { kind: 'success' })}
        >
          <Glyph name="circle-check-filled" size={13} color={answeredColor(theme.light)} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** What the user dealt with: its icon and title, a page's picture on top, its time and check below. */
export function InboxCard({
  id,
  icon,
  label,
  title,
  happened,
  picture,
  opens = 'here',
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
  /** What a tap opens: something in Ghostex, a pull request, or nothing. */
  opens?: 'here' | 'pullRequest' | 'nothing';
  onPress(): void;
  onHold(): void;
  onLayout?: (event: LayoutChangeEvent) => void;
  /** Its menu, drawn while the card is held. */
  children?: ReactNode;
}) {
  const { theme } = useTranscriptEnv();
  const find = useRowFind();
  const time = useContext(DeliveredRow) ?? '';
  const named = useContext(UnderName);
  return (
    <View style={styles.checked} onLayout={onLayout}>
      <Pressable
        accessibilityRole={opens === 'nothing' ? undefined : 'button'}
        accessibilityLabel={[label, title, happened].filter((part) => part.length > 0).join(', ')}
        onPress={onPress}
        {...steadyHold(onHold)}
        nativeID={OWNS_HOLD}
        style={({ pressed }) => [
          bubbleStyle(theme, opens !== 'nothing', pressed, named),
          picture !== undefined && styles.pictured,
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
          {opens !== 'nothing' ? <BubbleArrow out={opens === 'pullRequest'} /> : null}
        </View>
        {children}
      </Pressable>
      <UnderBubble time={time} happened={happened} />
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
  const link = str(card, 'link');
  const opens =
    link.length > 0
      ? 'pullRequest'
      : pageUrl.length > 0 || openThread !== null || inboxKeyOf(dispatch, str(card, 'itemId')) !== null
        ? 'here'
        : 'nothing';
  // Its pull request, its Live page, its card in the Inbox while the Inbox still has it, else the
  // thread that sent it.
  const open = () => {
    if (link.length > 0) {
      dispatch({ type: 'openMarkdownLink', href: link, external: false });
      return;
    }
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
      opens={opens}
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

const AVATAR = 24;
const RADIUS = 15;
/** The line below a bubble. */
const UNDER = 20;

const styles = chatTextSheet({
  // Room at the right, so a bubble never reads as the user's own message.
  column: { minWidth: 0, paddingRight: 24 },
  who: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: '100%', minWidth: 0, marginBottom: 6 },
  pressed: { opacity: 0.6 },
  avatar: {
    width: AVATAR,
    height: AVATAR,
    borderRadius: AVATAR / 2,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { flexShrink: 1, minWidth: 0, fontSize: 13, lineHeight: 18, fontWeight: '500', opacity: 0.82 },
  bubble: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    minWidth: 0,
    borderWidth: 1,
    borderRadius: RADIUS,
    overflow: 'hidden',
  },
  named: { borderTopLeftRadius: 5 },
  pictured: { width: 300 },
  picture: { width: '100%', aspectRatio: 1.6 },
  words: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 13, paddingVertical: 8 },
  said: { flexShrink: 1, minWidth: 0 },
  icon: { alignSelf: 'flex-start', paddingTop: 3, marginRight: -2 },
  title: { flexShrink: 1, minWidth: 0, fontSize: 15, lineHeight: 21 },
  arrow: { flexShrink: 0, alignSelf: 'center', marginLeft: 'auto' },
  under: { height: UNDER, flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 4 },
  time: { flexShrink: 0, fontSize: GhostexUiScale.textTime },
  checked: { alignSelf: 'flex-start', maxWidth: '100%', minWidth: 0 },
});
