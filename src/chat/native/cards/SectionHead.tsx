import { Pressable, Text, View } from 'react-native';

import { CountBadge } from '../../../components/common/CountBadge';
import { PROSE_LINE, PROSE_SIZE, themedStyles, useTranscriptTheme } from '../transcript/theme';
import { DOCK_HEADER_PAD_R, DockHeaderEnd } from './InboxPings';

/** An Inbox section's title that only folds: Snoozed, Recent and, in the Work panel, the groups for the agent. */
export function SectionHead({
  label,
  count,
  open,
  indented = false,
  onToggle,
}: {
  label: string;
  count: number;
  open: boolean;
  /** One of the groups inside another. */
  indented?: boolean;
  onToggle: () => void;
}) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${count}`}
      accessibilityState={{ expanded: open }}
      style={({ pressed }) => [styles.head, indented && styles.indented, pressed && { backgroundColor: P.ink(0.04) }]}
      onPress={onToggle}
    >
      <View style={styles.main}>
        <Text style={styles.label} numberOfLines={1}>
          {label}
        </Text>
        {count > 0 ? <CountBadge count={count} light={P.light} /> : null}
      </View>
      <DockHeaderEnd open={open} />
    </Pressable>
  );
}

/** How far the groups inside "For the agent" stand in. */
export const GROUP_INDENT = 12;

const useStyles = themedStyles((P) => ({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
    paddingLeft: 8,
    paddingRight: DOCK_HEADER_PAD_R,
    borderRadius: 8,
  },
  indented: { paddingLeft: 8 + GROUP_INDENT },
  main: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 },
  label: { flexShrink: 1, fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, color: P.muted },
}));
