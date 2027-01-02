/**
 * Everything the chat stacks between the transcript and the composer, in desktop's order
 * (`render_composer` in apps/desktop/src/app/native_chat/composer.rs):
 *
 * 1. the composer-not-ready card, or a refused operation's error line,
 * 2. the terminal notice and any secret requests (the core's own cards stand before them: Agent not responding with
 *    the error banners, Branch changed in `PassingLines.tsx`),
 * 3. the async questions,
 * 4. the blocking question, or the card a safety check stop leaves (`SafetyStopCard`).
 *
 * An approval the agent waits on, the session's computer being offline, messages held behind a
 * failed model change and Ghostex Collab's held messages are rows of the dock under this stack
 * instead (gx-chat-core `extras/dock_approvals.rs`, `extras/dock_stack.rs`; `WorkCards.tsx`); who
 * is typing is a line inside the chat box (`composer/BoxNotes.tsx`), and a failed call the agent
 * keeps no record of is a row at the transcript's end (gx-chat-core `transcript/api_errors.rs`).
 *
 * The stack stands above the Inbox (`PassingLines.tsx`), never between it and the composer. Only a question that takes
 * the composer's place stands where the composer was, under the Inbox (`QuestionInBoxPlace`).
 *
 * The incoming draft bar and the session note sit in the same stack on desktop but belong to the
 * composer. While a `question` prompt shows, desktop draws this stack instead of the composer; see
 * `questionReplacesComposer`.
 */

import { useEffect, useLayoutEffect, useRef } from 'react';
import { Platform, ScrollView, StyleSheet, View, type ScrollViewInstance, type ViewInstance } from 'react-native';

import type { ChatDocument } from '../../rust/document';
import { useChatPlacement, useChatViewSize } from '../chatPlacement';
import { useKeyboardRoom } from '../../../components/common/keyboard/keyboardFollow';
import { useKeyboardInset } from '../composer/useKeyboardInset';
import Animated from 'react-native-reanimated';
import type { RustChat } from '../../rust/useRustChat';
import { AsyncQuestionsCard } from './AsyncQuestionsCard';
import { ComposerCards, composerCardsShown } from './ComposerCards';
import { ComposerNotReadyCard } from './ComposerNotReadyCard';
import { arr, obj, str } from './json';
import { NoticeCard } from './NoticeCard';
import { CARD_BAND_SHARE, QuestionCard, questionReplacesComposer, questionRoom } from './QuestionCard';
import { SafetyStopCard } from './SafetyStopCard';
import { SecretRequestCards, secretCardsApart } from './SecretRequestCard';
import type { CardHostAction } from './types';

/**
 * Whether a visible `terminalNotice` is an error/warning/wait issue banner (send failure, agent
 * error, terminal issue, usage limit, sign-in required, memory guard, etc.) rather than an
 * interactive dialog, picker, passthrough, side question, or approval prompt.
 *
 * Mirrors `is_error_terminal_notice` in `packages/gx-chat-core/src/questions/notice_tone.rs`.
 */
export function isErrorTerminalNotice(document: ChatDocument): boolean {
  if (document.noticeVisible !== true || document.approvalInDock === 'notice') return false;
  const notice = obj(document.terminalNotice);
  if (notice === null) return false;
  if (obj(notice.passthrough) !== null) return false;
  const presentation = obj(obj(notice.dialog)?.presentation);
  if (obj(presentation?.picker) !== null || obj(presentation?.sideQuestion) !== null) return false;
  const tone = str(notice, 'tone');
  if (tone === 'error' || tone === 'warning' || tone === 'wait') return true;
  if (tone === 'terminal' || tone === 'approval') return false;
  return obj(notice.dialog) === null;
}

/** Whether any error/issue banner shows above the Inbox dock (`NativeChatErrorCards`). */
export function chatErrorCardsShown(document: ChatDocument): boolean {
  return (
    typeof document.operationError === 'string' ||
    isErrorTerminalNotice(document) ||
    composerCardsShown(document, true)
  );
}

/** Whether the stack draws the question card: not a question that takes the composer's place. */
function questionInStack(document: ChatDocument): boolean {
  return (
    document.questionCard?.visible === true &&
    document.approvalInDock !== 'prompt' &&
    !questionReplacesComposer(document)
  );
}

/** Whether the non-error card stack (`NativeChatCards`) draws anything. */
export function chatCardsShown(document: ChatDocument): boolean {
  const nonErrorNotice =
    obj(document.terminalNotice) !== null &&
    document.noticeVisible === true &&
    document.approvalInDock !== 'notice' &&
    !isErrorTerminalNotice(document);
  return (
    nonErrorNotice ||
    secretCardsApart(document).length > 0 ||
    typeof document.asyncQuestions?.question?.key === 'string' ||
    obj(document.safetyStop) !== null ||
    questionInStack(document)
  );
}

/** Whether any card stands under the error banners: the stack, Branch changed before it (`PassingLines.tsx`), or the question in the composer's place. */
export function cardsUnderErrorsShown(document: ChatDocument): boolean {
  return chatCardsShown(document) || composerCardsShown(document, false) || questionReplacesComposer(document);
}

export type NativeChatCardsProps = {
  chat: RustChat;
  /** The app-shell actions a card offers (Terminal View, Switch account, Pick model). Without it those buttons are not drawn. */
  onHostAction?: CardHostAction;
};

/**
 * Error and issue banners stacked ABOVE the coordinator Inbox dock: send/operation refusals first,
 * then error/warning/wait terminal notices (usage limits, agent errors, terminal issues).
 */
export function NativeChatErrorCards({
  chat,
  onHostAction,
  gapBelow = 0,
}: NativeChatCardsProps & { gapBelow?: number }) {
  const { height } = useChatViewSize();
  const band = useRef<ScrollViewInstance>(null);
  const revealMenu = useRef(false);
  const document = chat.state?.document ?? null;
  if (document === null || !chatErrorCardsShown(document)) return null;
  const errorNotice = isErrorTerminalNotice(document);
  /*
   * CDXC:AgentProviders 2026-11-28 WHY:
   * 12.5.0 smoke on the iPhone Duo: the out-of-usage card's "Choose what to do" showed 3 of its 7 rows. The band
   * shrinks to the room left above the chat box and the menu opened below what it showed, with nothing to say the rest
   * was there. Opening the menu now scrolls the band to its end, as the card band below already keeps its newest card
   * in view, so the rows come into view and the rest of the card scrolls back.
   */
  return (
    <ScrollView
      ref={band}
      onContentSizeChange={() => {
        if (!revealMenu.current) return;
        revealMenu.current = false;
        band.current?.scrollToEnd({ animated: true });
      }}
      style={[styles.band, { maxHeight: height * CARD_BAND_SHARE }]}
      contentContainerStyle={[styles.errorStack, { paddingBottom: gapBelow }]}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
    >
      <ComposerNotReadyCard chat={chat} document={document} onHostAction={onHostAction} />
      {/* Agent not responding (gx-chat-core `extras/composer_cards.rs`). */}
      <ComposerCards chat={chat} document={document} warnings onHostAction={onHostAction} />
      {errorNotice ? (
        <NoticeCard
          chat={chat}
          document={document}
          onHostAction={onHostAction}
          onActionMenuOpen={() => {
            revealMenu.current = true;
          }}
        />
      ) : null}
    </ScrollView>
  );
}

export function NativeChatCards({ chat, onHostAction }: NativeChatCardsProps) {
  const { height } = useChatViewSize();
  const band = useRef<ScrollViewInstance>(null);
  const document = chat.state?.document ?? null;
  if (document === null) return null;
  if (!chatCardsShown(document)) return null;
  const nonErrorNotice = document.approvalInDock !== 'notice' && !isErrorTerminalNotice(document);
  return (
    // A phone is short: several cards at once scroll inside a band so the transcript keeps its room.
    // When the band overflows, the newest card (nearest the Inbox) stays in view.
    <ScrollView
      ref={band}
      onContentSizeChange={() => band.current?.scrollToEnd({ animated: false })}
      style={[styles.band, { maxHeight: height * CARD_BAND_SHARE }]}
      contentContainerStyle={styles.stack}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
    >
      {/* Error/issue notices stack above these (`NativeChatErrorCards`). */}
      {nonErrorNotice ? <NoticeCard chat={chat} document={document} onHostAction={onHostAction} /> : null}
      <SecretRequestCards chat={chat} document={document} />
      <AsyncQuestionsCard chat={chat} document={document} />
      {questionInStack(document) ? <QuestionCard chat={chat} document={document} /> : null}
      <SafetyStopCard chat={chat} document={document} />
    </ScrollView>
  );
}

/**
 * The question that takes the composer's place, right under the Inbox, over the keyboard as the composer is: it lifts
 * itself, on Android frame by frame (`KeyboardLiftedView.tsx` does the same for the composer).
 */
export function QuestionInBoxPlace({
  chat,
  document,
  gapBelow,
  bottomRoom,
  columnSpace,
  dockLeast,
  onDockGivesWay,
  onHeight,
}: {
  chat: RustChat;
  document: ChatDocument;
  /** The room under it. */
  gapBelow: number;
  /** What the screen keeps under that, for the gesture bar. */
  bottomRoom: number;
  /** The chat's column from the top of the transcript down, once measured. */
  columnSpace: number | undefined;
  /** What the Inbox above it keeps. */
  dockLeast: number;
  /** Told whether the Inbox is to leave its room to the question (`questionRoom`), and false as it goes. */
  onDockGivesWay: (givesWay: boolean) => void;
  /** Told how tall it is, and 0 as it goes: the open Inbox leaves it that room. */
  onHeight: (height: number) => void;
}) {
  const { height } = useChatViewSize();
  const { inPane } = useChatPlacement();
  const band = useRef<ScrollViewInstance>(null);
  // On iOS scrollToEnd sees the old height while the keyboard animates. Put offset zero at
  // the bottom like the transcript, so the buttons stay anchored throughout the resize.
  // Android scrolls focused fields into view itself and needs ordinary scroll coordinates.
  const fromBottom = Platform.OS === 'ios' && styles.fromBottom;
  const showAnswer = () => {
    if (fromBottom) band.current?.scrollTo({ y: 0, animated: false });
    else band.current?.scrollToEnd({ animated: false });
  };
  const anchor = useRef<ViewInstance>(null);
  const keyboard = useKeyboardInset(anchor);
  // A pane ends at the keyboard already. Over it the card keeps the stack's gap.
  // On Android it moves with the keyboard (`keyboardFollow.tsx`), from above the room the screen keeps under it.
  const follows = useKeyboardRoom('paddingBottom', STACK_GAP - gapBelow - bottomRoom, 0);
  const lift = follows !== null ? follows.room : inPane || keyboard.inset <= 0 ? 0 : keyboard.inset + STACK_GAP - gapBelow;
  const { room, dockGivesWay } = questionRoom(height, (columnSpace ?? height) - lift, dockLeast);
  useLayoutEffect(() => onDockGivesWay(dockGivesWay), [onDockGivesWay, dockGivesWay]);
  useLayoutEffect(() => () => onDockGivesWay(false), [onDockGivesWay]);
  useEffect(() => () => onHeight(0), [onHeight]);
  return (
    <Animated.View
      ref={anchor as never}
      style={[styles.boxPlace, follows?.style ?? { paddingBottom: lift }]}
      onLayout={(event) => {
        keyboard.onAnchorLayout();
        onHeight(Math.round(event.nativeEvent.layout.height));
      }}
    >
      <ScrollView
        ref={band}
        onLayout={showAnswer}
        onContentSizeChange={showAnswer}
        style={[styles.band, { maxHeight: room }, fromBottom]}
        contentContainerStyle={[styles.stack, { paddingBottom: gapBelow }, fromBottom]}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
      >
        <QuestionCard
          chat={chat}
          document={document}
          maxHeight={Math.max(0, room - STACK_GAP - gapBelow)}
        />
      </ScrollView>
    </Animated.View>
  );
}

/**
 * CDXC:SessionChat 2026-10-23 DECISION:
 * User: "please make the gap at B match the gap at A (for all similar cases also for cards that appear above the chat view composer": every gap in the stack above the composer is the stack's 8px gap. The composer brings 6 of the gap under the stack (`NativeComposer.tsx` `root.paddingTop`), the stack's last member the rest. Desktop: `WORKING_CARD_GAP` in apps/desktop/src/app/native_chat/working_card.rs.
 */
export const STACK_GAP = 8;
export const COMPOSER_TOP_PADDING = 6;

const styles = StyleSheet.create({
  fromBottom: { transform: [{ scaleY: -1 }] },
  boxPlace: {
    width: '100%',
    flexShrink: 1,
  },
  band: {
    flexGrow: 0,
    width: '100%',
  },
  errorStack: {
    width: '100%',
    gap: STACK_GAP,
    paddingHorizontal: 12,
    paddingTop: STACK_GAP,
  },
  stack: {
    width: '100%',
    gap: STACK_GAP,
    paddingHorizontal: 12,
    paddingTop: STACK_GAP,
  },
});
