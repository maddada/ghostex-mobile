import { Pressable, StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';

import { SessionGroupsCopy } from '../../copy';
import { useAppearance } from '../../theme/useAppearance';
import { MenuGlyph } from '../sessions/icons';

/** A hold on the handle before it lifts its row, so a quick swipe still scrolls the page and a tap opens the menu. */
const LIFT_HOLD_MS = 250;

/** VoiceOver's two moves on a row and its handle. */
export const MOVE_ACTIONS = [
  { name: 'moveUp', label: SessionGroupsCopy.tags.moveUp },
  { name: 'moveDown', label: SessionGroupsCopy.tags.moveDown },
];

/**
 * The 44 × 44 pt handle of a row the user puts in order (Session Tags in Settings, the Spaces sheet): a hold then drag
 * moves the row, and a tap opens the move menu where the list has one. The
 * pan runs its callbacks on the JS thread (a handful of state changes per drag, as the terminal tabs' drag).
 */
export function ReorderHandle({
  label,
  color,
  onOpenMenu,
  onAccessibilityAction,
  onLift,
  onMove,
  onDrop,
  onCancel,
}: {
  label: string;
  color: string;
  onOpenMenu?: () => void;
  onAccessibilityAction: (event: AccessibilityActionEvent) => void;
  onLift: () => void;
  onMove: (dy: number) => void;
  /** How far the row was moved, and where the finger is in the window. */
  onDrop: (dy: number, finger: { x: number; y: number }) => void;
  onCancel: () => void;
}) {
  const appearance = useAppearance();
  const pan = usePanGesture({
    activateAfterLongPress: LIFT_HOLD_MS,
    runOnJS: true,
    onActivate: onLift,
    onUpdate: (event) => onMove(event.translationY),
    onDeactivate: (event) => (event.canceled ? onCancel() : onDrop(event.translationY, { x: event.absoluteX, y: event.absoluteY })),
    // A touch the system took: the row goes back and nothing is written (nothing once the drop above ended it).
    onFinalize: onCancel,
  });
  return (
    <GestureDetector gesture={pan}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityActions={MOVE_ACTIONS}
        onAccessibilityAction={onAccessibilityAction}
        onPress={onOpenMenu}
        style={({ pressed }) => [styles.handle, pressed ? { backgroundColor: appearance.cardActive } : null]}
      >
        <MenuGlyph size={18} color={color} />
      </Pressable>
    </GestureDetector>
  );
}

/**
 * The handle of a row that keeps its place in a list whose other rows have one: dimmed, and only there so that what
 * stands before the handles lines up. It does nothing and is read out by nothing.
 */
export function FixedHandle({ color }: { color: string }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={[styles.handle, styles.fixed]}
    >
      <MenuGlyph size={18} color={color} />
    </View>
  );
}

const styles = StyleSheet.create({
  handle: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  fixed: { opacity: 0.4 },
});
