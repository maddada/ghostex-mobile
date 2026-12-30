/**
 * The cards under a message for the films, PDFs, documents and archives it links (the core's `mediaFiles`,
 * packages/gx-chat-core/src/transcript/media_files.rs in the main repo, with the user's decision). Desktop:
 * `native_chat/media_files.rs`. A tap opens the file as its link does, holding one opens the link's menu, and Download
 * saves it on the phone.
 */

import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { DownloadButton } from '../../../components/common/DownloadButton';
import { MediaFileCopy } from '../../../copy/mediaFiles';
import { computerFileKey, downloadComputerFile } from '../../../files/savePhoneFile';
import { Glyph, type GlyphName } from '../cards/icons';
import { useOptionalNativeChatUi, useTranscriptEnv } from './context';
import { arr, obj, str, type JsonRecord } from './json';
import { OWNS_HOLD } from './messageSelection';
import { steadyHold } from './steadyHold';
import { openTranscriptMenu } from './transcriptMenuStore';

const KINDS: Record<string, { icon: GlyphName; word: keyof typeof MediaFileCopy }> = {
  Video: { icon: 'player-play', word: 'video' },
  Audio: { icon: 'volume', word: 'audio' },
  PDF: { icon: 'file-text', word: 'pdf' },
  File: { icon: 'archive', word: 'file' },
};

export const MediaFiles = memo(function MediaFiles({ files, end = false }: { files: unknown; end?: boolean }) {
  const { theme, dispatch } = useTranscriptEnv();
  const ui = useOptionalNativeChatUi();
  const list = arr(files)
    .map((entry) => obj(entry))
    .filter((entry): entry is JsonRecord => entry !== null);
  if (list.length === 0 || ui === null) return null;
  return (
    <View style={[styles.list, end && styles.end]}>
      {list.map((entry, index) => {
        const path = str(entry, 'path');
        const name = str(entry, 'name');
        const kind = KINDS[str(entry, 'kind')] ?? { icon: 'file-text' as GlyphName, word: 'document' as const };
        const file = { machineId: ui.homeMachineId, projectId: ui.projectId, sessionId: ui.sessionId, path };
        return (
          // `OWNS_HOLD`: the hold stays the card's, not the message's menu.
          <View key={index} nativeID={OWNS_HOLD} {...steadyHold(() => openTranscriptMenu({ href: path }))} style={styles.hold}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${MediaFileCopy[kind.word]}: ${name}`}
              onPress={() => dispatch({ type: 'openMarkdownLink', href: path, external: false })}
              style={[styles.card, { backgroundColor: theme.panel, borderColor: theme.border }]}
            >
              <Glyph name={kind.icon} size={20} color={theme.muted} />
              <View style={styles.words}>
                <Text style={[styles.name, { color: theme.foreground }]} numberOfLines={1} ellipsizeMode="middle">
                  {name}
                </Text>
                <Text style={[styles.kind, { color: theme.muted }]}>{MediaFileCopy[kind.word]}</Text>
              </View>
              <DownloadButton
                download={{ key: computerFileKey(file), name, start: () => downloadComputerFile(file) }}
                color={theme.muted}
              />
            </Pressable>
          </View>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  list: { width: '100%', gap: 6, paddingVertical: 2 },
  end: { alignItems: 'flex-end' },
  hold: { width: '100%', maxWidth: 420 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  words: { flex: 1, minWidth: 0 },
  name: { fontSize: 13, lineHeight: 18 },
  kind: { fontSize: 12, lineHeight: 16 },
});
