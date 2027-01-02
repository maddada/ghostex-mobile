/**
 * Ghostex's own prompt queue (`queue.rs` on the computer): the message that goes out next stands on a line at the top
 * of the chat box (`QueueNextLine`), a pill counts what waits, is paused and was not sent (`QueuePill`), and a tap on it
 * opens the whole list over the Inbox (`QueueOverlay`). A phone has no hover, so a message shows only its words and its
 * state; a tap opens it in a sheet with its buttons. Its dots, or holding it, then dragging, move it (`moveQueue`, the
 * drop desktop sends).
 *
 * CDXC:SessionChat 2027-01-01 DECISION:
 * User, of the queue inside the chat box: "i want the text size of the queue stuff to be like the text size of the actual chat box", and "maybe not show it inside the chat box????". Of four designs (Q4130, Q4131) they picked "Button on the chat box" and "Mixed as today", with one change: "we still show the message that's going out next in the top of the chat box itself so it's clear to the user", and then "Build it" on the computer and the phone (Q4139). The pill shows once there is more than the line shows. Supersedes Q3838 and Q3841 (2026-12-30), the one line that opened the list in the keyboard's place; the keyboard now stays as it is. SEE-ALSO: apps/desktop/src/app/native_chat/queue.rs `QUEUE_MENU`.
 */

import { coreText } from '../../../i18n/coreText';
import { t } from '../../../i18n';
import { fill } from '../../../i18n/fill';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { UserAction } from '../../rust/actions';
import type { ChatDocument, QueuedPrompt, QueuedSuggestion } from '../../rust/document';
import { Glyph, type GlyphName } from './icons';
import { Glyph as CardGlyph } from '../cards/icons';
import { PILL_RADIUS } from '../cards/pillShape';
import { suggestionIcon } from '../cards/InboxStatuses';
import { ToneButton } from '../cards/ToneCard';
import { PictureTile } from './AttachmentPreviews';
import { useSheetMount } from '../../../components/common/useSheetMount';
import { Markdown } from '../transcript/markdown/Markdown';
import { Sheet } from './Sheet';
import { useDispatchWithAnswerCancel } from '../transcript/context';
import { PROSE_SIZE, themedStyles, useTranscriptTheme } from '../transcript/theme';
import { InboxCopy } from '../../../copy';
import { GhostexUiScale } from '../../../theme/palette';

/** The chat box's line with the next message, without its hairline. */
const NEXT_LINE = 42;
/** A message in the list, and how many show before it scrolls. */
const ROW_HEIGHT = 42;
const ROWS_SHOWN = 6;
const HEADER_HEIGHT = 44;
/** Between the list and the chat box. */
const LIST_GAP = 4;
/** A finger that rests this long on a message holds it, and can move it. */
const HOLD_MS = 350;
/** The chat box's own line. */
const ROW_TEXT_LINE = 21;
const SUGGESTION_LINE = Math.round(PROSE_SIZE * 1.45);

/**
 * Why a message did not go out, in the chat's one wording for it (core `composer/delivery_card.rs` `plain_reason`):
 * without "Not sent", which the row's state says, and without the instructions its buttons stand for.
 */
function whyNotSent(reason: string | null | undefined): string {
  let text = (reason ?? '').trim().replace(/^Not (sent[.:]|delivered:)\s*/u, '');
  for (const tail of [
    ' Retry, or open Terminal view to check it.',
    ' Open Terminal view to check it.',
    ' Send it again.',
  ]) {
    if (text.endsWith(tail)) text = text.slice(0, -tail.length).trimEnd();
  }
  return text === 'Not sent' ? '' : coreText(text);
}

/** The messages the list draws: a send held during startup is drawn in the transcript. */
export const queueRows = (document: ChatDocument): QueuedPrompt[] =>
  document.queue.capabilities.supported ? document.queue.prompts.filter((prompt) => prompt.startupSend !== true) : [];

/**
 * What a row is known by from the frame its message is queued in: `id` changes when gxserver answers for it, and a
 * finger may be on it then. A core from before `key` has only the id.
 */
const rowKey = (prompt: QueuedPrompt): string => prompt.key ?? prompt.id;

const isPaused = (prompt: QueuedPrompt): boolean => prompt.paused === true && prompt.state !== 'failed';

/** The message that goes out next, which the chat box shows (core `next_in_queue`). */
const nextPrompt = (document: ChatDocument): QueuedPrompt | undefined =>
  queueRows(document).find((prompt) => prompt.next === true);

/** Whether the pill shows: there is more than the chat box's line shows. */
export const queuePillShown = (document: ChatDocument): boolean =>
  queueRows(document).some((prompt) => prompt.next !== true);

/** How much room the queue takes in the chat box, for the Inbox above it (`../cards/SuggestionQueue.tsx` `useKeptListHeight`). */
export const queueLineHeight = (document: ChatDocument | null): number =>
  document === null || nextPrompt(document) === undefined ? 0 : NEXT_LINE + 1;

/** The message's own id while one is shown in the sheet, and the sheet itself. */
function useMessageSheet(document: ChatDocument, dispatch: (action: UserAction) => void) {
  const [opened, setOpened] = useState<string | null>(null);
  const prompt = opened === null ? undefined : queueRows(document).find((row) => rowKey(row) === opened);
  const blocked = typeof document.sendBlockedReason === 'string';
  const sheet = (
    <QueuedMessageSheet
      prompt={prompt}
      actions={
        prompt === undefined
          ? []
          : rowActions(
              prompt,
              document.queue.capabilities,
              blocked,
              document.sendFailureCardPromptId === prompt.id,
            )
      }
      dispatch={dispatch}
      onClose={() => setOpened(null)}
    />
  );
  return { open: (row: QueuedPrompt) => setOpened(rowKey(row)), sheet };
}

// A row gxserver has not answered for yet (core `QUEUEING_PROMPT_ID_PREFIX`) has no id to show it by; a suggestion's
// is known by the suggestion.
const opens = (prompt: QueuedPrompt): boolean =>
  !prompt.id.startsWith('queueing:') || (prompt.suggestions ?? []).length > 0;

/** "+4 lines" and the number of pictures, at a message's right. */
function MessageExtras({ prompt }: { prompt: QueuedPrompt }) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const moreLines = (prompt.fullText ?? '').length > 0 ? (prompt.moreLines ?? '') : '';
  const pictures = prompt.images?.length ?? 0;
  return (
    <>
      {moreLines.length > 0 ? (
        <Text style={styles.mark} numberOfLines={1}>
          {moreLines}
        </Text>
      ) : null}
      {pictures > 0 ? (
        <View style={styles.markRow} accessibilityLabel={prompt.picturesLabel}>
          <Glyph name="photo" size={15} color={P.muted} />
          <Text style={styles.mark}>{pictures}</Text>
        </View>
      ) : null}
    </>
  );
}

/**
 * The top of the chat box under its pills: the message that goes out next. `pill` is the queue's own in a box without a
 * row of pills, and keeps the line up without a next message.
 */
export function QueueNextLine({
  document,
  dispatch: rawDispatch,
  pill = null,
}: {
  document: ChatDocument;
  dispatch: (action: UserAction) => void;
  pill?: ReactNode;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const dispatch = useDispatchWithAnswerCancel(rawDispatch);
  const message = useMessageSheet(document, dispatch);
  const prompt = nextPrompt(document);
  if (prompt === undefined && pill === null) return message.sheet;
  const waitLabel = coreText(prompt?.nextStatus ?? '');
  return (
    <>
      <View style={styles.next}>
        {prompt === undefined ? (
          <View style={styles.grow} />
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t('Next')}: ${prompt.preview}`}
            accessibilityHint="Shows the whole message and its buttons"
            disabled={!opens(prompt)}
            onPress={() => message.open(prompt)}
            style={({ pressed }) => [styles.nextPress, pressed ? styles.pressed : null]}
          >
            {prompt.busy || prompt.arriving === true ? (
              <ActivityIndicator size="small" color={P.muted} style={styles.spinner} />
            ) : (
              <Glyph name="clock" size={16} color={P.muted} />
            )}
            <Text style={styles.mark}>{t('Next')}</Text>
            <Text style={[styles.text, prompt.busy ? styles.textSending : null]} numberOfLines={1}>
              {prompt.preview}
            </Text>
            <MessageExtras prompt={prompt} />
            {waitLabel.length > 0 ? (
              <Text style={[styles.mark, styles.state]} numberOfLines={1}>
                {waitLabel}
              </Text>
            ) : null}
          </Pressable>
        )}
        {pill}
      </View>
      {message.sheet}
    </>
  );
}

/** The pill: a clock with what waits, a pause sign with what is paused, and in red what was not sent. */
export function QueuePill({ document, open, onPress }: { document: ChatDocument; open: boolean; onPress: () => void }) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const prompts = queueRows(document);
  // Each message counts once, as on the computer (native_chat/queue.rs `QueueCounts`).
  const failed = prompts.filter((prompt) => prompt.state === 'failed').length;
  const paused = prompts.filter(isPaused).length;
  const queued = prompts.length - failed - paused;
  const words = [
    queued > 0 ? fill('{count} queued', { count: queued }) : '',
    paused > 0 ? fill('{count} paused', { count: paused }) : '',
    failed > 0 ? fill('{count} not sent', { count: failed }) : '',
  ].filter((part) => part.length > 0);
  const part = (glyph: GlyphName, count: number, icon: string, color: string) =>
    count === 0 ? null : (
      <View style={styles.pillPart}>
        <Glyph name={glyph} size={14} color={icon} />
        <Text style={[styles.pillText, { color }]}>{count}</Text>
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={words.join(', ')}
      accessibilityState={{ expanded: open }}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [styles.pill, pressed || open ? styles.pillPressed : null]}
    >
      {part('clock', queued, P.cardMuted, P.foreground)}
      {part('mode-pause', paused, P.cardMuted, P.cardMuted)}
      {part('alert-triangle', failed, P.error, P.error)}
    </Pressable>
  );
}

/**
 * The whole queue, over the Inbox and, when it is long, the end of the chat; nothing under it moves. `bottom` is the
 * chat box's top edge from the bottom of the view it is drawn in. A tap anywhere else closes it, and so does Back.
 */
export function QueueOverlay({
  document,
  dispatch: rawDispatch,
  bottom,
  onClose,
}: {
  document: ChatDocument;
  dispatch: (action: UserAction) => void;
  bottom: number;
  onClose: () => void;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const insets = useSafeAreaInsets();
  const dispatch = useDispatchWithAnswerCancel(rawDispatch);
  const message = useMessageSheet(document, dispatch);
  // The row a finger holds. The list keeps still meanwhile: iOS scrolls it along with the drag otherwise.
  const [dragged, setDragged] = useState<string | null>(null);
  // How far the list's place is from the window's top: with the keyboard up there is less room than six rows take.
  const foot = useRef<ViewInstance>(null);
  const [room, setRoom] = useState<number | null>(null);
  const measure = () => foot.current?.measureInWindow((_x, y) => setRoom(y - insets.top));
  const closeNow = useRef(onClose);
  closeNow.current = onClose;
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      closeNow.current();
      return true;
    });
    return () => back.remove();
  }, []);
  const prompts = queueRows(document);
  const capabilities = document.queue.capabilities;
  const blocked = typeof document.sendBlockedReason === 'string';
  const canDrag = !blocked && prompts.length > 1 && capabilities.canReorder;
  const most = room === null ? ROWS_SHOWN : Math.max(2, Math.min(ROWS_SHOWN, (room - HEADER_HEIGHT - 12) / ROW_HEIGHT));
  /** The place a row dragged by `dy` drops into: past every row it has crossed the middle of. */
  const dropAt = (from: number, dy: number): number =>
    Math.max(0, Math.min(prompts.length - 1, from + Math.round(dy / ROW_HEIGHT)));
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('Close')}
        onPress={onClose}
        style={styles.outside}
      />
      <View ref={foot} collapsable={false} onLayout={measure} style={[styles.foot, { bottom }]} />
      <View
        accessibilityLabel={fill('{count} queued', { count: prompts.length })}
        style={[styles.overlay, { bottom: bottom + LIST_GAP }]}
      >
        <View style={styles.header}>
          <Glyph name={prompts.every(isPaused) ? 'mode-pause' : 'clock'} size={16} color={P.muted} />
          <Text style={styles.title}>{t('Queue')}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Close')}
            hitSlop={6}
            onPress={onClose}
            style={({ pressed }) => [styles.close, pressed ? styles.pressed : null]}
          >
            <Glyph name="x" size={16} color={P.muted} />
          </Pressable>
        </View>
        <ScrollView
          style={{ height: Math.min(most, prompts.length) * ROW_HEIGHT, flexGrow: 0 }}
          scrollEnabled={dragged === null}
          nestedScrollEnabled
          keyboardShouldPersistTaps="always"
        >
          {prompts.map((prompt, index) => (
            <QueueRow
              key={rowKey(prompt)}
              prompt={prompt}
              index={index}
              dropAt={dropAt}
              canDrag={canDrag}
              dragging={dragged === rowKey(prompt)}
              onDragging={(on) =>
                setDragged((current) => (on ? rowKey(prompt) : current === rowKey(prompt) ? null : current))
              }
              onOpen={() => message.open(prompt)}
              onMove={(to) => {
                const target = prompts[to];
                if (target !== undefined && to !== index)
                  dispatch({ type: 'moveQueue', promptId: prompt.id, targetId: target.id });
              }}
            />
          ))}
        </ScrollView>
      </View>
      {message.sheet}
    </>
  );
}

/**
 * CDXC:SessionChat 2026-11-29 DECISION: User (Q5373): "clicking on anywhere in the queued message line we should see
 * a pop up like this one [the to-do's detail] but it should show the queued prompt text and the images like we show
 * them in teh chat box". The phone's form of the desktop's popup (native_chat/queued_prompt_panel.rs) is the sheet
 * the to-do opens in (WorkCards.tsx), with the whole message and the chat box's own picture tiles; a tile opens the
 * viewer. It closes by itself once the message goes out or is deleted.
 */
type QueuedMessageSheetProps = {
  prompt: QueuedPrompt | undefined;
  /** The row's own buttons (`rowActions`). */
  actions: readonly RowAction[];
  dispatch: (action: UserAction) => void;
  onClose: () => void;
};

function QueuedMessageSheet(props: QueuedMessageSheetProps) {
  const { mounted, done } = useSheetMount(props.prompt !== undefined);
  return mounted ? <QueuedMessageSheetBody {...props} onAfterClose={done} /> : null;
}

function QueuedMessageSheetBody({
  prompt,
  actions,
  dispatch,
  onClose,
  onAfterClose,
}: QueuedMessageSheetProps & { onAfterClose: () => void }) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  // The words marked as a sent prompt's bubble is, so a picture written into them draws as its thumbnail (core
  // `queue_row_detail_markdown`, CDXC:SessionChat 2026-12-05); the tiles are the pictures they do not already draw.
  const marked = prompt?.detailMarkdown ?? '';
  const images = (marked.length > 0 ? prompt?.detailImages : prompt?.images) ?? [];
  const words = (prompt?.detailText ?? '').length > 0 ? (prompt?.detailText ?? '') : (prompt?.text ?? '');
  const status =
    prompt === undefined
      ? ''
      : prompt.state === 'failed'
        ? coreText('Not sent')
        : coreText((prompt.waitLabel ?? '').trim());
  const footButton = ({ name, label, action }: RowAction) => (
    <ToneButton
      key={name}
      label={t(label)}
      kind={name === 'remove' && (prompt?.removeLabel ?? '').length === 0 ? 'danger' : 'secondary'}
      onPress={() => {
        dispatch(action);
        if (name !== 'pause' && name !== 'retry') onClose();
      }}
    />
  );
  // What the row has no room for: why it was not sent, or why it still waits.
  const why =
    prompt === undefined ? '' : prompt.state === 'failed' ? whyNotSent(prompt.errorMessage) : waitReason(prompt);
  return (
    <Sheet
      visible={prompt !== undefined}
      onClose={onClose}
      onAfterClose={onAfterClose}
      title={(prompt?.detailTitle ?? '').length > 0 ? prompt?.detailTitle : t('Queued message')}
      subtitle={status.length > 0 ? status : undefined}
      maxHeight="85%"
    >
      {prompt !== undefined ? (
        <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetContent}>
          {why.length > 0 ? <Text style={styles.why}>{why}</Text> : null}
          {(prompt.suggestions ?? []).length > 0 ? (
            <QueuedSuggestions
              suggestions={prompt.suggestions ?? []}
              going={
                prompt.busy ||
                // The foot's Take back is a single suggestion's own.
                (prompt.suggestions?.length === 1 && actions.some((entry) => entry.name === 'remove'))
              }
              dispatch={dispatch}
            />
          ) : null}
          {marked.length > 0 ? (
            <Markdown
              text={marked}
              realText={typeof prompt.realDetailMarkdown === 'string' ? prompt.realDetailMarkdown : undefined}
              references={prompt.detailReferences}
              color={P.foreground}
              breaks
              strips={false}
            />
          ) : (prompt.suggestions ?? []).length === 0 && words.trim().length > 0 ? (
            <Text style={styles.sheetText} selectable>
              {words}
            </Text>
          ) : null}
          {images.length > 0 ? (
            <View style={styles.sheetPictures}>
              {images.map((_, index) => (
                <PictureTile key={`${prompt.id}:${index}`} images={images} index={index} />
              ))}
            </View>
          ) : null}
        </ScrollView>
      ) : null}
      {actions.length > 0 ? (
        // CDXC:SessionChat 2027-01-01 DECISION: User, of the desktop's popup: "put buttons bottom right here like we do
        // for other cards so i can action on a queued message easier please". Delete stands apart at the left, Send now
        // is the last; all but Pause and Retry close the sheet (queued_prompt_panel.rs `queued_prompt_foot`).
        <View style={styles.sheetFoot}>
          {actions.filter((entry) => entry.name === 'remove').map(footButton)}
          <View style={styles.sheetFootRight}>
            {actions.filter((entry) => entry.name !== 'remove').map(footButton)}
          </View>
        </View>
      ) : null}
    </Sheet>
  );
}

/**
 * What an entry of queued suggestions holds, each with its way back into the Inbox while the entry waits (desktop
 * native_chat/queued_prompt_panel.rs `queued_suggestions`).
 */
function QueuedSuggestions({
  suggestions,
  going,
  dispatch,
}: {
  suggestions: readonly QueuedSuggestion[];
  going: boolean;
  dispatch: (action: UserAction) => void;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  return (
    <View>
      {suggestions.map(({ id, title, suggestionType, comment = '', takeBack }) => (
        <View key={id} style={styles.suggestion}>
          <View style={styles.suggestionIcon}>
            <CardGlyph name={suggestionIcon(suggestionType ?? {})} size={15} color={P.muted} />
          </View>
          <Text style={styles.suggestionTitle}>
            {title}
            {comment.length > 0 ? (
              <Text style={{ color: P.cardMuted }}>{`\n${InboxCopy.yourComment.replace('{comment}', () => comment)}`}</Text>
            ) : null}
          </Text>
          {going ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${coreText(takeBack.label)}: ${title}`}
              hitSlop={{ top: 4, bottom: 4 }}
              onPress={() => dispatch(takeBack.command)}
              style={({ pressed }) => [styles.suggestionBack, pressed ? styles.pressed : null]}
            >
              <Glyph name="arrow-back-up" size={17} color={P.muted} />
            </Pressable>
          )}
        </View>
      ))}
    </View>
  );
}

/** Why gxserver still holds a waiting row, once it has waited about a minute; empty otherwise. */
function waitReason(prompt: QueuedPrompt): string {
  return prompt.state === 'failed' ? '' : coreText((prompt.waitReason ?? '').trim());
}

type RowAction = {
  name: 'retry' | 'edit' | 'pause' | 'send' | 'remove';
  label: string;
  action: UserAction;
};

/**
 * What a queued message can do now, in its sheet's buttons' order. A row on its way to the agent
 * can't be changed any more, so it has none (desktop native_chat/queue.rs `queue_row_actions`).
 */
function rowActions(
  prompt: QueuedPrompt,
  capabilities: ChatDocument['queue']['capabilities'],
  blocked: boolean,
  onCard: boolean,
): RowAction[] {
  if (prompt.busy) return [];
  const failed = prompt.state === 'failed';
  const paused = prompt.paused === true;
  const removeLabel = coreText(prompt.removeLabel ?? '');
  const actions: (RowAction & { show: boolean })[] = [
    {
      name: 'retry',
      label: 'Retry',
      action: { type: 'retryQueue', promptId: prompt.id },
      show: capabilities.canRetry && failed && !onCard && !blocked,
    },
    {
      name: 'edit',
      label: 'Edit',
      action: { type: 'removeQueue', promptId: prompt.id, edit: true },
      show: capabilities.canEdit,
    },
    // CDXC:SessionChat 2026-12-12 DECISION: User: "let me please pause sending a queued item so it stays bottom of
    // queue". Pause / Resume sits beside Send now as on the desktop (native_chat/queue.rs); gxserver keeps a paused row
    // at the bottom and never sends it on its own (session_chat_queue.rs `deliverable_head`).
    {
      name: 'pause',
      label: paused ? 'Resume' : 'Pause',
      action: { type: 'pauseQueue', promptId: prompt.id, paused: !paused },
      show: prompt.canPause === true,
    },
    {
      name: 'send',
      label: 'Send now',
      action: { type: 'sendQueue', promptId: prompt.id },
      show: capabilities.canSendNow && !blocked,
    },
    {
      // Taking queued suggestions out puts them back in the Inbox.
      name: 'remove',
      label: removeLabel.length > 0 ? removeLabel : 'Delete',
      action: { type: 'removeQueue', promptId: prompt.id },
      show: capabilities.canRemove,
    },
  ];
  return actions.filter((entry) => entry.show);
}

function QueueRow({
  prompt,
  index,
  dropAt,
  canDrag,
  dragging,
  onDragging,
  onOpen,
  onMove,
}: {
  prompt: QueuedPrompt;
  index: number;
  dropAt: (from: number, dy: number) => number;
  canDrag: boolean;
  /** A finger holds this row. */
  dragging: boolean;
  onDragging: (on: boolean) => void;
  /** A tap on the row opens its message in the sheet. */
  onOpen: () => void;
  onMove: (to: number) => void;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const failed = prompt.state === 'failed';
  const paused = isPaused(prompt);
  const next = prompt.next === true;
  const offset = useRef(new Animated.Value(0)).current;
  // gxserver has not answered for it yet: its place is not known.
  const arriving = prompt.arriving === true;
  const movable = canDrag && !prompt.busy && !arriving;
  const latest = useRef({ index, dropAt, onMove, onDragging });
  latest.current = { index, dropAt, onMove, onDragging };
  /** The finger rested on the message: the drag that follows moves it. */
  const held = useRef(false);
  const moving = useRef(false);
  const letGo = () => {
    held.current = false;
    moving.current = false;
    offset.setValue(0);
    latest.current.onDragging(false);
  };
  // A row that goes out or gets busy under the finger never hears the finger lift, so it lets go here.
  const letGoNow = useRef(letGo);
  letGoNow.current = letGo;
  useEffect(() => {
    if (!movable) return;
    return () => letGoNow.current();
  }, [movable]);
  const responder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: () => held.current,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        moving.current = true;
      },
      onPanResponderMove: (_, gesture) => {
        if (moving.current) offset.setValue(gesture.dy);
      },
      onPanResponderRelease: (_, gesture) => {
        // Let go already: the row went out or got busy during the drag.
        if (!moving.current) return;
        const { index: from, dropAt: placeFor, onMove: move } = latest.current;
        letGo();
        move(placeFor(from, gesture.dy));
      },
      onPanResponderTerminate: letGo,
    }),
  ).current;

  const hold = () => {
    held.current = true;
    onDragging(true);
  };
  /** Lifted without a drag. One that has started took the touch over and lets go itself. */
  const lifted = () => {
    if (!held.current) return;
    setTimeout(() => {
      if (!moving.current) letGo();
    }, 0);
  };
  const waiting = waitReason(prompt).length > 0 ? coreText(prompt.waitLabel ?? '') : '';
  const label = failed
    ? coreText('Not sent')
    : paused
      ? coreText('Paused')
      : next
        ? t('Next')
        : prompt.state === 'sending'
          ? coreText('Sending')
          : waiting;
  const tone = failed ? P.error : next ? P.foreground : P.muted;
  return (
    <Animated.View
      {...responder.panHandlers}
      style={[
        styles.row,
        dragging ? styles.rowDragging : null,
        { transform: [{ translateY: offset }], zIndex: dragging ? 2 : 0 },
      ]}
    >
      {/* CDXC:SessionChat 2026-11-29 DECISION: User (Q5373) wants a tap anywhere on the row to open the message. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${prompt.preview}${label.length > 0 ? `, ${label}` : ''}. Show the whole message`}
        disabled={!opens(prompt) && !movable}
        delayLongPress={HOLD_MS}
        onPress={() => {
          if (opens(prompt)) onOpen();
        }}
        onLongPress={() => {
          if (movable) hold();
          // Nowhere to move it: a hold is a slow tap.
          else if (opens(prompt)) onOpen();
        }}
        onPressOut={lifted}
        style={({ pressed }) => [styles.rowPress, pressed && !dragging ? styles.pressed : null]}
      >
        {prompt.busy || arriving ? (
          <View style={styles.grip}>
            <ActivityIndicator size="small" color={P.muted} style={styles.spinner} />
          </View>
        ) : (
          <Pressable
            accessible={false}
            disabled={!movable}
            hitSlop={{ top: 4, bottom: 4, left: 8 }}
            onPressIn={hold}
            onPressOut={lifted}
            style={[styles.grip, canDrag ? null : styles.gripOff]}
          >
            <Glyph name="grip-vertical" size={16} color={P.muted} />
          </Pressable>
        )}
        <Text
          style={[styles.text, paused ? styles.textPaused : null, prompt.busy ? styles.textSending : null]}
          numberOfLines={1}
        >
          {prompt.preview}
        </Text>
        <MessageExtras prompt={prompt} />
        {label.length > 0 ? (
          <View style={[styles.markRow, styles.state]}>
            <Glyph name={failed ? 'alert-triangle' : paused ? 'mode-pause' : 'clock'} size={15} color={tone} />
            <Text style={[styles.mark, { color: tone }]} numberOfLines={1}>
              {label}
            </Text>
          </View>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

const useStyles = themedStyles((P) => ({
  next: {
    height: NEXT_LINE + 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 10,
    borderBottomWidth: 1,
    borderBottomColor: P.composerBorder,
  },
  nextPress: {
    flex: 1,
    minWidth: 0,
    height: NEXT_LINE,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 14,
    paddingRight: 4,
  },
  grow: { flex: 1 },
  pressed: { backgroundColor: P.controlPressed },
  /** As large as what is typed in the box. */
  text: { flex: 1, minWidth: 0, color: P.foreground, fontSize: PROSE_SIZE, lineHeight: ROW_TEXT_LINE },
  textPaused: { color: P.muted },
  textSending: { opacity: 0.7 },
  mark: { flexShrink: 1, color: P.muted, fontSize: PROSE_SIZE, lineHeight: ROW_TEXT_LINE },
  markRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  state: { maxWidth: '45%' },
  spinner: { width: 16, height: 16, transform: [{ scale: 0.75 }] },
  pill: {
    height: 25,
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: 8,
    paddingHorizontal: 7,
    borderRadius: PILL_RADIUS,
    borderWidth: 1,
    borderColor: P.ink(0.1),
  },
  pillPressed: { backgroundColor: P.ink(0.08) },
  pillPart: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  pillText: { fontSize: 13, lineHeight: 19, fontVariant: ['tabular-nums'] },
  /** Over the whole chat, whatever this stands in. */
  outside: { position: 'absolute', top: -3000, bottom: -1000, left: -1000, right: -1000 },
  foot: { position: 'absolute', left: 12, right: 12, height: 0 },
  /** The Inbox's width and corners (`NativeComposer.tsx` `dock`). */
  overlay: {
    position: 'absolute',
    left: 12,
    right: 12,
    padding: 4,
    borderRadius: GhostexUiScale.chat,
    borderWidth: 1,
    borderColor: P.border,
    backgroundColor: P.menu,
    overflow: 'hidden',
  },
  header: { height: HEADER_HEIGHT - 4, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 10 },
  title: { flex: 1, color: P.foreground, fontSize: PROSE_SIZE, fontWeight: '600' },
  close: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  row: { height: ROW_HEIGHT, borderRadius: 12 },
  rowPress: {
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 4,
    paddingRight: 10,
    borderRadius: 12,
  },
  rowDragging: { backgroundColor: P.cardPanel },
  grip: { width: 24, height: ROW_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  gripOff: { opacity: 0.35 },
  why: { color: P.muted, fontSize: 13, lineHeight: 18 },
  sheetScroll: { flexGrow: 0 },
  sheetContent: { paddingHorizontal: 16, paddingBottom: 12, gap: 12 },
  sheetText: { color: P.foreground, fontSize: PROSE_SIZE, lineHeight: Math.round(PROSE_SIZE * 1.45) },
  suggestion: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  suggestionIcon: { height: 40, justifyContent: 'center' },
  suggestionTitle: {
    flex: 1,
    minWidth: 0,
    paddingVertical: (40 - SUGGESTION_LINE) / 2,
    color: P.foreground,
    fontSize: PROSE_SIZE,
    lineHeight: SUGGESTION_LINE,
  },
  suggestionBack: { width: 40, height: 40, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  sheetFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: P.ink(0.08),
  },
  sheetFootRight: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 6 },
  sheetPictures: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
}));
