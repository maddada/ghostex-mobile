/** One file of the Library: as a card with its picture, or as a row with its details. A hold opens its menu. */

import { useEffect } from 'react';
import { Image, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { Glyph, type GlyphName } from '../chat/native/cards/icons';
import { LibraryCopy } from '../copy/library';
import { formatFileSize } from '../files/preview';
import { useMachinesStore } from '../machines/store';
import { sessionSearchRelativeTime } from '../sessions/sessionSearch';
import { useBroadcastMode } from '../settingsSync/broadcastMode';
import { useAppearance, type Appearance } from '../theme/useAppearance';
import type { LibraryKind } from './api';
import type { ListedItem } from './order';
import { askForLibraryPicture, libraryPictureKey, useLibraryPicture } from './pictures';

const ICONS: Readonly<Record<LibraryKind, GlyphName>> = {
  pictures: 'photo',
  films: 'player-play',
  sounds: 'volume',
  documents: 'file-text',
  livePages: 'file-type-html',
  otherFiles: 'file',
  workingFiles: 'photo',
};

export function libraryKindName(kind: LibraryKind): string {
  return LibraryCopy[kind === 'films' ? 'videos' : kind];
}

/** The kinds with a small picture to show. */
const PICTURED: readonly LibraryKind[] = ['pictures', 'films', 'livePages', 'workingFiles'];

function Picture({ item, small, style }: { item: ListedItem; small: boolean; style: StyleProp<ViewStyle> }) {
  const { muted, neutralFill } = useAppearance();
  const hidden = useBroadcastMode();
  const machine = useMachinesStore((state) => state.machines.find((entry) => entry.id === item.machineId));
  const uri = useLibraryPicture(libraryPictureKey(item.machineId, item));
  const wanted = !hidden && !item.gone && PICTURED.includes(item.kind);
  useEffect(() => {
    if (wanted && uri === null && machine !== undefined) askForLibraryPicture(machine, item);
  }, [wanted, uri, machine, item]);
  const shown = wanted && uri !== null;
  return (
    <View style={[styles.box, { backgroundColor: neutralFill }, style]}>
      {shown ? <Image source={{ uri }} style={styles.picture} resizeMode="cover" accessible={false} /> : null}
      {shown && item.kind === 'films' ? (
        <View style={[styles.play, small ? styles.playSmall : styles.playBig]}>
          <Glyph name="player-play" size={small ? 9 : 16} color="#FFFFFF" />
        </View>
      ) : null}
      {shown ? null : <Glyph name={ICONS[item.kind]} size={small ? 18 : 26} color={muted} />}
    </View>
  );
}

export default function LibraryFile({
  item,
  computer,
  details,
  shown,
  nowMs,
  styles: look,
  onOpen,
  onMenu,
}: {
  item: ListedItem;
  /** The name of its computer, '' while there is only one. */
  computer: string;
  details: boolean;
  /** A text as it may be shown (hidden in Broadcast mode). */
  shown: (text: string) => string;
  nowMs: number;
  styles: LibraryFileStyles;
  onOpen: (item: ListedItem) => void;
  onMenu: (item: ListedItem) => void;
}) {
  const name = shown(item.name);
  const project = item.project === 'No project' ? LibraryCopy.noProject : shown(item.project);
  const where = [project, shown(computer)].filter((part) => part.length > 0).join(' · ');
  const state = item.gone ? LibraryCopy.gone : sessionSearchRelativeTime(item.at, nowMs);
  const facts = [libraryKindName(item.kind), item.gone ? '' : formatFileSize(item.bytes), state]
    .filter((part) => part.length > 0)
    .join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[name, facts, where].join(', ')}
      accessibilityActions={[{ name: 'longpress' }]}
      onAccessibilityAction={() => onMenu(item)}
      onPress={() => onOpen(item)}
      onLongPress={() => onMenu(item)}
      style={({ pressed }) => [
        details ? look.row : look.card,
        pressed ? look.pressed : null,
        item.gone ? look.gone : null,
      ]}
    >
      <Picture item={item} small={details} style={details ? look.rowPicture : look.picture} />
      <View style={details ? look.rowWords : look.words}>
        <Text style={look.name} numberOfLines={details ? 1 : 2} ellipsizeMode="middle">
          {name}
        </Text>
        <Text style={look.meta} numberOfLines={1}>
          {details ? facts : [where, state].filter((part) => part.length > 0).join(' · ')}
        </Text>
        {details ? (
          <Text style={look.meta} numberOfLines={1}>
            {where}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

export type LibraryFileStyles = ReturnType<typeof createLibraryFileStyles>;

export const createLibraryFileStyles = (appearance: Appearance) =>
  StyleSheet.create({
    card: { flex: 1, minWidth: 0, borderRadius: 14, overflow: 'hidden', backgroundColor: appearance.panel },
    row: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 8, borderRadius: 14 },
    pressed: { backgroundColor: appearance.cardActive },
    gone: { opacity: 0.55 },
    picture: { width: '100%', aspectRatio: 1.35 },
    rowPicture: { width: 64, height: 48, borderRadius: 8 },
    words: { paddingHorizontal: 11, paddingTop: 9, paddingBottom: 11, gap: 3 },
    rowWords: { flex: 1, minWidth: 0, gap: 1 },
    name: { color: appearance.foreground, fontSize: 13.5, lineHeight: 18, fontWeight: '600' },
    meta: { color: appearance.muted, fontSize: 12, lineHeight: 16 },
  });

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  picture: { ...StyleSheet.absoluteFill },
  /** Dark in both looks: it lies on a picture. */
  play: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.62)' },
  playSmall: { width: 18, height: 18, borderRadius: 9 },
  playBig: { width: 36, height: 36, borderRadius: 18 },
});
