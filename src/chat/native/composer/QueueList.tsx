/**
 * Ghostex's own prompt queue (`queue.rs` on the computer): a message, a queued suggestion being one too, has its words
 * on one row and its state with Edit / Pause / Send now / Delete on the row under them. Why a message was not sent
 * stands whole under it. A phone has no hover, so the buttons stay on screen. Holding a message, then dragging, moves
 * it (`moveQueue`, the drop desktop sends).
 *
 * The chat box has one line for all of them (`QueueLine`), and they open in the keyboard's place (`QueuePanelList`,
 * `useQueuePanel.ts` with the user's words). Only a Live page's own box has the messages in it (`QueueList`).
 */

import { coreText } from '../../../i18n/coreText';
import { t } from '../../../i18n';
import { fill } from '../../../i18n/fill';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, PanResponder, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { create } from 'zustand';

import type { UserAction } from '../../rust/actions';
import type { ChatDocument, QueuedPrompt, QueuedSuggestion } from '../../rust/document';
import { Glyph, type GlyphName } from './icons';
import { Glyph as CardGlyph } from '../cards/icons';
import { suggestionIcon } from '../cards/InboxStatuses';
import { ToneButton } from '../cards/ToneCard';
import { PictureTile } from './AttachmentPreviews';
import { useSheetMount } from '../../../components/common/useSheetMount';
import { Markdown } from '../transcript/markdown/Markdown';
import { Sheet } from './Sheet';
import { useDispatchWithAnswerCancel } from '../transcript/context';
import { PROSE_SIZE, themedStyles, useTranscriptTheme } from '../transcript/theme';
import { InboxCopy } from '../../../copy';
import { GhostexUiScale, colorWithOpacity } from '../../../theme/palette';

/** A message in the chat box, and what one counts as until it is drawn. */
const ROW_HEIGHT = 62;
const ROW_GAP = 4;
/** The same in the keyboard's place. */
const PANEL_GAP = 6;
const LIST_FOOT = 6;
/** What the chat box puts under the list (`NativeComposer.tsx` `cardBody`). */
export const LIST_GAP = 6;
/** The rows scroll past this, so the box never covers the chat. */
const LIST_MOST = 190;
/** The folded queue's one line. */
const FOLDED_HEIGHT = 38;
/** A finger that rests this long on a message holds it, and can move it. */
const HOLD_MS = 350;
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
 * finger may be on its buttons then. A core from before `key` has only the id.
 */
const rowKey = (prompt: QueuedPrompt): string => prompt.key ?? prompt.id;

/** How tall each row on screen is, by its `rowKey`: rows grow with their words. */
const useRowHeights = create<Readonly<Record<string, number>>>(() => ({}));

function setRowHeight(id: string, height: number | null): void {
  const { [id]: was, ...rest } = useRowHeights.getState();
  if (was === (height ?? undefined)) return;
  useRowHeights.setState(height === null ? rest : { ...rest, [id]: height }, true);
}

/** How much room the queue takes in the chat box, for the Inbox above it (`../cards/SuggestionQueue.tsx` `useKeptListHeight`). */
export const queueLineHeight = (document: ChatDocument | null): number =>
  document === null || queueRows(document).length === 0 ? 0 : FOLDED_HEIGHT + LIST_GAP;

/** The folded queue: how many messages wait, how many are paused, and how many were not sent. */
export function QueueLine({ document, open, onPress }: { document: ChatDocument; open: boolean; onPress: () => void }) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const prompts = queueRows(document);
  // Each message counts once, as on the computer (native_chat/queue.rs `queue_line`).
  const failed = prompts.filter((prompt) => prompt.state === 'failed').length;
  const paused = prompts.filter((prompt) => prompt.paused === true && prompt.state !== 'failed').length;
  const queued = prompts.length - failed - paused;
  const waiting = [
    queued > 0 ? fill('{count} queued', { count: queued }) : '',
    paused > 0 ? fill('{count} paused', { count: paused }) : '',
  ].filter((part) => part.length > 0);
  const notSent = failed > 0 ? fill('{count} not sent', { count: failed }) : '';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[...waiting, notSent].filter((part) => part.length > 0).join(', ')}
      accessibilityState={{ expanded: open }}
      hitSlop={{ bottom: 4 }}
      onPress={onPress}
      style={({ pressed }) => [styles.folded, pressed ? styles.actionPressed : null]}
    >
      <Glyph name="stack-push" size={16} color={P.muted} />
      {waiting.map((part, index) => (
        <Text key={part} style={index === 0 ? styles.foldedCount : styles.foldedPart} numberOfLines={1}>
          {part}
        </Text>
      ))}
      {failed > 0 ? (
        <Text style={[styles.foldedPart, styles.foldedFailed]} numberOfLines={1}>
          {notSent}
        </Text>
      ) : null}
      <View style={styles.foldedChevron}>
        <Glyph name={open ? 'chevron-down' : 'chevron-up'} size={17} color={P.muted} />
      </View>
    </Pressable>
  );
}

/** The whole queue in the keyboard's place, under the chat box. */
export function QueuePanelList({
  document,
  dispatch,
  height,
  bottomInset,
}: {
  document: ChatDocument;
  dispatch: (action: UserAction) => void;
  height: number;
  /** The gesture bar's or home indicator's room, which the last message scrolls clear of. */
  bottomInset: number;
}) {
  const styles = useStyles();
  return (
    <View style={[styles.panel, { height }]}>
      <QueueList document={document} dispatch={dispatch} panelInset={bottomInset} />
    </View>
  );
}

export function QueueList({
  document,
  dispatch: rawDispatch,
  panelInset,
}: {
  document: ChatDocument;
  dispatch: (action: UserAction) => void;
  /** In the keyboard's place: the rows fill it, with larger buttons, and end this far above its bottom. */
  panelInset?: number;
}) {
  const inPanel = panelInset !== undefined;
  const styles = useStyles();
  const dispatch = useDispatchWithAnswerCancel(rawDispatch);
  // The row whose status chip was tapped or held: its full sentence shows under the list.
  const [shown, setShown] = useState<{ id: string; part: RowDetail } | null>(null);
  // The row whose message shows in the sheet (a tap on the row).
  const [opened, setOpened] = useState<string | null>(null);
  // The row a finger holds. The list keeps still meanwhile: iOS scrolls it along with the drag otherwise.
  const [dragged, setDragged] = useState<string | null>(null);
  const prompts = queueRows(document);
  const capabilities = document.queue.capabilities;
  if (prompts.length === 0) return null;
  const blocked = typeof document.sendBlockedReason === 'string';
  const canDrag = !blocked && prompts.length > 1 && capabilities.canReorder;
  // The sentence sits under the list; the chip in the row says the short form (desktop: the chip's tooltip, queue.rs).
  const shownPrompt = shown === null ? undefined : prompts.find((prompt) => prompt.id === shown.id);
  const detail = shown === null || shownPrompt === undefined ? '' : waitReason(shownPrompt);
  const openedPrompt = opened === null ? undefined : prompts.find((prompt) => prompt.id === opened);
  /** The place a row dragged by `dy` drops into: past every row it has crossed the middle of. */
  const dropAt = (from: number, dy: number): number => {
    const heights = useRowHeights.getState();
    const way = Math.sign(dy);
    let left = Math.abs(dy);
    let to = from;
    for (let next = prompts[to + way]; way !== 0 && next !== undefined; next = prompts[to + way]) {
      const step = (heights[rowKey(next)] ?? ROW_HEIGHT) + (inPanel ? PANEL_GAP : ROW_GAP);
      if (left < step / 2) break;
      left -= step;
      to += way;
    }
    return to;
  };
  return (
    <View
      style={[styles.list, inPanel ? styles.fill : null]}
      accessibilityLabel={fill('{count} queued', { count: prompts.length })}
    >
      <ScrollView
        style={inPanel ? styles.fill : styles.rows}
        contentContainerStyle={[
          styles.rowsContent,
          inPanel ? [styles.panelRows, { paddingBottom: 12 + panelInset }] : null,
        ]}
        nestedScrollEnabled
        scrollEnabled={dragged === null}
        keyboardShouldPersistTaps="always"
      >
        {prompts.map((prompt, index) => (
          <QueueRow
            key={rowKey(prompt)}
            prompt={prompt}
            index={index}
            dropAt={dropAt}
            canDrag={canDrag}
            inPanel={inPanel}
            dragging={dragged === prompt.id}
            onDragging={(on) => setDragged((current) => (on ? prompt.id : current === prompt.id ? null : current))}
            blocked={blocked}
            capabilities={capabilities}
            onCard={document.sendFailureCardPromptId === prompt.id}
            shownPart={shown?.id === prompt.id ? shown.part : null}
            onDetailPress={(part, hold) =>
              setShown((current) =>
                current?.id === prompt.id && current.part === part && !hold ? null : { id: prompt.id, part },
              )
            }
            onOpen={() => setOpened(prompt.id)}
            onMove={(to) => {
              const target = prompts[to];
              if (target !== undefined && to !== index)
                dispatch({ type: 'moveQueue', promptId: prompt.id, targetId: target.id });
            }}
            dispatch={dispatch}
          />
        ))}
      </ScrollView>
      {detail.length > 0 ? (
        <Text
          style={[styles.waitReason, inPanel ? [styles.panelReason, { paddingBottom: 8 + panelInset }] : null]}
          accessibilityRole="text"
        >
          {detail}
        </Text>
      ) : null}
      <QueuedMessageSheet
        prompt={openedPrompt}
        actions={
          openedPrompt === undefined
            ? []
            : rowActions(openedPrompt, capabilities, blocked, document.sendFailureCardPromptId === openedPrompt.id)
        }
        dispatch={dispatch}
        onClose={() => setOpened(null)}
      />
    </View>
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
              style={({ pressed }) => [styles.suggestionBack, pressed ? styles.actionPressed : null]}
            >
              <Glyph name="arrow-back-up" size={17} color={P.muted} />
            </Pressable>
          )}
        </View>
      ))}
    </View>
  );
}

/** What a press on a row's status chip shows under the list: its sentence. */
type RowDetail = 'wait';

/** Why gxserver still holds a waiting row, once it has waited about a minute; empty otherwise. */
function waitReason(prompt: QueuedPrompt): string {
  return prompt.state === 'failed' ? '' : coreText((prompt.waitReason ?? '').trim());
}

type RowAction = {
  name: 'retry' | 'edit' | 'pause' | 'send' | 'remove';
  glyph: GlyphName;
  label: string;
  action: UserAction;
  words?: boolean;
};

/**
 * What a queued message can do now, in its buttons' order: the row's and its sheet's. A row on its way to the agent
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
      glyph: 'refresh',
      label: 'Retry',
      action: { type: 'retryQueue', promptId: prompt.id },
      show: capabilities.canRetry && failed && !onCard && !blocked,
      words: true,
    },
    {
      name: 'edit',
      glyph: 'pencil',
      label: 'Edit',
      action: { type: 'removeQueue', promptId: prompt.id, edit: true },
      show: capabilities.canEdit,
    },
    // CDXC:SessionChat 2026-12-12 DECISION: User: "let me please pause sending a queued item so it stays bottom of
    // queue". Pause / Resume sits beside Send now as on the desktop (native_chat/queue.rs); gxserver keeps a paused row
    // at the bottom and never sends it on its own (session_chat_queue.rs `deliverable_head`).
    {
      name: 'pause',
      glyph: paused ? 'player-play' : 'mode-pause',
      label: paused ? 'Resume' : 'Pause',
      action: { type: 'pauseQueue', promptId: prompt.id, paused: !paused },
      show: prompt.canPause === true,
      words: true,
    },
    {
      name: 'send',
      glyph: 'arrow-up',
      label: 'Send now',
      action: { type: 'sendQueue', promptId: prompt.id },
      show: capabilities.canSendNow && !blocked,
    },
    {
      // Taking queued suggestions out puts them back in the Inbox.
      name: 'remove',
      glyph: removeLabel.length > 0 ? 'arrow-back-up' : 'trash',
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
  inPanel,
  dragging,
  onDragging,
  blocked,
  capabilities,
  onCard,
  shownPart,
  onDetailPress,
  onOpen,
  onMove,
  dispatch,
}: {
  prompt: QueuedPrompt;
  index: number;
  dropAt: (from: number, dy: number) => number;
  canDrag: boolean;
  inPanel: boolean;
  /** A finger holds this row. */
  dragging: boolean;
  onDragging: (on: boolean) => void;
  blocked: boolean;
  capabilities: ChatDocument['queue']['capabilities'];
  /** The card that stands for this failed row is showing, with its own Retry. */
  onCard: boolean;
  /** Which of this row's details shows under the list, if any. */
  shownPart: RowDetail | null;
  /** A tap toggles a detail; a hold (`hold`) shows it. */
  onDetailPress: (part: RowDetail, hold: boolean) => void;
  /** A tap on the row opens its message in the sheet. */
  onOpen: () => void;
  onMove: (to: number) => void;
  dispatch: (action: UserAction) => void;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const busy = prompt.busy;
  const failed = prompt.state === 'failed';
  const paused = prompt.paused === true;
  const reason = waitReason(prompt);
  const label =
    coreText((prompt.waitLabel ?? '').trim()) ||
    coreText(failed ? 'Not sent' : paused ? 'Paused' : prompt.state === 'sending' ? 'Sending' : 'Waiting');
  const moreLines = prompt.moreLines ?? '';
  const fullText = prompt.fullText ?? '';
  const pictures = prompt.images?.length ?? 0;
  // A row gxserver has not answered for yet (core `QUEUEING_PROMPT_ID_PREFIX`) has no id to show it by; a suggestion's
  // is known by the suggestion.
  const opens = !prompt.id.startsWith('queueing:') || (prompt.suggestions ?? []).length > 0;
  const offset = useRef(new Animated.Value(0)).current;
  // gxserver has not answered for it yet: its buttons work, only its place is not known.
  const arriving = prompt.arriving === true;
  const movable = canDrag && !busy && !arriving;
  const latest = useRef({ index, dropAt, onMove, onDragging });
  latest.current = { index, dropAt, onMove, onDragging };
  const key = rowKey(prompt);
  useEffect(() => () => setRowHeight(key, null), [key]);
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

  const actions = rowActions(prompt, capabilities, blocked, onCard);
  const why = failed ? whyNotSent(prompt.errorMessage) : '';
  return (
    <Animated.View
      {...responder.panHandlers}
      onLayout={(event) => setRowHeight(key, event.nativeEvent.layout.height)}
      style={[
        styles.row,
        inPanel ? styles.rowInPanel : null,
        paused ? styles.rowPaused : null,
        dragging ? styles.rowDragging : null,
        { transform: [{ translateY: offset }], zIndex: dragging ? 2 : 0 },
      ]}
    >
      {/* CDXC:SessionChat 2026-11-29 DECISION: User (Q5373) wants a tap anywhere on the row to open the message. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${prompt.preview}. Show the whole message`}
        disabled={opens === false && !movable}
        delayLongPress={HOLD_MS}
        onPress={() => {
          if (opens) onOpen();
        }}
        onLongPress={() => {
          if (!movable) {
            // Nowhere to move it: a hold is a slow tap.
            if (opens) onOpen();
            return;
          }
          held.current = true;
          onDragging(true);
        }}
        onPressOut={() => {
          // Lifted without a drag. One that has started took the touch over and lets go itself.
          if (!held.current) return;
          setTimeout(() => {
            if (!moving.current) letGo();
          }, 0);
        }}
        style={({ pressed }) => (pressed ? styles.bodyPressed : null)}
      >
        <Text style={[styles.text, prompt.state === 'sending' ? styles.textSending : null]} numberOfLines={1}>
          {prompt.preview}
        </Text>
        {/* The words' row and this one never share a line, so no state, number or button can lie over the words. */}
        <View style={styles.under}>
          <View style={styles.facts}>
            {/* CDXC:SessionChat 2026-11-25 DECISION: User (Q4865): the state is short, worded by gxserver (`waitLabel`,
              wait_reason.rs) as on the desktop, and its sentence shows on a tap (the desktop's tooltip). */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={reason.length > 0 ? reason : label}
              accessibilityState={{ expanded: shownPart === 'wait' }}
              disabled={reason.length === 0}
              hitSlop={6}
              onPress={() => onDetailPress('wait', false)}
              style={styles.state}
            >
              {busy || arriving ? (
                <ActivityIndicator size="small" color={P.muted} style={styles.spinner} />
              ) : (
                <Glyph
                  name={failed ? 'alert-triangle' : paused ? 'mode-pause' : 'clock'}
                  size={13}
                  color={failed ? P.error : P.muted}
                />
              )}
              <Text style={[styles.stateText, failed ? styles.foldedFailed : null]} numberOfLines={1}>
                {label}
              </Text>
            </Pressable>
            {pictures > 0 ? (
              <View style={styles.pictures} accessibilityLabel={prompt.picturesLabel}>
                <Glyph name="photo" size={13} color={P.muted} />
                <Text style={styles.stateText}>{pictures}</Text>
              </View>
            ) : null}
            {moreLines.length > 0 && fullText.length > 0 ? (
              <Text style={styles.moreLinesText} numberOfLines={1}>
                {moreLines}
              </Text>
            ) : null}
          </View>
          <View style={styles.actions}>
            {actions
              .map((entry) => (
                <Pressable
                  key={entry.glyph === 'player-play' ? 'mode-pause' : entry.glyph}
                  accessibilityRole="button"
                  accessibilityLabel={t(entry.label)}
                  hitSlop={{ top: 4, bottom: 4 }}
                  onPress={() => dispatch(entry.action)}
                  style={({ pressed }) => [
                    styles.action,
                    inPanel ? styles.actionInPanel : null,
                    pressed ? styles.actionPressed : null,
                  ]}
                >
                  <Glyph name={entry.glyph} size={inPanel ? 17 : 15} color={P.muted} />
                  {inPanel && entry.words === true ? (
                    <Text style={styles.actionText} numberOfLines={1}>
                      {t(entry.label)}
                    </Text>
                  ) : null}
                </Pressable>
              ))}
          </View>
        </View>
      </Pressable>
      {why.length > 0 ? <Text style={styles.errorText}>{why}</Text> : null}
    </Animated.View>
  );
}

const useStyles = themedStyles((P) => ({
  /** From edge to edge of the box, right under its strip (`cardBody`'s own padding taken back). */
  folded: {
    minHeight: FOLDED_HEIGHT,
    marginTop: -10,
    marginHorizontal: -14,
    paddingLeft: 16,
    paddingRight: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: P.border,
  },
  foldedCount: { flexShrink: 1, color: P.foreground, fontSize: 13.5, fontWeight: '500' },
  foldedPart: { flexShrink: 1, color: P.muted, fontSize: 13.5 },
  foldedFailed: { color: P.error },
  foldedChevron: { marginLeft: 'auto' },
  panel: { backgroundColor: P.cardPanel },
  panelRows: { paddingTop: 10, paddingHorizontal: 12, gap: PANEL_GAP },
  panelReason: { paddingHorizontal: 24, paddingTop: 4 },
  fill: { flex: 1 },
  list: { gap: ROW_GAP },
  rows: { flexGrow: 0, flexShrink: 0, maxHeight: LIST_MOST },
  rowsContent: { gap: ROW_GAP, paddingBottom: LIST_FOOT },
  row: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'transparent',
    paddingLeft: 11,
    paddingRight: 4,
    paddingTop: 6,
    backgroundColor: P.panel,
  },
  rowInPanel: { paddingTop: 8, paddingBottom: 2 },
  rowPaused: { borderStyle: 'dashed', borderColor: P.border, backgroundColor: 'transparent' },
  rowDragging: { backgroundColor: P.cardPanel, borderColor: P.border, opacity: 0.95 },
  bodyPressed: { opacity: 0.7 },
  text: { paddingRight: 7, color: P.foreground, fontSize: 14, lineHeight: 20 },
  textSending: { opacity: 0.7 },
  /** The state on the left, the buttons on the right; they take a row each where both don't fit. */
  under: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8 },
  facts: { flexGrow: 1, flexShrink: 1, maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 10 },
  state: { flexShrink: 1, minHeight: 28, flexDirection: 'row', alignItems: 'center', gap: 5 },
  stateText: { flexShrink: 1, color: P.muted, fontSize: 12 },
  spinner: { width: 13, height: 13, transform: [{ scale: 0.65 }] },
  pictures: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  moreLinesText: { flexShrink: 1, color: P.muted, fontSize: 12 },
  actions: { marginLeft: 'auto', maxWidth: '100%', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end' },
  action: {
    minWidth: 36,
    height: 32,
    borderRadius: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  actionInPanel: { minWidth: 40, minHeight: 36, height: undefined, paddingHorizontal: 9 },
  actionText: { flexShrink: 1, color: P.muted, fontSize: 13 },
  actionPressed: { backgroundColor: P.controlPressed },
  errorText: { paddingRight: 8, paddingBottom: 8, color: P.cardMuted, fontSize: 12, lineHeight: 16 },
  waitReason: { color: P.muted, fontSize: 11.5, paddingHorizontal: 11 },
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
