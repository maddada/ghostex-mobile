/**
 * The dictation choices the microphone offers when the chat's computer can't transcribe and has no Hex or
 * Superwhisper (`offersDictationChoices` in voice/dictateModel.ts): a dictation app on the phone (recommended), this
 * phone's own recognizer, or Hex on the computer.
 *
 * CDXC:Dictate 2026-12-03 DECISION: User (Q5832 "sheet", "A sheet with three choices"): "Opens from the microphone,
 * explains the trade-off, recommends a dictation app". The user's note (Q5444): "say it's faster but less accurate to
 * do the on device one vs on pc one or an app like wispr flow or hex on mobile (recommend those mobile apps for
 * transcription on phone)". The words are the page's: "<computer> can't transcribe yet", "It has no Hex or
 * Superwhisper. Pick how to dictate.", then Use a dictation app (Recommended), Use this phone and Set up Hex on
 * <computer>. No Hex app for phones could be confirmed, so the dictation app row names Wispr Flow and opens its store
 * page. "Use this phone" turns on Settings › Dictation › Dictate on this phone and starts dictating at once.
 */

import { useRef, useState } from 'react';
import { Linking, Platform } from 'react-native';

import ActionSheet from '../../../components/common/ActionSheet';
import { useSheetMount } from '../../../components/common/useSheetMount';
import { phoneRecognizerAvailable, phoneRecognizesOffline } from '../../../voice/phoneDictation';

/** Wispr Flow's store page: the App Store on an iPhone, Google Play on Android. */
const DICTATION_APP_URL =
  Platform.OS === 'ios'
    ? 'https://apps.apple.com/app/id6497229487'
    : 'https://play.google.com/store/apps/details?id=com.wispr.flowapp';

type PhoneDictationSheetProps = {
  visible: boolean;
  /** The chat's computer by name ("MacBook"). */
  computer: string;
  onClose: () => void;
  /** Use this phone: the switch goes on and dictation starts. */
  onUsePhone: () => void;
  /** Set up Hex: its own sheet, once this one has left. */
  onSetUpHex: () => void;
};

export function PhoneDictationSheet(props: PhoneDictationSheetProps) {
  const { mounted, done } = useSheetMount(props.visible);
  return mounted ? <PhoneDictationSheetBody {...props} onAfterClose={done} /> : null;
}

function PhoneDictationSheetBody({
  visible,
  computer,
  onClose,
  onUsePhone,
  onSetUpHex,
  onAfterClose,
}: PhoneDictationSheetProps & { onAfterClose: () => void }) {
  const setUpHex = useRef(false);
  // CDXC:Dictate 2027-01-01 WHY: asked as it opens, not with each drawing. The closed sheet is drawn again with every
  // change of the chat, some 20 times while one opens, and these questions to the phone took 60 to 76 ms of that.
  const [phone, setPhone] = useState(() => ({
    open: visible,
    recognizer: visible ? phoneRecognizerAvailable() : false,
    offline: visible ? phoneRecognizesOffline() : false,
  }));
  if (visible !== phone.open) {
    setPhone(
      visible
        ? { open: true, recognizer: phoneRecognizerAvailable(), offline: phoneRecognizesOffline() }
        : { ...phone, open: false },
    );
  }
  const { recognizer, offline } = phone;
  return (
    <ActionSheet
      visible={visible}
      title={`${computer} can't transcribe yet`}
      subtitle="It has no Hex or Superwhisper. Pick how to dictate."
      onClose={onClose}
      onClosed={() => {
        if (setUpHex.current) {
          setUpHex.current = false;
          onSetUpHex();
        }
        onAfterClose();
      }}
      items={[
        {
          key: 'app',
          label: 'Use a dictation app',
          recommended: true,
          detail: 'Wispr Flow and similar keyboards type into any box on the phone, accurately.',
          onPress: () => {
            onClose();
            void Linking.openURL(DICTATION_APP_URL).catch(() => undefined);
          },
        },
        {
          key: 'phone',
          label: 'Use this phone',
          detail: recognizer
            ? offline
              ? 'Faster but less accurate. Works offline.'
              : 'Faster but less accurate.'
            : 'This phone has no speech recognizer Ghostex can use.',
          disabled: !recognizer,
          onPress: () => {
            onClose();
            onUsePhone();
          },
        },
        {
          key: 'hex',
          label: `Set up Hex on ${computer}`,
          detail: 'The most accurate. Ghostex does it for you in a few minutes.',
          onPress: () => {
            setUpHex.current = true;
            onClose();
          },
        },
      ]}
    />
  );
}
