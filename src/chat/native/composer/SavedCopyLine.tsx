/**
 * The small line above the chat box while the chat shows its saved copy and Ghostex has not
 * answered yet (`saved_copy_line.rs` on desktop): "Updating" with a spinner, then "Ghostex is busy,
 * so this may be out of date." with Try now. gx-chat-core decides when it shows and what it says
 * (`savedCopy`, `extras/saved_copy.rs`, which holds the user's decision); this only lays it out.
 */

import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import type { UserAction } from '../../rust/actions';
import type { SavedCopyNotice } from '../../rust/document';
import { themedStyles, useTranscriptTheme } from '../transcript/theme';

export function SavedCopyLine({
  notice,
  dispatch,
}: {
  notice: SavedCopyNotice;
  dispatch: (action: UserAction) => void;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  return (
    <View style={styles.row} accessibilityRole="text" accessibilityLiveRegion="polite">
      {notice.stage === 'updating' ? <ActivityIndicator size="small" color={P.muted} style={styles.spinner} /> : null}
      <Text style={styles.title} numberOfLines={2}>
        {notice.title}
      </Text>
      {notice.action ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={notice.action}
          onPress={() => dispatch({ type: 'retry' })}
          style={({ pressed }) => [styles.button, pressed ? styles.pressed : null]}
        >
          <Text style={styles.buttonText}>{notice.action}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const useStyles = themedStyles((P) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 28, paddingHorizontal: 6 },
  spinner: { transform: [{ scale: 0.7 }] },
  title: { color: P.muted, fontSize: 12, flexShrink: 1 },
  button: {
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: P.border,
    justifyContent: 'center',
  },
  pressed: { backgroundColor: P.border },
  buttonText: { color: P.primary, fontSize: 12.5 },
}));
