/**
 * An error or wait the chat shows on its own (a refused send, "Couldn't reach …", an approval wait): the icon in its
 * tone, a short title, the reason or what to do under it, and the buttons the old error line carried. Anything longer
 * waits behind Details. What it says is the core's `operationErrorCard` (gx-chat-core `session/error_card.rs`, where the
 * user's decisions are recorded); this only lays it out.
 */

import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { errorWords } from '../../../components/common/errorWords';
import { GhostexUiScale } from '../../../theme/palette';
import { DetailsToggle } from './DetailsToggle';
import { Glyph } from './icons';
import { useTranscriptTheme, type TranscriptTheme } from '../transcript/theme';

export type ErrorCardValue = { tone: string; title: string; chip: string; detail: string };

/** The sidebar's failed red and the Waiting pill's amber, as desktop's `tint`. */
function tint(tone: string, theme: TranscriptTheme): string {
  if (tone === 'wait') return theme.light ? '#d97706' : '#fbbf24';
  return theme.light ? '#dc2626' : '#ef4444';
}

export function ErrorCard({
  card,
  actions,
  onDismiss,
}: {
  card: Omit<ErrorCardValue, 'chip'>;
  actions?: ReactNode;
  /** An X at the title's end, for an error that goes away once it is read. */
  onDismiss?: () => void;
}) {
  const theme = useTranscriptTheme();
  const { shown, more } = errorWords(card.title, card.detail);
  return (
    <View accessibilityRole="alert" style={[styles.card, { backgroundColor: theme.panel }]}>
      {/* Only the icon carries the colour (`ToneCard.tsx`, CDXC:SessionChat 2026-11-13). */}
      <View style={styles.icon}>
        <Glyph name={card.tone === 'wait' ? 'clock' : 'alert-circle'} size={18} color={tint(card.tone, theme)} />
      </View>
      <View style={styles.words}>
        <Text style={[styles.title, { color: theme.foreground }]}>{card.title}</Text>
        {shown.length > 0 ? (
          <Text selectable style={[styles.detail, { color: theme.cardMuted }]}>
            {shown}
          </Text>
        ) : null}
        {actions !== undefined ? <View style={styles.actions}>{actions}</View> : null}
        {more.length > 0 ? (
          <View style={styles.more}>
            <DetailsToggle lines={[more]} button />
          </View>
        ) : null}
      </View>
      {onDismiss !== undefined ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
          hitSlop={10}
          onPress={onDismiss}
          style={({ pressed }) => [styles.dismiss, pressed && { backgroundColor: theme.neutralFill }]}
        >
          <Glyph name="x" size={16} color={theme.muted} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: '100%',
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 12,
    borderRadius: GhostexUiScale.chat,
  },
  icon: { marginTop: 1 },
  words: { flex: 1, minWidth: 0 },
  title: { fontSize: 14, lineHeight: 19, fontWeight: '600' },
  detail: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  more: { marginTop: 8 },
  dismiss: { width: 24, height: 24, marginTop: -2, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
});
