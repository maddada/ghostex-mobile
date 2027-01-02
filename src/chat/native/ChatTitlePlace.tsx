import { StyleSheet, Text, View } from 'react-native';

import { Masked } from '../../broadcast/Masked';
import { PROSE_LINE, PROSE_SIZE, themedStyles } from './transcript/theme';

/** What a swipe shows of a chat that isn't drawn yet, or has nothing to draw as the phone keeps no rows of it. */
export default function ChatTitlePlace({ title }: { title: string }) {
  const styles = useStyles();
  return (
    <View style={styles.place} pointerEvents="none">
      <Text style={styles.title} numberOfLines={2}>
        <Masked text={title} />
      </Text>
    </View>
  );
}

const useStyles = themedStyles((theme) => ({
  place: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', padding: 32 },
  title: { color: theme.muted, fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, textAlign: 'center' },
}));
