/**
 * The lines that come and go around the chat box (a switch that waits, "Couldn't attach", the typed `/clear` that
 * waits, Dictate's row), drawn above the Inbox instead of between it and the chat box.
 *
 * CDXC:Inbox 2026-12-31 DECISION: User, of "Updating" under the Inbox: "We should never, ever, ever show something
 * between the inbox area and the chat box. They are always together. You are showing me updating here between them. This
 * is wrong. Move updating to be above the inbox, please." So while the chat has an Inbox, the order over the chat box is
 * fixed: errors, the cards that say something (`ComposerCards`), Switching to Terminal-based, Couldn't attach, the
 * waiting `/clear`, Dictate, the activity line, the Inbox, the chat box. The Inbox and the chat box keep their places as
 * a line comes or goes; the messages give the room. The desktop: `passing` in
 * apps/desktop/src/app/native_chat/composer.rs.
 *
 * The chat box owns some of these lines (`NativeComposer`) and the screen draws the Inbox, so the box hands them over
 * through `PassingPlace`. Without a place (no Inbox, a Live page's box) they stay on the box.
 */

import { createContext, useContext, useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

import type { ChatDocument } from '../../rust/document';
import type { RustChat } from '../../rust/useRustChat';
import { useChatViewSize } from '../chatPlacement';
import { ComposerCards, composerCardsShown } from './ComposerCards';
import { CARD_BAND_SHARE } from './QuestionCard';
import type { CardHostAction } from './types';

/** The stack's gap (`STACK_GAP` in `NativeChatCards.tsx`, which reaches this file through the cards). */
const GAP = 8;

/** Where the chat box's own lines are drawn. It holds them itself, so a new line redraws its place and not the screen, which would draw the box and its lines again without end. */
export type PassingPlace = {
  show(lines: ReactNode): void;
  current(): ReactNode;
  subscribe(changed: () => void): () => void;
};

export function passingPlace(): PassingPlace {
  let lines: ReactNode = null;
  const listeners = new Set<() => void>();
  return {
    show(next) {
      if (next === lines) return;
      lines = next;
      for (const changed of listeners) changed();
    },
    current: () => lines,
    subscribe(changed) {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
  };
}

/** The place above the Inbox; null while there is no Inbox. */
export const PassingPlaceContext = createContext<PassingPlace | null>(null);

/** The chat box's lines (null for none): above the Inbox, or right here without one. */
export function PassingFromBox({ lines }: { lines: ReactNode }) {
  const place = useContext(PassingPlaceContext);
  useLayoutEffect(() => place?.show(lines), [place, lines]);
  useLayoutEffect(() => () => place?.show(null), [place]);
  return place === null ? lines : null;
}

/** Right above the Inbox (`WorkDock`), whose own top padding is the gap under the last line. */
export function PassingLines({
  place,
  chat,
  document,
  switching,
  onHostAction,
  onHeight,
}: {
  place: PassingPlace;
  chat: RustChat;
  document: ChatDocument;
  /** "Switching to Terminal-based", or null. */
  switching: ReactNode;
  onHostAction?: CardHostAction | undefined;
  /** Told the lines' height, 0 without any: the open Inbox leaves them that room. */
  onHeight: (height: number) => void;
}) {
  const fromBox = useSyncExternalStore(place.subscribe, place.current);
  const cards = composerCardsShown(document, false);
  const { height } = useChatViewSize();
  return (
    <View style={styles.lines} onLayout={(event) => onHeight(Math.round(event.nativeEvent.layout.height))}>
      {cards ? (
        <ScrollView
          style={[styles.cards, { maxHeight: height * CARD_BAND_SHARE }]}
          contentContainerStyle={styles.cardsContent}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
        >
          <ComposerCards chat={chat} document={document} warnings={false} onHostAction={onHostAction} />
        </ScrollView>
      ) : null}
      {switching}
      {fromBox !== null ? <View style={styles.fromBox}>{fromBox}</View> : null}
    </View>
  );
}

const styles = {
  lines: { width: '100%', maxWidth: 768, alignSelf: 'center' },
  cards: { flexGrow: 0, width: '100%' },
  cardsContent: { gap: GAP, paddingHorizontal: 12, paddingTop: GAP },
  // The chat box's own inset (`NativeComposer.tsx` `root`), which its lines are drawn for.
  fromBox: { gap: GAP, paddingHorizontal: 10, paddingTop: GAP },
} as const;
