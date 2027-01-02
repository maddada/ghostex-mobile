import { useSyncExternalStore } from 'react';
import { StyleSheet, Text } from 'react-native';
import { drawnMaskState, subscribeDrawnMask } from '../../broadcast/drawnRegistry';
import { shortSessionId } from '../../sessions/shortSessionId';
import { useSettingsStore } from '../../settings/store';
import { ds, type SidebarInk } from './rows';

/** Rows with an explicit label have to include the ID themselves; the others read their children. */
export function useShortSessionId(sessionId: string, ink: SidebarInk) {
  const enabled = useSettingsStore((state) => state.hydrated && state.settings.sessionsShowShortIds);
  const mask = useSyncExternalStore(subscribeDrawnMask, drawnMaskState);
  const id = shortSessionId(sessionId, enabled, mask.mask);
  if (!id) return null;
  return {
    spoken: id.spoken,
    chip: (
      <Text
        accessible={false}
        accessibilityLabel={id.spoken}
        numberOfLines={1}
        style={[styles.chip, { color: ink.muted, borderColor: ink.threadLine }]}
      >
        {id.text}
      </Text>
    ),
  };
}

const styles = StyleSheet.create({
  chip: {
    flexShrink: 0,
    writingDirection: 'ltr',
    fontSize: ds(11),
    fontVariant: ['tabular-nums'],
    paddingHorizontal: ds(4),
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: ds(5),
  },
});
