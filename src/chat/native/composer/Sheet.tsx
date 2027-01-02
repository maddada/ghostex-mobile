/**
 * The composer's bottom sheet: the phone form of the chat's popup menus (desktop draws them as
 * child windows, `option_menu/window.rs`; React as `ghostex-session-chat-popup` dropdowns). Dimmed
 * backdrop, a panel in the chat's menu tone, a grabber (dragging it down closes the sheet), an optional
 * title row with a back arrow for nested pages, and keyboard avoidance so a search field inside stays
 * visible.
 *
 * CDXC:SessionChat 2026-10-25 DECISION:
 * User: "we are showing the backdrop, the black backdrop, animating up. It should fade in the
 * backdrop and the sheet should animate up." The Modal's own "slide" moved backdrop and panel
 * together, so the Modal now has no animation and this component runs two: the backdrop fades in
 * place (opacity only) while the panel slides up by its own height, and both reverse on close. While
 * closing, the sheet keeps showing the last content it was given (a parent usually empties it the
 * moment `visible` goes false) and takes no touches. Half folded like a laptop the panel starts below the fold
 * (with the keyboard up, above it: the keyboard-avoiding layer).
 */

import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Animated, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import Modal from '../../../components/common/AppModal';
import { useFoldSheetMaxHeight } from '../../../components/common/foldAvoidance';
import { useKeyboardTop } from '../../../components/common/keyboard/keyboardFrame';
import KeyboardAvoidingContainer from '../../../components/common/keyboard/KeyboardAvoidingContainer';
import { AlertOutlet, closeOrCancelAlert } from '../../../components/common/dialog/AlertHost';
import { SheetKeeper } from '../../../components/common/lastingSheets';
import { useGrabberDrag } from '../../../components/common/useGrabberDrag';
import { useSheetMount } from '../../../components/common/useSheetMount';
import { useSheetPresence } from '../../../components/common/useSheetPresence';
import { useHoldAutoReload } from '../../../updates/reloadRestore';
import { Glyph } from './icons';
import { PROSE_SIZE, themedStyles, useTranscriptTheme } from '../transcript/theme';

const TITLE_LINE = 20;

export type SheetProps = {
  visible: boolean;
  onClose: () => void;
  title?: string;
  /** The title is a question to answer: it takes the lines it needs, and scrolls past six. */
  wholeTitle?: boolean;
  /** Shows a back arrow before the title (a nested page). */
  onBack?: () => void;
  /** Controls on the right of the title row. */
  accessory?: ReactNode;
  /**
   * A muted line under the title, as a pill menu's header has its detail beside its title on the
   * desktop (`pill_menu_header` in chat_pills.rs): "2 threads waiting for you", "3 hidden". Only a
   * sheet that passes one draws it.
   */
  subtitle?: string;
  /** Drawn in place of the title and its line, right under a slimmer grabber. */
  header?: ReactNode;
  /** As tall as `maxHeight` lets it, whatever is in it. */
  tall?: boolean;
  children: ReactNode;
  /**
   * Sheets opened from this one whose `visible` this one's owner decides. Never put those in `children`.
   *
   * CDXC:SessionChat 2026-12-25 WHY: `children` freeze when the sheet starts to close, so a sheet in them that closes in
   * the same update never hears it: it stayed up, held this one open (`AppModal.tsx`) and took no taps that did
   * anything (the where pill's Move to Project on the iPhone). These are drawn live.
   */
  nested?: ReactNode;
  /** Fraction of the screen the panel may take. */
  maxHeight?: `${number}%`;
  /** Painted behind the whole panel, under its title too (Catch up's theme picture). */
  backdrop?: ReactNode;
  /** iOS: the sheet finished going away, so another view controller (a picker) can present. */
  onDismissed?: () => void;
  /** The sheet finished closing (after slide-out on Android, and after native Modal dismiss on iOS). */
  onAfterClose?: () => void;
};

const KeeperContext = createContext<SheetKeeper<SheetProps> | null>(null);

/**
 * Draws the sheets opened inside it itself, so one whose card, row or header goes as it is answered still closes as any
 * other. It has to stay longer than they do, inside the contexts their content reads.
 *
 * CDXC:Inbox 2027-01-01 WHY: an Inbox card's Snooze sheet and ⋯ menu left the tree together with the card they
 * answered, while iOS still showed their window (#3694). What iOS does with such a window nobody hears (`AppModal.tsx`).
 */
export function LastingSheets({ children }: { children: ReactNode }) {
  const [keeper] = useState(() => new SheetKeeper<SheetProps>());
  return (
    <>
      <KeeperContext.Provider value={keeper}>{children}</KeeperContext.Provider>
      <KeptSheets keeper={keeper} />
    </>
  );
}

function KeptSheets({ keeper }: { keeper: SheetKeeper<SheetProps> }) {
  const sheets = useSyncExternalStore(keeper.subscribe, keeper.read);
  return (
    // A sheet opened from one of these belongs to its window.
    <KeeperContext.Provider value={null}>
      {sheets.map(({ key, props }) => (
        <SheetWindow key={key} {...props} />
      ))}
    </KeeperContext.Provider>
  );
}

function KeptSheet({ keeper, props }: { keeper: SheetKeeper<SheetProps>; props: SheetProps }) {
  const key = useId();
  // Layout effects, so it opens in the same frame as one drawn in its place.
  useLayoutEffect(() => keeper.give(key, props));
  useLayoutEffect(() => () => keeper.ownerLeft(key), [keeper, key]);
  return null;
}

/**
 * A chat has about thirty sheets and most are never opened, so one costs nothing before its first opening and releases
 * its hooks and Modal again once its closing animation (and on iOS, native dismissal) finishes.
 */
export function Sheet(props: SheetProps) {
  const keeper = useContext(KeeperContext);
  const [opened, setOpened] = useState(props.visible);
  if (props.visible && !opened) setOpened(true);
  if (!opened && !props.visible) return null;
  return keeper === null ? <SheetWindow {...props} /> : <KeptSheet keeper={keeper} props={props} />;
}

function SheetWindow(props: SheetProps) {
  const { mounted, done } = useSheetMount(props.visible);
  const onAfterCloseRef = useRef(props.onAfterClose);
  onAfterCloseRef.current = props.onAfterClose;
  const handleAfterClose = useCallback(() => {
    done();
    onAfterCloseRef.current?.();
  }, [done]);
  return mounted ? <OpenedSheet {...props} onAfterClose={handleAfterClose} /> : null;
}

function OpenedSheet(props: SheetProps) {
  const { visible, onClose, onDismissed, onAfterClose, nested: nestedSheets } = props;
  const styles = useStyles();
  const P = useTranscriptTheme();
  const insets = useSafeAreaInsets();
  // The navigation bar's inset is under the keyboard while it is open; the sheet sits right on top of it.
  const bottomInset = useKeyboardTop() === null ? insets.bottom : 0;
  const foldMaxHeight = useFoldSheetMaxHeight({ avoidsKeyboard: true });
  // The Modal outlives `visible` until the panel has slid away (`useSheetPresence`).
  const { mounted, progress, translateY, fade, panelRef, onPanelLayout } = useSheetPresence(visible);
  useHoldAutoReload(mounted, 'sheet');
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const mountedRef = useRef(mounted);
  mountedRef.current = mounted;
  const onDismissedRef = useRef(onDismissed);
  onDismissedRef.current = onDismissed;
  const onAfterCloseRef = useRef(onAfterClose);
  onAfterCloseRef.current = onAfterClose;
  const wasMounted = useRef(mounted);
  useEffect(() => {
    const prev = wasMounted.current;
    wasMounted.current = mounted;
    if (prev && !mounted && Platform.OS !== 'ios') onAfterCloseRef.current?.();
  }, [mounted]);
  // What the panel shows: the live props, then the last ones while it slides away.
  const lastProps = useRef(props);
  if (visible) lastProps.current = props;
  const { title, wholeTitle, onBack, accessory, subtitle, header, tall, children, backdrop, maxHeight = '80%' } = lastProps.current;
  const { fontScale } = useWindowDimensions();
  const drag = useGrabberDrag(visible, onClose);
  const handleDismiss = useCallback(() => {
    onDismissedRef.current?.();
    if (!visibleRef.current && !mountedRef.current) onAfterCloseRef.current?.();
  }, []);
  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      onRequestClose={closeOrCancelAlert(onBack ?? onClose)}
      {...(Platform.OS === 'ios' || onDismissed !== undefined ? { onDismiss: handleDismiss } : {})}
      statusBarTranslucent
    >
      <KeyboardAvoidingContainer safeAreaTop style={styles.fill} pointerEvents={visible ? 'auto' : 'none'}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
        >
          <Animated.View style={[styles.backdrop, { opacity: progress }]} />
        </Pressable>
        <Animated.View
          testID="sheet-panel"
          ref={panelRef}
          onLayout={onPanelLayout}
          style={[
            styles.panel,
            {
              maxHeight: foldMaxHeight ?? maxHeight,
              ...(tall === true ? { height: foldMaxHeight ?? maxHeight } : {}),
              paddingBottom: Math.max(bottomInset, 12),
              transform: [{ translateY: Animated.add(translateY, drag.offset) }],
            },
            fade,
          ]}
        >
          {backdrop !== undefined ? (
            <View pointerEvents="none" style={styles.behind}>
              {backdrop}
            </View>
          ) : null}
          <View testID="sheet-grabber" style={[styles.grabberArea, header !== undefined && styles.slim]} {...drag.grabber}>
            <View style={styles.grabber} />
          </View>
          {header}
          {header === undefined && (title !== undefined || onBack !== undefined || accessory !== undefined) ? (
            <View style={styles.titleRow}>
              {onBack !== undefined ? (
                <Pressable
                  onPress={onBack}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Back"
                  style={styles.back}
                >
                  <Glyph name="chevron-left" size={18} color={P.primary} />
                </Pressable>
              ) : null}
              {wholeTitle === true ? (
                <ScrollView
                  style={[styles.wholeTitle, { maxHeight: 6 * TITLE_LINE * fontScale }]}
                  alwaysBounceVertical={false}
                  keyboardShouldPersistTaps="handled"
                >
                  <Text style={styles.titleText}>{title ?? ''}</Text>
                </ScrollView>
              ) : (
                <Text style={[styles.titleText, styles.title]} numberOfLines={1}>
                  {title ?? ''}
                </Text>
              )}
              {accessory}
            </View>
          ) : null}
          {header === undefined && subtitle !== undefined && subtitle.length > 0 ? (
            <Text style={styles.subtitle} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
          {children}
          {nestedSheets}
        </Animated.View>
      </KeyboardAvoidingContainer>
      <AlertOutlet active={visible} />
    </Modal>
  );
}

const useStyles = themedStyles((P) => ({
  fill: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: P.sheetBackdrop },
  panel: {
    backgroundColor: P.menu,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: P.menuBorder,
  },
  behind: {
    ...StyleSheet.absoluteFill,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    overflow: 'hidden',
  },
  // The strip that takes the drag: the grabber with the room above and below it.
  grabberArea: { paddingVertical: 8 },
  slim: { paddingTop: 6, paddingBottom: 2 },
  grabber: { width: 36, height: 4, borderRadius: 2, backgroundColor: P.grabber, alignSelf: 'center' },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 8,
    minHeight: 32,
  },
  back: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  titleText: { color: P.foreground, fontSize: 15, lineHeight: TITLE_LINE, fontWeight: '600' },
  title: { flex: 1 },
  wholeTitle: { flex: 1 },
  /** The pill sheets' muted detail line (`AgentPanels.tsx` `MenuMeta`'s look), tucked under the title. */
  subtitle: { color: P.cardMuted, fontSize: PROSE_SIZE, paddingHorizontal: 16, marginTop: -4, paddingBottom: 8 },
}));
