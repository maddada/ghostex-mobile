/**
 * The one line over the card in Catch up, a chat's and the full Inbox's: the way out, what the item is and how old, how
 * far the run is, and the page's ⋯. A tap on it opens what is behind it: who sent it and the words that led to it.
 * What was done last lies over the line while its notice is up, and a small arrow in it takes it back for as long as it
 * can be.
 *
 * CDXC:Inbox 2026-12-31 DECISION:
 * User, with a picture of Catch up on their phone: "the top part is taking a lot of space ... I have literally four levels at the bottom, eating up the space. I can't read the card". There were five lines over a Live page (Catch up, the counts, its kind, From, You asked for this) and four rows under it (the page's own bar, Undo, Approve, the seats), and the page had 38% of the screen. So: one line over the card, one row under it, and Undo is never a row of its own. A question's choices stand in the card, under its text.
 * They picked this one (Q4067) and added: "Let me swipe away the undo button if I want. The other thing: make the undo show as an overlay, always, always as an overlay, never pushing stuff. The toasts should show as an overlay so I can swipe them." So Undo is on the toasts' own card (`ToastSurface.tsx`), and no toast makes room for itself, the chat's messages neither.
 */

import { type ReactNode, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { UndoTime } from '../../../components/common/CountdownBar';
import { ToastSurface } from '../../../components/common/ToastSurface';
import { UndoNotice } from '../../../components/common/UndoNotice';
import { InboxCopy } from '../../../copy';
import { themedStyles, useTranscriptTheme } from '../transcript/theme';
import { Glyph, type GlyphName } from './icons';

/** How high the line is; the notice in its place is as high. */
export const LINE_HEIGHT = 44;
/** An Undo without an end is a notice for this long, then an arrow. */
const NOTICE_MS = 5_000;
/** One line stays one line: its words are in full behind it. */
const MOST_SCALE = 1.5;

export type LineUndo = {
  /** What was done, "Kept for later: New menu card". */
  words: string;
  /** Null once it cannot be taken back. */
  onUndo: (() => void) | null;
  time: UndoTime | null;
  testID?: string;
};

/** The notice of `undo`, and whether it leaves. One that was there before the line was is not news. */
function useNotice(undo: LineUndo | null): { key: string; leaving: boolean; hold: (held: boolean) => void } {
  const can = undo !== null && undo.onUndo !== null;
  const until = undo?.time?.untilMs ?? null;
  const key = can ? `${undo.words}:${until ?? ''}` : '';
  const [over, setOver] = useState(until === null ? key : '');
  const [held, setHeld] = useState(false);
  // A notice whose time ran out under a finger is never let go.
  useEffect(() => setHeld(false), [key]);
  useEffect(() => {
    if (key.length === 0) {
      // The same step taken again is news again.
      setOver('');
      return undefined;
    }
    if (held) return undefined;
    const timer = setTimeout(() => setOver(key), Math.max(0, until === null ? NOTICE_MS : until - Date.now()));
    return () => clearTimeout(timer);
  }, [key, until, held]);
  return { key, leaving: over === key, hold: setHeld };
}

export function CatchUpLine({
  onClose,
  closeLabel = InboxCopy.stop,
  mark,
  words,
  after = '',
  open,
  onOpen,
  place = '',
  onPlace,
  placeLabel,
  undo,
  tools,
}: {
  onClose: () => void;
  closeLabel?: string;
  /** The item's sign, before its words. */
  mark?: ReactNode;
  /** What it is and how old: "Finished · 4h". */
  words: string;
  /** Muted after them, as far as there is room: who sent it. */
  after?: string;
  /** Whether what is behind the line shows; without `onOpen` there is nothing. */
  open: boolean;
  onOpen?: () => void;
  /** "3 of 20". */
  place?: string;
  /** What a tap on it opens: the whole list. */
  onPlace?: () => void;
  placeLabel?: string;
  undo: LineUndo | null;
  tools?: ReactNode;
}) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const notice = useNotice(undo);
  // Swiped away, or faded out.
  const [gone, setGone] = useState(notice.leaving ? notice.key : '');
  useEffect(() => {
    if (notice.key.length === 0) setGone('');
  }, [notice.key]);
  return (
    <View style={styles.line}>
      <View style={styles.row}>
        <LineButton name="x" label={closeLabel} onPress={onClose} testID="catch-up-close" />
        <Pressable
          testID="catch-up-line"
          accessibilityRole={onOpen === undefined ? 'text' : 'button'}
          accessibilityState={onOpen === undefined ? undefined : { expanded: open }}
          disabled={onOpen === undefined}
          onPress={onOpen}
          style={({ pressed }) => [styles.what, pressed && { opacity: 0.6 }]}
        >
          {mark}
          <Text style={styles.words} numberOfLines={1} maxFontSizeMultiplier={MOST_SCALE}>
            {words}
            {after.length > 0 ? <Text style={styles.after}>{` · ${after}`}</Text> : null}
          </Text>
          {onOpen === undefined ? null : (
            <Glyph name={open ? 'chevron-up' : 'chevron-down'} size={14} color={P.cardMuted} />
          )}
        </Pressable>
        {undo !== null && undo.onUndo !== null ? (
          <LineButton
            name="arrow-back-up"
            label={`${InboxCopy.undo}: ${undo.words}`}
            onPress={undo.onUndo}
            testID="catch-up-undo"
          />
        ) : null}
        {onPlace !== undefined ? (
          <Pressable
            testID="inbox-run-list"
            accessibilityRole="button"
            accessibilityLabel={[placeLabel ?? '', place].filter((part) => part.length > 0).join(', ')}
            hitSlop={{ top: 8, bottom: 8 }}
            onPress={onPlace}
            style={({ pressed }) => [styles.list, { backgroundColor: pressed ? P.neutralFillPressed : P.neutralFill }]}
          >
            {place.length > 0 ? (
              <Text testID="inbox-run-place" style={styles.count} maxFontSizeMultiplier={MOST_SCALE}>
                {place}
              </Text>
            ) : (
              <Glyph name="list" size={17} color={P.foreground} />
            )}
          </Pressable>
        ) : place.length > 0 ? (
          <Text testID="inbox-run-place" style={styles.place} maxFontSizeMultiplier={MOST_SCALE}>
            {place}
          </Text>
        ) : null}
        {tools}
      </View>
      {/* Over the line, beside the way out. */}
      {undo !== null && notice.key.length > 0 && gone !== notice.key ? (
        <View style={styles.notice}>
          <ToastSurface
            key={notice.key}
            testID="catch-up-notice"
            leaving={notice.leaving}
            onGone={() => {
              // A finger that swiped it away never lets it go; the next one has its own time.
              notice.hold(false);
              setGone(notice.key);
            }}
            onHeld={notice.hold}
          >
          <UndoNotice
            words={undo.words}
            undo={InboxCopy.undo}
            onUndo={undo.onUndo}
            time={undo.time}
            testID={undo.testID}
            slim
          />
          </ToastSurface>
        </View>
      ) : null}
    </View>
  );
}

export function LineButton({
  name,
  label,
  onPress,
  testID,
}: {
  name: GlyphName;
  label: string;
  onPress: () => void;
  testID?: string;
}) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={{ top: 4, bottom: 4 }}
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed && { backgroundColor: P.neutralFill }]}
    >
      <Glyph name={name} size={19} color={P.foreground} />
    </Pressable>
  );
}

/** What is behind the line, over the top of the card, which stays as it is. A tap beside it closes it. */
export function LineDetails({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  return (
    <View style={styles.over}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={InboxCopy.back}
        onPress={onClose}
        style={StyleSheet.absoluteFill}
      />
      <View testID="catch-up-details" style={[styles.details, { backgroundColor: P.menu, borderColor: P.menuBorder }]}>
        {children}
      </View>
    </View>
  );
}

/** Where the page's buttons go that stand in the line, which is not in the page's card. */
export type ToolsSlot = {
  get: () => ReactNode;
  set: (tools: ReactNode) => void;
  subscribe: (hear: () => void) => () => void;
};

export function toolsSlot(): ToolsSlot {
  let now: ReactNode = null;
  const hears = new Set<() => void>();
  return {
    get: () => now,
    set: (tools) => {
      if (now === tools) return;
      now = tools;
      hears.forEach((hear) => hear());
    },
    subscribe: (hear) => {
      hears.add(hear);
      return () => hears.delete(hear);
    },
  };
}

/** In the page's card: hands its buttons over, and takes them back with the page. */
export function ToolsTo({ slot, tools }: { slot: ToolsSlot; tools: ReactNode }) {
  useLayoutEffect(() => slot.set(tools), [slot, tools]);
  useLayoutEffect(() => () => slot.set(null), [slot]);
  return null;
}

/** In the line. */
export function ToolsOf({ slot }: { slot: ToolsSlot }): ReactNode {
  return useSyncExternalStore(slot.subscribe, slot.get);
}

const useStyles = themedStyles((P) => ({
  // Over the card below, which a notice swiped down passes.
  line: { height: LINE_HEIGHT, zIndex: 4 },
  row: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 6 },
  button: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  what: { flex: 1, minWidth: 0, minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 6 },
  words: { flexShrink: 1, minWidth: 0, fontSize: 14, fontWeight: '600', color: P.foreground },
  after: { fontWeight: '400', color: P.cardMuted },
  place: { fontSize: 13, color: P.cardMuted, fontVariant: ['tabular-nums'], paddingHorizontal: 6 },
  list: { minHeight: 28, minWidth: 38, paddingHorizontal: 9, borderRadius: 9, marginHorizontal: 2, alignItems: 'center', justifyContent: 'center' },
  count: { fontSize: 13, color: P.foreground, fontVariant: ['tabular-nums'] },
  notice: { ...StyleSheet.absoluteFill, left: 48, right: 8 },
  over: { ...StyleSheet.absoluteFill, zIndex: 3 },
  details: {
    marginHorizontal: 10,
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
}));
