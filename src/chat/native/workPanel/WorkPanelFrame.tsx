/**
 * The Work panel's own part: the whole screen but the phone's status bar, its bar with the Inbox's buttons and the ×,
 * how it comes and goes, and the swipe down at its top that closes it. The rows are `WorkDock`'s (`WorkCards.tsx`).
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import {
  Animated,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type ScrollViewInstance,
} from 'react-native';
import { GestureDetector, useNativeGesture, usePanGesture } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ToastPlace } from '../../../components/common/appToast';
import { GRABBER_CLOSE_DISTANCE, GRABBER_CLOSE_VELOCITY } from '../../../components/common/useGrabberDrag';
import { useSheetPresence } from '../../../components/common/useSheetPresence';
import { InboxCopy } from '../../../copy';
import { ScreenArtBackdrop } from '../../../theme/ScreenArtBackdrop';
import { useHoldAutoReload } from '../../../updates/reloadRestore';
import { StickyDockScroll, type DockArtPlace } from '../cards/DockStick';
import { Glyph, type GlyphName } from '../cards/icons';
import { useChatShown } from '../chatShown';
import { themedStyles, useTranscriptTheme } from '../transcript/theme';
import { SeenRowsArea, type SeenRows } from './SeenRows';
import { useWorkPanelAfterClose } from './host';
import { noteWorkPanelPlace, workPanelPlace } from './store';

/** How far a finger goes down before the panel follows it, and to a side before it is a row's. */
const DRAG_FROM = 14;

export function WorkPanelFrame({
  chat,
  open,
  held,
  onClose: close,
  onAfterClose,
  buttons,
  top,
  rows,
  list,
  hold,
  children,
}: {
  /** Its chat's session key. */
  chat: string;
  open: boolean;
  /** The chat's masks are held: no row is drawn, and the list's place waits for them. */
  held: boolean;
  onClose: () => void;
  /** Fires once the panel's closing animation finishes and its content has unmounted. */
  onAfterClose?: () => void;
  /** Between the name and the ×. */
  buttons: ReactNode;
  /** Under the bar, over the list: it does not scroll away. */
  top?: ReactNode;
  rows: SeenRows;
  list: RefObject<ScrollViewInstance | null>;
  /** Around the list: the Inbox's hold while a finger is on it. */
  hold: (list: ReactNode) => ReactNode;
  /** The list's rows. */
  children: ReactNode;
}) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const shown = useChatShown();
  const { mounted, translateY, onPanelLayout } = useSheetPresence(open);
  useHoldAutoReload(mounted, 'sheet');
  // What it shows while it slides away: what it showed last.
  const last = useRef({ buttons, top, children, hold });
  if (open) last.current = { buttons, top, children, hold };
  const drawn = last.current;
  // What is typed in the Topic is saved as its field lets go of the keyboard.
  const onClose = () => {
    Keyboard.dismiss();
    close();
  };

  const drag = useRef(new Animated.Value(0)).current;
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [listTop, setListTop] = useState(0);
  const place: DockArtPlace | null = size === null ? null : { x: styles.rows.padding, y: listTop, ...size };
  const restored = useRef(false);
  if (!mounted || held) restored.current = false;
  useLayoutEffect(() => {
    if (!mounted) rows.reset();
  }, [mounted, rows]);
  const layerAfterClose = useWorkPanelAfterClose();
  const afterCloseRef = useRef({ onAfterClose, layerAfterClose });
  afterCloseRef.current = { onAfterClose, layerAfterClose };
  const openRef = useRef(open);
  openRef.current = open;
  const wasMounted = useRef(mounted);
  useEffect(() => {
    const prev = wasMounted.current;
    wasMounted.current = mounted;
    if (prev && !mounted && !openRef.current) {
      afterCloseRef.current.onAfterClose?.();
      afterCloseRef.current.layerAfterClose?.();
    }
  }, [mounted]);
  // Opened again while it still slides away after a swipe: not from where the finger left it.
  useLayoutEffect(() => {
    if (open) drag.setValue(0);
  }, [open, drag]);
  if (!mounted) return null;
  const onLayout = (event: LayoutChangeEvent) => {
    onPanelLayout(event);
    const { width, height } = event.nativeEvent.layout;
    setSize({ width, height });
  };
  const scrolled = (y: number) => {
    rows.scrolled(y);
    if (open && restored.current) noteWorkPanelPlace(chat, y);
  };
  return (
    <>
      <SwipeDown drag={drag} onClose={onClose}>
        {(scroll, tellTop) => (
          <Animated.View
            testID="work-panel"
            accessibilityViewIsModal
            accessibilityLabel="Work"
            onAccessibilityEscape={onClose}
            onLayout={onLayout}
            pointerEvents={open ? 'auto' : 'none'}
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: P.background, transform: [{ translateY: Animated.add(translateY, drag) }] },
            ]}
          >
            <ScreenArtBackdrop baseColor={P.background} area="chat" lightOverride={P.light} />
            <View style={{ height: insets.top }} />
            <View style={[styles.bar, { marginLeft: insets.left, marginRight: insets.right }]}>
              <View accessibilityRole="header" accessibilityLabel={InboxCopy.title} style={styles.name}>
                <Glyph name="inbox" size={16} color={P.foreground} />
                <Text style={styles.nameText} numberOfLines={1}>
                  {InboxCopy.title}
                </Text>
              </View>
              {drawn.buttons}
              <PanelButton icon="x" label="Close" onPress={onClose} testID="work-panel-close" />
            </View>
            {drawn.top}
            <View
              style={[styles.list, { marginLeft: insets.left, marginRight: insets.right }]}
              onLayout={({ nativeEvent }) => setListTop(nativeEvent.layout.y)}
            >
              <SeenRowsArea value={rows}>
                {drawn.hold(
                  <GestureDetector gesture={scroll}>
                    <StickyDockScroll
                      ref={list}
                      place={place}
                      style={styles.fill}
                      contentContainerStyle={[styles.rows, { paddingBottom: insets.bottom + styles.rows.padding }]}
                      overScrollMode="never"
                      keyboardShouldPersistTaps="handled"
                      // What arrives above the rows in view pushes nothing under the thumb.
                      maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 4 }}
                      onScrolled={(y) => {
                        scrolled(y);
                        tellTop(y <= 0);
                      }}
                      onLayout={({ nativeEvent }) => rows.resized(nativeEvent.layout.height)}
                      onContentSizeChange={(_, height) => {
                        if (restored.current || held || height === 0) return;
                        restored.current = true;
                        const y = workPanelPlace(chat);
                        if (y > 0) list.current?.scrollTo({ y, animated: false });
                      }}
                    >
                      {drawn.children}
                    </StickyDockScroll>
                  </GestureDetector>,
                )}
              </SeenRowsArea>
            </View>
          </Animated.View>
        )}
      </SwipeDown>
      {/* Beside the panel: it measures its place, which would be off the screen while the panel slides in. */}
      <ToastPlace active={open && shown} bottom={insets.bottom + 8} />
    </>
  );
}

/**
 * The panel follows a finger down while its list is at the very top, and closes as it is let go far enough.
 *
 * CDXC:SessionChat 2027-01-02 WHY: on an Android phone the swipe did nothing in a panel opened again, until its list had
 * been scrolled and was back at the top. The gesture was made once for all openings, and "not at the top" stayed from a
 * panel closed further down. So both are made anew with each opening: keep this mounted only while the panel is.
 */
function SwipeDown({
  drag,
  onClose,
  children,
}: {
  drag: Animated.Value;
  onClose: () => void;
  /** The panel, with its list's own scrolling and where that says whether it is at the top. */
  children: (scroll: ReturnType<typeof useNativeGesture>, tellTop: (atTop: boolean) => void) => ReactElement;
}) {
  const [atTop, setAtTop] = useState(true);
  const settle = () => Animated.spring(drag, { toValue: 0, overshootClamping: true, useNativeDriver: true }).start();
  const scroll = useNativeGesture({});
  const pan = usePanGesture({
    runOnJS: true,
    enabled: atTop,
    activeOffsetY: DRAG_FROM,
    failOffsetY: -DRAG_FROM / 2,
    failOffsetX: [-DRAG_FROM, DRAG_FROM],
    maxPointers: 1,
    simultaneousWith: scroll,
    onUpdate: ({ translationY }) => drag.setValue(Math.max(0, translationY)),
    onDeactivate: ({ translationY, velocityY, canceled }) => {
      const flicked = translationY > 0 && velocityY / 1000 >= GRABBER_CLOSE_VELOCITY;
      if (!canceled && (translationY >= GRABBER_CLOSE_DISTANCE || flicked)) onClose();
      else settle();
    },
  });
  return <GestureDetector gesture={pan}>{children(scroll, setAtTop)}</GestureDetector>;
}

/** A button of the panel's bar: the Inbox bar's marks, each with a thumb's room. */
export function PanelButton({
  icon,
  label,
  onPress,
  testID,
}: {
  icon: GlyphName;
  label: string;
  onPress: () => void;
  testID?: string;
}) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed && { backgroundColor: P.neutralFillPressed }]}
    >
      <Glyph name={icon} size={17} color={P.cardMuted} />
    </Pressable>
  );
}

const useStyles = themedStyles((P) => ({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 46,
    paddingLeft: 12,
    paddingRight: 4,
    borderBottomWidth: 1,
    borderBottomColor: P.ink(0.07),
  },
  name: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 },
  nameText: { flexShrink: 1, fontSize: 16, fontWeight: '600', color: P.foreground },
  button: { width: 42, height: 42, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  list: { flex: 1 },
  fill: { flex: 1 },
  rows: { padding: 4 },
}));
