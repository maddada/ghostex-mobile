/**
 * The slim bar that finds words: a field, how many places have them, previous, next and close. The chat
 * shows it above its messages (`SearchBar.tsx`), a Live page above the page (`cards/PageFindBar.tsx`).
 */

import type { RefObject } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance } from 'react-native';

import { Glyph } from './icons';
import { useTranscriptTheme } from './theme';

export type FindBarProps = {
  inputRef: RefObject<TextInputInstance | null>;
  query: string;
  placeholder: string;
  /** Which match is shown and how many there are ("3/12"); empty while nothing is looked for. */
  label: string;
  onQuery: (query: string) => void;
  onPrevious: () => void;
  onNext: () => void;
  onClose: () => void;
};

export function FindBar({ inputRef, query, placeholder, label, onQuery, onPrevious, onNext, onClose }: FindBarProps) {
  const theme = useTranscriptTheme();
  const button = (glyph: 'arrow-up' | 'arrow-down' | 'x', accessibilityLabel: string, onPress: () => void) => (
    <Pressable
      hitSlop={6}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [styles.button, pressed && { backgroundColor: theme.pressed }]}
    >
      <Glyph name={glyph} size={15} color={theme.muted} />
    </Pressable>
  );
  return (
    <View style={styles.row} accessibilityRole="search">
      <View
        style={[
          styles.field,
          { backgroundColor: theme.input, borderColor: theme.light ? '#e5e5e5' : 'rgba(255,255,255,0.08)' },
        ]}
      >
        <Glyph name="search" size={15} color={theme.muted} />
        <TextInput
          ref={inputRef}
          value={query}
          onChangeText={onQuery}
          onSubmitEditing={onNext}
          accessibilityLabel={placeholder}
          placeholder={placeholder}
          placeholderTextColor={theme.muted}
          returnKeyType="search"
          autoCorrect={false}
          autoCapitalize="none"
          blurOnSubmit={false}
          style={[styles.input, { color: theme.foreground }]}
        />
        {label.length > 0 ? (
          <Text accessibilityLiveRegion="polite" style={[styles.label, { color: theme.muted }]}>
            {label}
          </Text>
        ) : null}
        {button('arrow-up', 'Previous match', onPrevious)}
        {button('arrow-down', 'Next match', onNext)}
        {button('x', 'Close find', onClose)}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 16, paddingTop: 8 },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 10,
    paddingLeft: 10,
    paddingRight: 4,
    // Large text in the phone's settings makes it taller.
    minHeight: 38,
  },
  input: { flex: 1, minWidth: 0, fontSize: 14, paddingVertical: 0 },
  label: { fontSize: 12 },
  button: { width: 28, height: 28, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
});
