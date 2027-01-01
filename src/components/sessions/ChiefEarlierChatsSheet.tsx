/**
 * Earlier Chats of Ghostex AI: every computer's past chats in one list, newest first, with title and date; a tap opens
 * one, restoring it when it was closed. They come from the lists the phone holds, then from each computer's
 * `ghostex chief status --json` (`pastChats`). The last row, History, opens the row's computer's closed chats.
 *
 * Mirrors the desktop's Earlier Chats menu (apps/desktop/src/app/native_sidebar/chief.rs
 * `show_native_sidebar_chief_earlier`, commit f76c9a478).
 */

import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { useWasmMaskedTexts } from '../../broadcast/wasmMask';
import {
  earlierChiefRows,
  formatChiefEarlierChatDate,
  HOME_LABEL,
  type ChiefEarlierChat,
  type ChiefEarlierRow,
} from '../../contract/chief';
import type { GhostexMobileSummary } from '../../contract/mobileSummary';
import { sessionMenuIcon } from '../../session-menu/glyphs';
import { GhostexRadii, GhostexStrokeWidth } from '../../theme/palette';
import { useAppearance, type Appearance } from '../../theme/useAppearance';
import { useHour24 } from '../../time/clock';
import BottomSheet from '../common/BottomSheet';
import { ChevronRightGlyph, MessageCircleGlyph } from './icons';

export type ChiefEarlierChatsSheetProps = {
  visible: boolean;
  /** Optional subtitle (for example, the computer name when viewing another computer's Ask Ghostex AI). */
  subtitle?: string;
  /** The computer whose row opened the sheet; its chats carry no computer's name. */
  machineId: string;
  /** What that computer already answered when its menu opened, or `null` to ask it here. */
  initialChats?: readonly ChiefEarlierChat[] | null;
  /** That computer and every other connected one. */
  computers: readonly { id: string; label: string; summary: GhostexMobileSummary | null }[];
  /** Asks one of `computers` for its earlier chats. */
  load: (machineId: string) => Promise<ChiefEarlierChat[]>;
  /** Opens one of the chats (waking it if asleep). */
  onOpenChat: (row: ChiefEarlierRow) => void;
  /** Opens Main Hub's History (closed chats); omitted when the computer has no home project. */
  onOpenHistory?: () => void;
  onClose: () => void;
};

export default function ChiefEarlierChatsSheet({
  visible,
  subtitle,
  machineId,
  initialChats = null,
  computers,
  load,
  onOpenChat,
  onOpenHistory,
  onClose,
}: ChiefEarlierChatsSheetProps) {
  useHour24();
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const [answered, setAnswered] = useState<Record<string, readonly ChiefEarlierChat[]>>(() =>
    initialChats === null ? {} : { [machineId]: initialChats },
  );
  const [failed, setFailed] = useState<readonly string[]>([]);

  useEffect(() => {
    let cancelled = false;
    for (const { id } of computers) {
      if (answered[id] !== undefined) continue;
      load(id).then(
        (chats) => {
          if (!cancelled) setAnswered((known) => ({ ...known, [id]: chats }));
        },
        () => {
          if (!cancelled) setFailed((known) => [...known, id]);
        },
      );
    }
    return () => {
      cancelled = true;
    };
    // Each computer is asked once per opening (the sheet mounts when it opens).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows = earlierChiefRows(machineId, computers, answered);
  const loading = computers.some(({ id }) => answered[id] === undefined && !failed.includes(id));
  const failedNames = computers.filter(({ id }) => failed.includes(id)).map(({ label }) => label);
  const nowMs = Date.now();
  // Chat titles and computer names are masked like the session list in Broadcast mode.
  const masked = useWasmMaskedTexts([
    subtitle ?? '',
    ...failedNames,
    ...rows.flatMap((row) => [row.chat.title, row.machineLabel ?? '']),
  ]);

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <Text style={styles.title} numberOfLines={1}>
        Earlier Chats
      </Text>
      {subtitle !== undefined && subtitle.length > 0 ? (
        <Text style={styles.subtitle} numberOfLines={1}>
          {masked(subtitle)}
        </Text>
      ) : null}

      <View style={styles.list}>
        {!loading && rows.length === 0 && failed.length === 0 ? (
          <Text style={styles.empty}>No earlier chats yet.</Text>
        ) : null}

        {rows.map((row) => {
          const { chat } = row;
          const computer = row.machineLabel === null ? '' : masked(row.machineLabel);
          const detail = [computer, formatChiefEarlierChatDate(chat.lastActiveAt, nowMs)]
            .filter((part) => part.length > 0)
            .join(' · ');
          return (
            <Pressable
              key={`${row.machineId}:${chat.sessionId}`}
              accessibilityRole="button"
              accessibilityLabel={detail.length > 0 ? `${masked(chat.title)}, ${detail}` : masked(chat.title)}
              style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
              onPress={() => onOpenChat(row)}
            >
              <View style={styles.iconSlot}>
                <MessageCircleGlyph size={16} color={appearance.muted} />
              </View>
              <View style={styles.rowText}>
                <Text style={styles.rowTitle} numberOfLines={2}>
                  {masked(chat.title)}
                </Text>
                {detail.length > 0 ? (
                  <Text style={styles.rowDate} numberOfLines={1}>
                    {detail}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          );
        })}

        {loading ? (
          <View style={styles.stateBox}>
            <ActivityIndicator size="small" color={appearance.muted} />
          </View>
        ) : null}

        {failedNames.map((name) => (
          <Text key={name} style={styles.error}>
            {masked(name)} didn&apos;t answer, so some of its earlier chats may be missing.
          </Text>
        ))}

        {onOpenHistory !== undefined ? (
          <>
            <View style={styles.separator} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`History, ${HOME_LABEL}`}
              style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
              onPress={onOpenHistory}
            >
              <View style={styles.iconSlot}>
                {sessionMenuIcon('history', { size: 16, color: appearance.foreground })}
              </View>
              <View style={styles.rowText}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  History
                </Text>
                <Text style={styles.rowDate} numberOfLines={1}>
                  Closed chats in {HOME_LABEL}
                </Text>
              </View>
              <ChevronRightGlyph size={16} color={appearance.muted} />
            </Pressable>
          </>
        ) : null}
      </View>
    </BottomSheet>
  );
}

const createStyles = (appearance: Appearance) =>
  StyleSheet.create({
    title: {
      color: appearance.foreground,
      fontSize: 17,
      fontWeight: '600',
    },
    subtitle: {
      color: appearance.muted,
      fontSize: 13,
      marginTop: 2,
    },
    list: {
      marginTop: 12,
      gap: 6,
    },
    stateBox: {
      paddingVertical: 18,
      alignItems: 'center',
    },
    empty: {
      color: appearance.muted,
      fontSize: 13,
      paddingVertical: 12,
      paddingHorizontal: 4,
    },
    error: {
      color: appearance.danger,
      fontSize: 13,
      lineHeight: 18,
      paddingVertical: 8,
      paddingHorizontal: 4,
    },
    row: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: GhostexRadii.row,
      backgroundColor: appearance.card,
      borderWidth: GhostexStrokeWidth,
      borderColor: appearance.border,
    },
    rowPressed: {
      backgroundColor: appearance.cardActive,
    },
    iconSlot: {
      width: 20,
      alignItems: 'center',
      justifyContent: 'center',
    },
    rowText: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    rowTitle: {
      color: appearance.foreground,
      fontSize: 14.5,
      fontWeight: '500',
    },
    rowDate: {
      color: appearance.muted,
      fontSize: 12,
    },
    separator: {
      height: GhostexStrokeWidth,
      backgroundColor: appearance.border,
      marginVertical: 4,
    },
  });
