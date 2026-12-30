import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PROSE_LINE, PROSE_SIZE } from '../transcript/theme';

// CDXC:Coordinators 2026-12-21 DECISION: In every phone Inbox section the mark
// sits beside the first title line, even when the title wraps.
export function InboxRowIcon({ children }: { children: ReactNode }) {
  return (
    <View style={inboxRow.icon}>
      <FirstLine />
      {children}
    </View>
  );
}

/** What stands behind a row's title (a rating, how often it came up), centred on the title's first line. */
export function InboxRowMarks({ children }: { children: ReactNode }) {
  return (
    <View style={inboxRow.marks}>
      <FirstLine />
      <View style={inboxRow.marksIn}>{children}</View>
    </View>
  );
}

/**
 * An empty line of the title's text, which makes the box around it as tall as the title's first line. `fontScale` can't
 * say how tall that is: since Android 14 large text grows less than it (1.6 times at 2.0).
 */
function FirstLine() {
  return (
    <Text aria-hidden numberOfLines={1} style={inboxRow.firstLine}>
      {'\u200b'}
    </Text>
  );
}

export const inboxRow = StyleSheet.create({
  // Leave room at the panel edge for the phone's side handle. Only the title
  // column gives up width to the count and age.
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingRight: 10 },
  icon: { width: 14, flexShrink: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  marks: { flexShrink: 0, flexDirection: 'row', alignItems: 'center' },
  marksIn: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  firstLine: { fontSize: PROSE_SIZE, lineHeight: PROSE_LINE },
  title: { flex: 1, minWidth: 0 },
});
