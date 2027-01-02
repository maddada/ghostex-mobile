/**
 * The usage warning on the Inbox bar: "72% used" with a warning sign, and the sheet a tap opens with what happens,
 * when, how every account stands and the choices. Every text comes from the chat core (`workDock.usageMark`,
 * `packages/gx-chat-core/src/questions/usage_mark.rs` in the main repo, which has the user's words); the computer's is
 * `apps/desktop/src/app/native_chat/work_cards/usage_mark.rs`.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useConfirmInPlace } from '../../../components/common/confirmInPlace';
import type { ChatDocument } from '../../rust/document';
import type { RustChat } from '../../rust/useRustChat';
import { Sheet } from '../composer/Sheet';
import { PROSE_LINE, PROSE_SIZE, themedStyles, useTranscriptTheme } from '../transcript/theme';
import { Glyph } from './icons';
import { arr, isTrue, obj, str, type JsonRecord } from './json';
import { actionMenuEntries } from './NoticeCard';
import type { CardHostAction } from './types';
import { VISUAL } from './WorkingStrip';

const AMBER = '#f5a524';
const PAD = 5;

/** The mark the Inbox bar shows, or null. Only the owner of a shared chat acts on its accounts. */
export function dockUsageMark(document: ChatDocument | null): JsonRecord | null {
  if (str(obj(document?.collab), 'role') === 'guest') return null;
  return obj(obj(document?.workDock)?.usageMark);
}

/** The room the bar keeps for the mark (`DockHeader`); `named` is false where it is short, for "72%" alone. */
export function usageMarkWidth(mark: JsonRecord | null, named: boolean): number {
  if (mark === null) return 0;
  return PAD * 2 + 2 + 13 + 12 + 10 + str(mark, named ? 'label' : 'short').length * 7.8;
}

export function UsageMark({
  mark,
  named,
  dispatch,
  onHostAction,
}: {
  mark: JsonRecord;
  named: boolean;
  dispatch: RustChat['dispatch'];
  onHostAction?: CardHostAction | undefined;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const [open, setOpen] = useState(false);
  const confirm = useConfirmInPlace(open);
  const busy = isTrue(mark, 'busy');
  const entries = actionMenuEntries(mark, dispatch, onHostAction)?.entries ?? [];
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={str(mark, 'title')}
        accessibilityState={{ disabled: busy, expanded: open }}
        disabled={busy}
        hitSlop={{ top: 8, bottom: 8, left: 3, right: 3 }}
        onPress={(event) => {
          event.stopPropagation?.();
          setOpen(true);
        }}
        style={({ pressed }) => [styles.chip, pressed && styles.chipPressed, busy && styles.busy]}
      >
        <Glyph name="alert-triangle" size={13} color={AMBER} />
        <Text style={styles.chipText}>{str(mark, named ? 'label' : 'short')}</Text>
        <Glyph name="chevron-down" size={12} color={P.cardMuted} />
      </Pressable>
      <Sheet visible={open} onClose={() => setOpen(false)} title={str(mark, 'title')}>
        <View style={styles.words}>
          <Text style={styles.line}>{str(mark, 'line')}</Text>
          <Text accessibilityRole="header" style={styles.heading}>
            {str(mark, 'accountsTitle')}
          </Text>
          {arr(mark.accounts).map((raw, index) => {
            const account = obj(raw);
            return (
              <View key={index} style={styles.account}>
                <Text numberOfLines={1} style={styles.name}>
                  {str(account, 'name')}
                </Text>
                <Text style={styles.state}>{str(account, 'state')}</Text>
              </View>
            );
          })}
        </View>
        <View style={styles.divider} />
        {entries.map((entry) => {
          const label = entry.confirm && confirm.isArmed(entry.confirm.key) ? entry.confirm.label : entry.label;
          const run = () => {
            setOpen(false);
            entry.run();
          };
          return (
            <Pressable
              key={entry.label}
              accessibilityRole="button"
              onPress={() => {
                if (entry.confirm !== undefined) confirm.press(entry.confirm.key, run);
                else run();
              }}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <Text style={styles.rowText}>{label}</Text>
              {entry.description !== undefined ? <Text style={styles.rowHint}>{entry.description}</Text> : null}
            </Pressable>
          );
        })}
      </Sheet>
    </>
  );
}

const useStyles = themedStyles((P) => ({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
    paddingHorizontal: PAD,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  chipPressed: { backgroundColor: P.ink(P.light ? 0.08 : 0.12), borderColor: P.ink(0.1) },
  busy: { opacity: 0.5 },
  chipText: { fontSize: VISUAL.fontSize, color: P.foreground, fontVariant: ['tabular-nums'] },
  words: { paddingHorizontal: 10, paddingBottom: 8 },
  line: { fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, color: P.foreground },
  heading: { marginTop: 14, marginBottom: 4, fontSize: 12, color: P.cardMuted },
  account: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 28 },
  name: { flex: 1, fontSize: PROSE_SIZE, color: P.foreground },
  state: { flexShrink: 0, fontSize: 13, color: P.cardMuted },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 4, marginHorizontal: 10, backgroundColor: P.ink(0.14) },
  row: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 8, borderRadius: 8 },
  rowPressed: { backgroundColor: P.ink(0.06) },
  rowText: { fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, color: P.foreground },
  rowHint: { fontSize: 13, color: P.cardMuted },
}));
