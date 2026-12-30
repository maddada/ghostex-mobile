/**
 * The box at the bottom of Media Gen, which asks for a picture or a video as a chat's box asks an agent: the picture
 * it starts from, the words, and under them what to make, the model, the shape and number or a video's length and
 * sharpness, and the send arrow with the price. The choices open as sheets.
 */

import { useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Glyph, type GlyphName } from '../chat/native/cards/icons';
import ActionSheet from '../components/common/ActionSheet';
import BottomSheet from '../components/common/BottomSheet';
import { DialogTitle } from '../components/common/dialog/DialogParts';
import WideSwitch from '../components/common/WideSwitch';
import { MediaGenCopy } from '../copy/mediaGen';
import { useAppearance, type Appearance } from '../theme/useAppearance';
import type { MediaKind, MediaPicture } from './api';
import ModelSheet, { nameAndSource, type MediaModels } from './ModelSheet';
import PictureLookSheet, { pictureLookWords, ShapeMark, type PictureLook } from './PictureLookSheet';
import { wishedSeconds, wishedVoice, type SoundFacts, type SoundWish } from './sound';
import SoundSheet, { soundTypeName } from './SoundSheet';

export type VideoLook = { seconds: number; resolution: string };

const KIND_ICON: Record<MediaKind, GlyphName> = { image: 'photo', edit: 'wand', video: 'player-play', audio: 'volume' };
const VIDEO_SECONDS = [5, 8];
const VIDEO_RESOLUTIONS = ['480p', '720p', '1080p'];

function kindLabel(kind: MediaKind): string {
  switch (kind) {
    case 'image':
      return MediaGenCopy.makePicture;
    case 'edit':
      return MediaGenCopy.makeEdit;
    case 'video':
      return MediaGenCopy.makeVideo;
    case 'audio':
      return MediaGenCopy.makeSound;
  }
}

export default function MediaGenBox({
  kind,
  onKind,
  picture,
  onPickPicture,
  onRemovePicture,
  prompt,
  onPrompt,
  models,
  price,
  look,
  onLook,
  video,
  onVideo,
  audio,
  busy,
  paused,
  onSend,
}: {
  kind: MediaKind;
  onKind: (kind: MediaKind) => void;
  picture: MediaPicture | null;
  onPickPicture: () => void;
  onRemovePicture: () => void;
  prompt: string;
  onPrompt: (prompt: string) => void;
  models: MediaModels;
  /** What sending costs now; `null` when a plan has it or there is nothing to price yet. */
  price: string | null;
  look: PictureLook;
  onLook: (look: PictureLook) => void;
  video: VideoLook;
  onVideo: (video: VideoLook) => void;
  /** Missing on a computer from before sound. */
  audio?: {
    wish: SoundWish;
    onWish: (wish: SoundWish) => void;
    facts: SoundFacts | null;
    sampleOf: (sample: string) => Promise<string>;
  };
  /** One is being made: the words can be typed, the next one waits. */
  busy: boolean;
  paused: boolean;
  onSend: () => void;
}) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const [sheet, setSheet] = useState<'kind' | 'model' | 'look' | 'video' | 'sound' | null>(null);
  const close = () => setSheet(null);
  const ready = prompt.trim().length > 0 && !busy && !paused;
  return (
    <View style={styles.box}>
      {kind === 'image' || kind === 'audio' ? null : picture === null ? (
        <Pressable
          accessibilityRole="button"
          onPress={onPickPicture}
          style={({ pressed }) => [styles.addPicture, pressed && styles.pressed]}
        >
          <Glyph name="photo" size={18} color={appearance.foreground} />
          <Text style={styles.addPictureLabel}>
            {kind === 'edit' ? MediaGenCopy.addPictureToEdit : MediaGenCopy.addPictureToVideo}
          </Text>
        </Pressable>
      ) : (
        <View style={styles.pictureRow}>
          <Pressable accessibilityRole="button" accessibilityLabel={MediaGenCopy.changePicture} onPress={onPickPicture}>
            <Image source={{ uri: picture.uri }} style={styles.picture} resizeMode="cover" />
          </Pressable>
          <Text style={styles.pictureHint}>
            {kind === 'edit' ? MediaGenCopy.editPictureHint : MediaGenCopy.videoPictureHint}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={MediaGenCopy.removePicture}
            onPress={onRemovePicture}
            style={({ pressed }) => [styles.round, pressed && styles.pressed]}
          >
            <Glyph name="x" size={18} color={appearance.muted} />
          </Pressable>
        </View>
      )}
      <TextInput
        style={styles.input}
        value={prompt}
        onChangeText={onPrompt}
        placeholder={
          kind === 'image'
            ? MediaGenCopy.describePicture
            : kind === 'edit'
              ? MediaGenCopy.describeEdit
              : kind === 'video'
                ? MediaGenCopy.describeVideo
                : audio?.wish.sound === 'voice'
                  ? MediaGenCopy.describeVoice
                  : MediaGenCopy.describeSound
        }
        placeholderTextColor={appearance.muted}
        multiline
      />
      <View style={styles.controls}>
        <Choice
          styles={styles}
          appearance={appearance}
          icon={KIND_ICON[kind]}
          iconOnly
          label={kindLabel(kind)}
          name={MediaGenCopy.make}
          onPress={() => setSheet('kind')}
        />
        <Choice
          styles={styles}
          appearance={appearance}
          quiet
          shrinks
          label={nameAndSource(models.label)[0]}
          name={MediaGenCopy.model}
          onPress={() => setSheet('model')}
        />
        {kind === 'image' || kind === 'edit' ? (
          <Choice
            styles={styles}
            appearance={appearance}
            quiet
            // The outline says the shape, so that the model's name has room.
            mark={<ShapeMark shape={look.shape} size={20} color={appearance.muted} />}
            label={String(look.count)}
            spoken={pictureLookWords(look)}
            name={MediaGenCopy.pictureLook}
            onPress={() => setSheet('look')}
          />
        ) : null}
        {kind === 'video' ? (
          <Choice
            styles={styles}
            appearance={appearance}
            quiet
            label={`${MediaGenCopy.seconds(video.seconds)} · ${video.resolution}`}
            name={MediaGenCopy.videoLook}
            onPress={() => setSheet('video')}
          />
        ) : null}
        {kind === 'audio' && audio !== undefined ? (
          <Choice
            styles={styles}
            appearance={appearance}
            quiet
            label={soundWords(audio.facts, audio.wish)}
            name={MediaGenCopy.sound}
            onPress={() => setSheet('sound')}
          />
        ) : null}
        <View style={styles.space} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={price === null ? MediaGenCopy.send : `${MediaGenCopy.send}, ${price}`}
          accessibilityState={{ disabled: !ready, busy }}
          disabled={!ready}
          onPress={() => (models.spec.length === 0 ? setSheet('model') : onSend())}
          style={({ pressed }) => [styles.send, pressed && styles.sendPressed, !ready && !busy && styles.off]}
        >
          {busy ? (
            <ActivityIndicator size="small" color={appearance.foreground} />
          ) : (
            <>
              {price === null ? null : <Text style={styles.price}>{price}</Text>}
              <Glyph name="arrow-up" size={21} color={appearance.foreground} />
            </>
          )}
        </Pressable>
      </View>

      <ActionSheet
        visible={sheet === 'kind'}
        title={MediaGenCopy.make}
        onClose={close}
        items={(
          [
            ['image', MediaGenCopy.makePictureDetail],
            ['edit', MediaGenCopy.makeEditDetail],
            ['video', MediaGenCopy.makeVideoDetail],
            ...(audio === undefined ? [] : ([['audio', MediaGenCopy.makeSoundDetail]] as const)),
          ] as const
        ).map(([value, detail]) => ({
          key: value,
          label: kindLabel(value),
          detail,
          selected: value === kind,
          onPress: () => {
            onKind(value);
            close();
          },
        }))}
      />
      <ModelSheet visible={sheet === 'model'} onClose={close} models={models} />
      <PictureLookSheet visible={sheet === 'look'} onClose={close} look={look} onLook={onLook} />
      <BottomSheet visible={sheet === 'video'} onClose={close}>
        <DialogTitle>{MediaGenCopy.videoLook}</DialogTitle>
        <Text style={styles.heading}>{MediaGenCopy.length}</Text>
        <WideSwitch
          accessibilityLabel={MediaGenCopy.length}
          items={VIDEO_SECONDS.map((seconds) => ({ key: String(seconds), label: MediaGenCopy.seconds(seconds) }))}
          selected={String(video.seconds)}
          onSelect={(seconds) => onVideo({ ...video, seconds: Number(seconds) })}
        />
        <Text style={styles.heading}>{MediaGenCopy.sharpness}</Text>
        <WideSwitch
          accessibilityLabel={MediaGenCopy.sharpness}
          items={VIDEO_RESOLUTIONS.map((resolution) => ({ key: resolution, label: resolution }))}
          selected={video.resolution}
          onSelect={(resolution) => onVideo({ ...video, resolution })}
        />
      </BottomSheet>
      {audio === undefined ? null : <SoundSheet visible={sheet === 'sound'} onClose={close} {...audio} />}
    </View>
  );
}

/** "George" for a voice, "Music · 30 s" for the others. */
function soundWords(facts: SoundFacts | null, wish: SoundWish): string {
  if (wish.sound === 'voice') return (facts === null ? null : wishedVoice(facts, wish)?.label) ?? MediaGenCopy.soundVoice;
  const seconds = facts === null ? null : wishedSeconds(facts, wish);
  const name = soundTypeName(wish.sound);
  return seconds === null ? name : `${name} · ${MediaGenCopy.seconds(seconds)}`;
}

/** A word with a small arrow that opens a sheet of choices, as in a chat's box. */
function Choice({
  styles,
  appearance,
  icon,
  mark,
  label,
  spoken = label,
  name,
  quiet = false,
  shrinks = false,
  iconOnly = false,
  onPress,
}: {
  styles: ReturnType<typeof createStyles>;
  appearance: Appearance;
  icon?: GlyphName;
  /** Drawn in the icon's place. */
  mark?: ReactNode;
  label: string;
  /** What a screen reader says for a label that is not a word. */
  spoken?: string;
  /** What is chosen here, read before the choice by a screen reader. */
  name: string;
  quiet?: boolean;
  shrinks?: boolean;
  iconOnly?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${spoken}`}
      onPress={onPress}
      style={({ pressed }) => [styles.choice, shrinks && styles.choiceShrinks, pressed && styles.pressed]}
    >
      {icon === undefined ? null : <Glyph name={icon} size={18} color={appearance.foreground} />}
      {mark}
      {iconOnly ? null : (
        <Text style={[styles.choiceLabel, quiet && { color: appearance.muted }]} numberOfLines={1}>
          {label}
        </Text>
      )}
      <Glyph name="chevron-down" size={15} color={appearance.muted} />
    </Pressable>
  );
}

const createStyles = (appearance: Appearance) =>
  StyleSheet.create({
    box: {
      borderRadius: 18,
      paddingTop: 10,
      paddingBottom: 6,
      paddingHorizontal: 8,
      backgroundColor: appearance.panel,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: 'transparent',
    },
    pressed: { backgroundColor: appearance.neutralFill },
    addPicture: {
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 12,
      marginBottom: 6,
      borderRadius: 12,
      backgroundColor: appearance.neutralFill,
    },
    addPictureLabel: { flexShrink: 1, color: appearance.foreground, fontSize: 14, fontWeight: '500' },
    pictureRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 4, marginBottom: 6 },
    picture: { width: 52, height: 52, borderRadius: 10, backgroundColor: appearance.neutralFill },
    pictureHint: { flex: 1, color: appearance.muted, fontSize: 13, lineHeight: 18 },
    round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
    input: {
      minHeight: 40,
      maxHeight: 132,
      paddingHorizontal: 4,
      paddingTop: 8,
      paddingBottom: 8,
      color: appearance.foreground,
      fontSize: 16,
      lineHeight: 21,
      textAlignVertical: 'top',
    },
    controls: { flexDirection: 'row', alignItems: 'center', minHeight: 48 },
    choice: { height: 44, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 6, borderRadius: 10 },
    choiceShrinks: { flexShrink: 1, minWidth: 44 },
    choiceLabel: { flexShrink: 1, color: appearance.foreground, fontSize: 14 },
    space: { flex: 1 },
    price: { color: appearance.foreground, fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] },
    send: {
      minWidth: 44,
      height: 44,
      flexDirection: 'row',
      gap: 5,
      paddingHorizontal: 11,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: appearance.primaryFill,
    },
    sendPressed: { backgroundColor: appearance.primaryFillPressed },
    off: { opacity: 0.4 },
    heading: {
      color: appearance.muted,
      fontSize: 13,
      fontWeight: '600',
      marginTop: 18,
      marginBottom: 8,
      marginHorizontal: 4,
    },
  });
