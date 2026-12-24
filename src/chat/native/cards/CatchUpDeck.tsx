/**
 * Catch up's cards on the phone (`InboxCatchUp.tsx`): each item is one card on the theme's
 * background, with the edges of blank cards under it, and a Live page's card grows until the page
 * fills the sheet above the buttons.
 *
 * CDXC:Coordinators 2026-12-24 SEE-ALSO: the user's picks (Cards; the page grows out of its card;
 * nothing about the next one, "even on mobile") are the DECISIONs in the Ghostex repo's
 * apps/desktop/src/app/native_chat/inbox_catch_up/look.rs, which draws the same cards.
 */

import { type ReactNode, type RefObject, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

import { visualPageAddress } from '../../../webPreview/machineLinks';
import { themedStyles, useTranscriptTheme, PROSE_SIZE } from '../transcript/theme';
import { Glyph } from './icons';
import { PageArtBackdropView } from './PageArtBackdropView';
import { usePageArtBackdrop, type SheetSize } from './pageArtBackdrop';
import { PageHostContext, PageSheet, type InlinePage, type PagePlace } from './PageSheet';

const ARRIVE_MS = 280;
const GROW_MS = 520;
/** A page that is slow to come does not hold its card small for longer than this. */
const GROW_ANYWAY_MS = 2_500;
const EASE = Easing.bezier(0.22, 1, 0.36, 1);
/** A page's card before it grows. */
const SMALL_HEIGHT = 168;
const HEAD_HEIGHT = 46;
const nowhere = () => undefined;

/** The light layer that lifts a card off the background, and a quieter one under a page. */
const cardWash = (light: boolean) => (light ? 'rgba(255,255,255,0.62)' : 'rgba(255,255,255,0.075)');
const pageWash = (light: boolean) => (light ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.034)');

/** Catch up's background, the one a Live page's own sheet has. `onSize` tells its size. */
export function CatchUpBackdrop({ open, onSize }: { open: boolean; onSize: (size: SheetSize) => void }) {
  const P = useTranscriptTheme();
  const window = useWindowDimensions();
  const [size, setSize] = useState<SheetSize | null>(null);
  const art = usePageArtBackdrop({
    open,
    light: P.light,
    baseColor: P.background,
    sheetSize: size ?? window,
    pageOrigin: { x: 0, y: 0 },
  });
  return (
    <View
      style={[StyleSheet.absoluteFill, { backgroundColor: P.background }]}
      onLayout={({ nativeEvent: { layout } }) => {
        const next = { width: layout.width, height: layout.height };
        setSize(next);
        onSize(next);
      }}
    >
      <PageArtBackdropView art={art} />
    </View>
  );
}

/** The blank cards' edges under a card, for as many as are `left` after it. */
function Behind({ left }: { left: number }) {
  const styles = useStyles();
  return (
    <View pointerEvents="none">
      {left > 0 ? <View style={[styles.behind, styles.behindOne]} /> : null}
      {left > 1 ? <View style={[styles.behind, styles.behindTwo]} /> : null}
    </View>
  );
}

function useArrive() {
  const still = useReducedMotion();
  const came = useSharedValue(still ? 1 : 0);
  useEffect(() => {
    came.value = still ? 1 : withTiming(1, { duration: ARRIVE_MS, easing: EASE });
  }, [came, still]);
  return useAnimatedStyle(() => ({
    opacity: came.value,
    transform: [{ translateY: (1 - came.value) * 22 }, { scale: 0.97 + came.value * 0.03 }],
  }));
}

/** One item's card. Give it the item's key, so the next item's card comes in anew. */
export function DeckCard({ left, children }: { left: number; children: ReactNode }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const arrive = useArrive();
  return (
    <Animated.View style={arrive}>
      <View style={[styles.card, { backgroundColor: cardWash(P.light) }]}>{children}</View>
      <Behind left={left} />
    </Animated.View>
  );
}

/** A Live page's card: its title, then the page in its place, growing to the whole room once the page is laid out. */
export function DeckPageCard({
  url,
  title,
  meta,
  above,
  sheetSize,
  origin,
  leaving,
  onOpenFull,
  draw,
}: {
  url: string;
  title: string;
  meta: string;
  /** Lines between the title and the page: a notice, "You asked for this". */
  above: ReactNode;
  sheetSize: SheetSize | null;
  /** The deck's corner in the sheet. */
  origin: { x: number; y: number };
  leaving: RefObject<(() => Promise<void>) | null>;
  onOpenFull?: () => void;
  /**
   * Draws the page itself where this chat's page would be drawn, for a Catch up outside a chat (`screens/inbox/`):
   * at its place, with how far it has come in and the line over it, which holds the page's own buttons.
   */
  draw?: (page: { inside: PagePlace; shown: InlinePage['shown']; head: InlinePage['head'] }) => ReactNode;
}) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const host = useContext(PageHostContext);
  const page = useMemo(() => visualPageAddress(url), [url]);
  const still = useReducedMotion();
  const arrive = useArrive();
  const [room, setRoom] = useState<SheetSize | null>(null);
  const [head, setHead] = useState(HEAD_HEIGHT);
  const [ready, setReady] = useState(false);
  const grown = useSharedValue(0);
  const onReady = useCallback(() => setReady(true), []);
  useEffect(() => {
    const timer = setTimeout(onReady, GROW_ANYWAY_MS);
    return () => clearTimeout(timer);
  }, [onReady]);
  useEffect(() => {
    if (ready) grown.value = still ? 1 : withTiming(1, { duration: GROW_MS, easing: EASE });
  }, [ready, grown, still]);
  const width = room?.width ?? 0;
  const height = room?.height ?? 0;
  // The page keeps its full size from the start, so growing its card never lays it out again.
  const full = { x: 8, y: 0, width: Math.max(0, width - 16), height: Math.max(0, height - 4) };
  const small = Math.min(full.height, SMALL_HEIGHT);
  const card = useAnimatedStyle(() => {
    const at = grown.value;
    const between = (from: number, to: number) => from + (to - from) * at;
    return {
      left: between(14, full.x),
      top: between((full.height - small) / 2, full.y),
      width: between(width - 28, full.width),
      height: between(small, full.height),
    };
  }, [width, full.x, full.y, full.width, full.height, small]);
  const shown = useAnimatedStyle(() => ({ opacity: Math.min(1, grown.value * 2) }));
  const headWidth = useAnimatedStyle(() => ({ width: width - 30 + (full.width + 28 - width) * grown.value }), [
    width,
    full.width,
  ]);
  const top = (tools: ReactNode) => (
    <Animated.View style={headWidth} onLayout={({ nativeEvent: { layout } }) => setHead(layout.height)}>
      <View style={styles.pageHead}>
        <Text style={styles.pageMeta} numberOfLines={1}>
          {meta}
        </Text>
        {tools}
      </View>
      {above}
    </Animated.View>
  );
  const waiting = useAnimatedStyle(() => ({ opacity: 1 - Math.min(1, grown.value * 3) }));
  const place: PagePlace | null =
    sheetSize === null
      ? null
      : {
          sheetSize,
          // The card's border is one point.
          pageOrigin: { x: origin.x + full.x + 1, y: origin.y + full.y + 1 + head },
          wash: pageWash(P.light),
          onReady,
          leaving,
        };
  return (
    <Animated.View
      style={[styles.deck, arrive]}
      onLayout={({ nativeEvent: { layout } }) => setRoom({ width: layout.width, height: layout.height })}
    >
      {room !== null && (host !== null || draw !== undefined) ? (
        <Animated.View style={[styles.pageCard, { backgroundColor: pageWash(P.light) }, card]}>
          {draw !== undefined ? (
            <View style={{ position: 'absolute', left: 0, top: 0, width: full.width - 2, height: full.height - 2 }}>
              {place !== null ? draw({ inside: place, shown, head: top }) : top(null)}
            </View>
          ) : (
            <>
              {top(
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open page"
                  hitSlop={8}
                  onPress={onOpenFull}
                  style={({ pressed }) => [styles.pageOpen, pressed && { backgroundColor: P.ink(0.08) }]}
                >
                  <Glyph name="external-link" size={16} color={P.cardMuted} />
                </Pressable>,
              )}
              <Animated.View
                style={[
                  {
                    position: 'absolute',
                    left: 0,
                    top: head,
                    width: full.width,
                    height: Math.max(0, full.height - head),
                  },
                  shown,
                ]}
              >
                {place !== null && host !== null ? (
                  <PageSheet
                    chat={host.chat}
                    machine={host.machine}
                    page={page}
                    sentFrom={host.sentFrom}
                    starredPages={host.starredPages}
                    onClose={nowhere}
                    onOpenLink={host.onOpenLink}
                    inside={place}
                  />
                ) : null}
              </Animated.View>
            </>
          )}
          <Animated.View pointerEvents="none" style={[styles.waiting, { top: head }, waiting]}>
            <Text style={styles.pageTitle} numberOfLines={3}>
              {title}
            </Text>
          </Animated.View>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const useStyles = themedStyles((P) => ({
  card: {
    marginHorizontal: 14,
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 20,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: P.ink(P.light ? 0.12 : 0.1),
  },
  behind: {
    height: 9,
    borderWidth: 1,
    borderTopWidth: 0,
    borderBottomLeftRadius: 14,
    borderBottomRightRadius: 14,
    borderColor: P.ink(P.light ? 0.1 : 0.08),
  },
  behindOne: { marginHorizontal: 28, backgroundColor: P.light ? 'rgba(255,255,255,0.42)' : 'rgba(255,255,255,0.055)' },
  behindTwo: { marginHorizontal: 42, backgroundColor: P.light ? 'rgba(255,255,255,0.27)' : 'rgba(255,255,255,0.034)' },
  deck: { flex: 1 },
  pageCard: {
    position: 'absolute',
    overflow: 'hidden',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: P.ink(P.light ? 0.12 : 0.1),
  },
  pageHead: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: HEAD_HEIGHT, paddingLeft: 16, paddingRight: 8 },
  // As a card's title (InboxCatchUp.tsx `askTitle`): it gives way to the page's own.
  pageTitle: { fontSize: 18, lineHeight: 25, fontWeight: '600', color: P.foreground },
  pageMeta: { flex: 1, minWidth: 0, fontSize: PROSE_SIZE, color: P.cardMuted },
  pageOpen: { width: 34, height: 34, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  waiting: { position: 'absolute', left: 0, right: 0, paddingHorizontal: 17, paddingTop: 4 },
}));
