/**
 * What comes and goes around the chat box, drawn above the Inbox instead of between it and the chat box: the cards that
 * say something (`ComposerCards`), Switching to Terminal-based, the cards that wait for the user (`NativeChatCards`) and
 * the chat box's own (the session note, Catch up, compact before sending, the suggestions list, "Couldn't attach", the
 * typed `/clear` that waits, Dictate's row).
 *
 * CDXC:Inbox 2026-12-31 DECISION: User, of "Updating" under the Inbox: "We should never, ever, ever show something
 * between the inbox area and the chat box. They are always together. You are showing me updating here between them. This
 * is wrong. Move updating to be above the inbox, please." So the order over the chat box is fixed: errors, the lines and
 * cards here in the order above, the activity line, the Inbox, the chat box. Only a new chat's Run on and worktree rows
 * stay on the box, as part of it. The Inbox and the chat box keep their places as a card comes or goes: the messages
 * give the room, then the Inbox down to its smallest, then the cards scroll. The desktop: `passing` and `waiting` in
 * apps/desktop/src/app/native_chat/composer.rs.
 *
 * The chat box owns some of these (`NativeComposer`) and the screen draws the Inbox, so the box hands them over through
 * `PassingPlace`. They stand in the same place without an Inbox, so a text being typed in one is kept when an Inbox
 * comes. Without a place (a Live page's box) they stay on the box.
 */

import { createContext, useContext, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { ScrollView, View, type ScrollViewInstance } from 'react-native';

import type { ChatDocument } from '../../rust/document';
import type { RustChat } from '../../rust/useRustChat';
import { ComposerCards, composerCardsShown } from './ComposerCards';
import { chatCardsShown, NativeChatCards } from './NativeChatCards';
import type { CardHostAction } from './types';

/** The stack's gap (`STACK_GAP` in `NativeChatCards.tsx`, which reaches this file through the cards). */
const GAP = 8;

/** Where the chat box's own lines are drawn. It holds them itself, so a new line redraws its place and not the screen, which would draw the box and its lines again without end. */
export type PassingPlace = {
  /** `shown`: whether any of `lines` draws something. They are handed over closed too, so they keep what they hold. */
  show(lines: ReactNode, shown: boolean): void;
  current(): ReactNode;
  shown(): boolean;
  subscribe(changed: () => void): () => void;
};

export function passingPlace(): PassingPlace {
  let lines: ReactNode = null;
  let shown = false;
  const listeners = new Set<() => void>();
  return {
    show(next, nextShown) {
      if (next === lines && nextShown === shown) return;
      lines = next;
      shown = nextShown;
      for (const changed of listeners) changed();
    },
    current: () => lines,
    shown: () => shown,
    subscribe(changed) {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
  };
}

/** Whether the chat box has a line or card of its own there now. */
export function useBoxLinesShown(place: PassingPlace): boolean {
  return useSyncExternalStore(place.subscribe, place.shown);
}

/** The place above the Inbox; null for a box without one (a Live page's). */
export const PassingPlaceContext = createContext<PassingPlace | null>(null);

/** The chat box's lines, drawn in the place above the Inbox, or right here without one. */
export function PassingFromBox({ lines, shown }: { lines: ReactNode; shown: boolean }) {
  const place = useContext(PassingPlaceContext);
  useLayoutEffect(() => place?.show(lines, shown), [place, lines, shown]);
  useLayoutEffect(() => () => place?.show(null, false), [place]);
  return place === null ? lines : null;
}

/** The box's lines in their place; apart, so a letter typed in the box draws only them again. */
function BoxLines({ place }: { place: PassingPlace }) {
  const lines = useSyncExternalStore(place.subscribe, place.current);
  const shown = useBoxLinesShown(place);
  return <View style={[styles.fromBox, shown ? styles.fromBoxShown : null]}>{lines}</View>;
}

/** Right above the Inbox (`WorkDock`), whose own top padding is the gap under the last line. */
export function PassingLines({
  place,
  chat,
  document,
  switching,
  onHostAction,
  gapBelow,
  onHeight,
}: {
  place: PassingPlace;
  chat: RustChat;
  document: ChatDocument | null;
  /** "Switching to Terminal-based", or null. */
  switching: ReactNode;
  onHostAction?: CardHostAction | undefined;
  /** The room under the last of them while there is one. */
  gapBelow: number;
  /** Told how tall they all are, 0 without any: the open Inbox leaves them that room. */
  onHeight: (height: number) => void;
}) {
  const scroll = useRef<ScrollViewInstance>(null);
  const boxLines = useBoxLinesShown(place);
  const cards = composerCardsShown(document, false);
  const shown = cards || switching !== null || boxLines || (document !== null && chatCardsShown(document));
  return (
    <ScrollView
      ref={scroll}
      style={styles.lines}
      contentContainerStyle={{ paddingBottom: shown ? gapBelow : 0 }}
      // Too tall for what is left, the last one (the newest, nearest the Inbox) stays in view.
      onContentSizeChange={(_width, height) => {
        onHeight(Math.round(height));
        scroll.current?.scrollToEnd({ animated: false });
      }}
      alwaysBounceVertical={false}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
    >
      {cards && document !== null ? (
        <View style={styles.cards}>
          <ComposerCards chat={chat} document={document} warnings={false} onHostAction={onHostAction} />
        </View>
      ) : null}
      {switching}
      <NativeChatCards chat={chat} {...(onHostAction !== undefined ? { onHostAction } : {})} />
      <BoxLines place={place} />
    </ScrollView>
  );
}

const styles = {
  lines: { width: '100%', flexGrow: 0, flexShrink: 1 },
  cards: { width: '100%', maxWidth: 768, alignSelf: 'center', gap: GAP, paddingHorizontal: 12, paddingTop: GAP },
  // The chat box's own inset (`NativeComposer.tsx` `root`), which its lines are drawn for.
  fromBox: { width: '100%', maxWidth: 768, alignSelf: 'center', gap: GAP, paddingHorizontal: 10 },
  fromBoxShown: { paddingTop: GAP },
} as const;
