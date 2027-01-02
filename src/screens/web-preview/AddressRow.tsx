/**
 * The address in the web page's one-row header: a short button (`localhost:3000`, `example.com`) that turns into the
 * whole address in a field, at the same height, so nothing under the header moves.
 */

import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { WebPreviewCopy } from '../../copy';
import { useAppearance } from '../../theme/useAppearance';
import { parseAddressInput } from '../../webPreview/urls';
import { useWebPreviewStyles } from './styles';

/** `shown` is already safe to draw in Broadcast mode. */
export function AddressButton({ shown, onPress }: { shown: string; onPress: () => void }) {
  const styles = useWebPreviewStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={WebPreviewCopy.addressButtonLabel(shown)}
      accessibilityHint={WebPreviewCopy.addressButtonHint}
      onPress={onPress}
      style={styles.addressTouch}
    >
      {({ pressed }) => (
        <View style={[styles.addressPill, pressed && styles.toolbarButtonPressed]}>
          {/* Cut at the front: the end of a long name says whose site it is, and holds the port. */}
          <Text style={styles.addressPillText} numberOfLines={1} ellipsizeMode="head">
            {shown}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

/**
 * The address being edited, selected whole. It stays open when the keyboard goes, so nothing typed is lost; Cancel,
 * a tap on the page, Android's back and an address that opens end it.
 */
export function AddressField({
  address,
  masked,
  onOpen,
  onCancel,
  onInvalid,
}: {
  /** The whole address of the page on screen. */
  address: string;
  /** Broadcast mode hides this address: the field starts empty. */
  masked: boolean;
  onOpen: (url: string) => void;
  onCancel: () => void;
  /** Whether what was entered is no address, until something else is typed. */
  onInvalid: (invalid: boolean) => void;
}) {
  const appearance = useAppearance();
  const styles = useWebPreviewStyles();
  const [draft, setDraft] = useState(masked ? '' : address);
  const submit = (): void => {
    if (draft.trim().length === 0) {
      onCancel();
      return;
    }
    const url = parseAddressInput(draft);
    if (url === null) onInvalid(true);
    else onOpen(url);
  };
  return (
    <>
      <TextInput
        keyboardAppearance={appearance.light ? 'light' : 'dark'}
        autoFocus
        style={styles.addressField}
        value={draft}
        onChangeText={(value) => {
          setDraft(value);
          onInvalid(false);
        }}
        onSubmitEditing={submit}
        accessibilityLabel={WebPreviewCopy.addressLabel}
        placeholder={WebPreviewCopy.addressPlaceholder}
        placeholderTextColor={appearance.muted}
        keyboardType="url"
        returnKeyType="go"
        submitBehavior="submit"
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        selectTextOnFocus={!masked}
        clearButtonMode="while-editing"
      />
      <Pressable
        accessibilityRole="button"
        onPress={onCancel}
        style={({ pressed }) => [styles.addressCancel, pressed && styles.toolbarButtonPressed]}
      >
        <Text style={styles.addressCancelLabel}>{WebPreviewCopy.addressCancel}</Text>
      </Pressable>
    </>
  );
}
