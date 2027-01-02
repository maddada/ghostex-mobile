/**
 * Generic confirm dialog: title, optional body, optional highlighted target line, confirm button (destructive tint
 * option) + cancel. When `cancelLabel` is null the dialog is informational (a single Close-style button).
 * `selectableBody` renders the body as selectable text so users can copy commands when no clipboard module is
 * available. Drawn as the app's dialog sheet (`HostedDialogSheet`), the same as `showAlert()`: buttons stacked, the
 * confirm on top and Cancel under it; Back, a tap outside or a drag down run `onDismiss`.
 */

import { useCallback, useMemo, useRef, type ReactNode } from 'react';
import { useAppearance, type Appearance } from '../../theme/useAppearance';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useWasmMaskedTexts } from '../../broadcast/wasmMask';
import { useAnswerGuard } from '../../chat/native/cards/AnswerGuard';
import { HostedDialogSheet } from './dialog/AlertHost';
import { DialogButton, DialogButtons, DialogMessage, DialogTitle } from './dialog/DialogParts';
import { useSheetMount } from './useSheetMount';

import { GhostexStrokeWidth } from '../../theme/palette';

export type ConfirmDialogProps = {
  visible: boolean;
  title: string;
  body?: string;
  /** Highlighted line naming the target, e.g. "{alias} · {title}". */
  targetLine?: string;
  confirmLabel: string;
  /** null hides the cancel button (informational dialog). */
  cancelLabel?: string | null;
  destructive?: boolean;
  /** Render the body as selectable monospace text (copy-by-hand fallback). */
  selectableBody?: boolean;
  /** A box under the body, such as "Don't ask again"; the whole line toggles it. */
  checkbox?: { label: string; checked: boolean; onToggle: () => void };
  /** Drawn above the buttons, such as a switch that belongs to the question. */
  children?: ReactNode;
  /** Both buttons drawn alike, for a question with no answer suggested (the cancel button is the other answer). */
  equalButtons?: boolean;
  /** What a dialog that comes by itself asks about: its buttons then stay with that and wait (`useAnswerGuard`). */
  asksAbout?: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** A tap outside or the back gesture; `onCancel` when omitted. */
  onDismiss?: () => void;
  /** The dialog has finished leaving (after slide-out on Android, and native Modal dismiss on iOS). */
  onClosed?: () => void;
};

export default function ConfirmDialog(props: ConfirmDialogProps) {
  const { mounted, done } = useSheetMount(props.visible);
  const onClosedRef = useRef(props.onClosed);
  onClosedRef.current = props.onClosed;
  const handleClosed = useCallback(() => {
    onClosedRef.current?.();
    done();
  }, [done]);
  return mounted ? <ConfirmDialogBody {...props} onClosed={handleClosed} /> : null;
}

function ConfirmDialogBody({
  visible,
  title,
  body,
  targetLine,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = false,
  selectableBody = false,
  checkbox,
  children,
  equalButtons = false,
  asksAbout,
  onConfirm,
  onCancel,
  onDismiss = onCancel,
  onClosed,
}: ConfirmDialogProps) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  // Confirmations name sessions, projects, accounts and paths: masked in Broadcast mode for every caller.
  const masked = useWasmMaskedTexts([title, body ?? '', targetLine ?? '', checkbox?.label ?? '', confirmLabel]);
  const guard = useAnswerGuard(asksAbout ?? '', [], visible);
  const answer = (send: () => void) => (asksAbout === undefined ? send : guard.press(send));
  return (
    <HostedDialogSheet visible={visible} onDismiss={onDismiss} onClosed={onClosed} accessibilityLabel={masked(title)}>
      <DialogTitle>{masked(title)}</DialogTitle>
      {body !== undefined && body.length > 0 ? (
        <DialogMessage selectable={selectableBody}>{masked(body)}</DialogMessage>
      ) : null}
      {targetLine !== undefined && targetLine.length > 0 ? (
        <Text style={styles.target} numberOfLines={1}>
          {masked(targetLine)}
        </Text>
      ) : null}
      {checkbox !== undefined ? (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: checkbox.checked }}
          accessibilityLabel={masked(checkbox.label)}
          hitSlop={8}
          onPress={checkbox.onToggle}
          style={styles.checkboxRow}
        >
          <View style={[styles.checkbox, checkbox.checked ? styles.checkboxChecked : null]}>
            {checkbox.checked ? <Text style={styles.checkboxTick}>✓</Text> : null}
          </View>
          <Text style={styles.checkboxLabel}>{masked(checkbox.label)}</Text>
        </Pressable>
      ) : null}
      {children}
      <DialogButtons>
        <DialogButton
          label={masked(confirmLabel)}
          kind={equalButtons ? 'neutral' : destructive ? 'destructive' : 'primary'}
          onPress={answer(onConfirm)}
        />
        {cancelLabel !== null ? (
          <DialogButton label={cancelLabel} kind="neutral" onPress={answer(onCancel)} />
        ) : null}
      </DialogButtons>
    </HostedDialogSheet>
  );
}

const createStyles = (appearance: Appearance) => StyleSheet.create({
  target: {
    color: appearance.foreground,
    fontSize: 14,
    fontWeight: '600',
    marginTop: 8,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 16,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 5,
    borderWidth: GhostexStrokeWidth,
    borderColor: appearance.border,
    backgroundColor: appearance.input,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    backgroundColor: appearance.accent,
    borderColor: appearance.accent,
  },
  checkboxTick: {
    color: appearance.accentForeground,
    fontSize: 13,
    lineHeight: 15,
    fontWeight: '700',
  },
  checkboxLabel: {
    color: appearance.foreground,
    fontSize: 14,
    flexShrink: 1,
  },
});
