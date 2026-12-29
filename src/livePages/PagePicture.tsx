/**
 * The small picture of a Live page, with a play sign when it has a video. Without a picture, and always in Broadcast
 * mode, the page icon stands in its place.
 */

import { useEffect } from 'react';
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Glyph } from '../chat/native/cards/icons';
import { useMachinesStore } from '../machines/store';
import { useBroadcastMode } from '../settingsSync/broadcastMode';
import { useAppearance } from '../theme/useAppearance';
import { askForPicture, pictureKey, usePicture, type PictureWidth } from './pictures';

export default function PagePicture({
  machineId,
  pageId,
  video,
  width,
  style,
}: {
  machineId: string;
  /** Null when its computer has no small picture of it. */
  pageId: string | null;
  video: boolean;
  width: PictureWidth;
  /** Its size and corners. */
  style: StyleProp<ViewStyle>;
}) {
  const { light, muted, neutralFill } = useAppearance();
  const hidden = useBroadcastMode();
  const machine = useMachinesStore((state) => state.machines.find((entry) => entry.id === machineId));
  const uri = usePicture(pageId === null ? null : pictureKey(machineId, pageId, width, light));
  useEffect(() => {
    if (!hidden && uri === null && pageId !== null && machine !== undefined) askForPicture(machine, pageId, width, light);
  }, [hidden, light, machine, pageId, uri, width]);
  const small = width === 192;
  const shown = !hidden && uri !== null;
  return (
    <View style={[styles.box, { backgroundColor: neutralFill }, style]}>
      {shown ? (
        // The top of the page, where its title is.
        <Image source={{ uri }} style={styles.picture} resizeMode="cover" accessible={false} />
      ) : video ? null : (
        <Glyph name="file-type-html" size={small ? 14 : 26} color={muted} />
      )}
      {video ? (
        <View style={[styles.play, small ? styles.playSmall : styles.playBig]}>
          <Glyph name="player-play" size={small ? 9 : 16} color="#FFFFFF" />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  picture: { ...StyleSheet.absoluteFill },
  /** Dark in both looks: it lies on a picture. */
  play: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.62)' },
  playSmall: { width: 18, height: 18, borderRadius: 9 },
  playBig: { width: 36, height: 36, borderRadius: 18 },
});
