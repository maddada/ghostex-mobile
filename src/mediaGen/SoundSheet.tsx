/**
 * What a sound in Media Gen should be: a voice with its sample and language, a sound effect or music with its length.
 * Only what the chosen model offers is shown.
 */

import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import BottomSheet from '../components/common/BottomSheet';
import { useSheetMount } from '../components/common/useSheetMount';
import { DialogRow, DialogTitle } from '../components/common/dialog/DialogParts';
import WideSwitch from '../components/common/WideSwitch';
import { SoundPlayer } from '../components/sound/SoundPlayer';
import { MediaGenCopy } from '../copy/mediaGen';
import { useAppearance, type Appearance } from '../theme/useAppearance';
import {
  SOUND_TYPES,
  soundLengths,
  wishedLanguage,
  wishedSeconds,
  wishedVoice,
  type SoundFacts,
  type SoundType,
  type SoundVoice,
  type SoundWish,
} from './sound';
import { mediaSoundLook } from './soundLook';

export function soundTypeName(sound: SoundType): string {
  switch (sound) {
    case 'voice':
      return MediaGenCopy.soundVoice;
    case 'effect':
      return MediaGenCopy.soundEffect;
    case 'music':
      return MediaGenCopy.soundMusic;
  }
}

export default function SoundSheet(props: {
  visible: boolean;
  onClose: () => void;
  wish: SoundWish;
  onWish: (wish: SoundWish) => void;
  /** What the chosen model offers; null while none is chosen. */
  facts: SoundFacts | null;
  /** Fetches a voice's sample as an address the player takes. */
  sampleOf: (sample: string) => Promise<string>;
}) {
  const { mounted, done } = useSheetMount(props.visible);
  if (!mounted) return null;
  return <SoundSheetBody {...props} onClosed={done} />;
}

function SoundSheetBody({
  visible,
  onClose,
  onClosed,
  wish,
  onWish,
  facts,
  sampleOf,
}: {
  visible: boolean;
  onClose: () => void;
  onClosed: () => void;
  wish: SoundWish;
  onWish: (wish: SoundWish) => void;
  facts: SoundFacts | null;
  sampleOf: (sample: string) => Promise<string>;
}) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const voice = facts === null ? null : wishedVoice(facts, wish);
  const lengths = facts === null ? [] : soundLengths(facts);
  const seconds = facts === null ? null : wishedSeconds(facts, wish);
  const language = facts === null ? null : wishedLanguage(facts, wish);
  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <DialogTitle>{MediaGenCopy.sound}</DialogTitle>
      <View style={styles.types}>
        <WideSwitch
          accessibilityLabel={MediaGenCopy.sound}
          items={SOUND_TYPES.map((sound) => ({ key: sound, label: soundTypeName(sound) }))}
          selected={wish.sound}
          onSelect={(sound) => onWish({ ...wish, sound: sound as SoundType, seconds: null })}
        />
      </View>
      {facts === null ? <Text style={styles.hint}>{MediaGenCopy.soundNeedsModel}</Text> : null}
      {wish.sound === 'voice' ? (
        <>
          {voice !== null && facts !== null ? (
            <>
              <Text style={styles.heading}>{MediaGenCopy.soundVoice}</Text>
              {typeof voice.sample === 'string' ? <Sample voice={voice} sample={voice.sample} sampleOf={sampleOf} /> : null}
              <View style={styles.rows}>
                {facts.voices.map((entry) => (
                  <DialogRow
                    key={entry.id}
                    label={entry.label}
                    {...(entry.note ? { detail: entry.note } : {})}
                    selected={entry.id === voice.id}
                    onPress={() => onWish({ ...wish, voice: entry.id })}
                  />
                ))}
              </View>
            </>
          ) : null}
          {facts !== null && facts.languages.length > 0 ? (
            <>
              <Text style={styles.heading}>{MediaGenCopy.language}</Text>
              <View style={styles.rows}>
                <DialogRow
                  label={MediaGenCopy.languageFromText}
                  selected={language === null}
                  onPress={() => onWish({ ...wish, language: null })}
                />
                {facts.languages.map((entry) => (
                  <DialogRow
                    key={entry.code}
                    label={entry.label}
                    selected={entry.code === language}
                    onPress={() => onWish({ ...wish, language: entry.code })}
                  />
                ))}
              </View>
            </>
          ) : null}
        </>
      ) : lengths.length === 1 ? (
        <Text style={styles.hint}>{MediaGenCopy.alwaysSeconds(lengths[0] as number)}</Text>
      ) : lengths.length > 1 ? (
        <>
          <Text style={styles.heading}>{MediaGenCopy.length}</Text>
          <View style={styles.rows}>
            {lengths.map((length) => (
              <DialogRow
                key={length}
                label={MediaGenCopy.seconds(length)}
                selected={length === seconds}
                onPress={() => onWish({ ...wish, seconds: length })}
              />
            ))}
          </View>
          {facts?.seconds?.wish === true ? <Text style={styles.hint}>{MediaGenCopy.lengthIsWish}</Text> : null}
        </>
      ) : null}
    </BottomSheet>
  );
}

function Sample({
  voice,
  sample,
  sampleOf,
}: {
  voice: SoundVoice;
  sample: string;
  sampleOf: (sample: string) => Promise<string>;
}) {
  const appearance = useAppearance();
  const source = useMemo(
    () => ({
      key: `media-gen-voice\n${sample}`,
      name: MediaGenCopy.sampleOf(voice.label),
      address: () => sampleOf(sample),
    }),
    [voice, sample, sampleOf],
  );
  return <SoundPlayer source={source} look={mediaSoundLook(appearance)} />;
}

const createStyles = (appearance: Appearance) =>
  StyleSheet.create({
    types: { marginTop: 14 },
    heading: {
      color: appearance.muted,
      fontSize: 13,
      fontWeight: '600',
      marginTop: 18,
      marginBottom: 8,
      marginHorizontal: 4,
    },
    rows: { gap: 6, marginTop: 8 },
    hint: { color: appearance.muted, fontSize: 14, lineHeight: 20, marginTop: 14, marginHorizontal: 4 },
  });
