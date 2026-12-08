/**
 * "Ghostex in one minute": the five rows and the video link, drawn by the once-only sheet
 * (`GhostexTourSheet`) and by Settings' page (`TourPage`). Words in src/copy/tour.ts; the desktop's
 * window is apps/desktop/src/app/window/ghostex_tour_modal.rs in the Ghostex repo.
 */

import { useMemo, type ReactNode } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { Glyph as CardGlyph } from '../../chat/native/cards/icons';
import { Glyph as ComposerGlyph } from '../../chat/native/composer/icons';
import { GHOSTEX_TOUR_VIDEO_URL, GhostexTourCopy } from '../../copy/tour';
import { useAppearance, type Appearance } from '../../theme/useAppearance';

/** The intro video in the browser; the tour stays where it is. */
export function openGhostexTourVideo(): void {
  void Linking.openURL(GHOSTEX_TOUR_VIDEO_URL).catch(() => {});
}

/** The five rows in a card, then "Watch the 3-minute tour". */
export function GhostexTourRows() {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const color = appearance.muted;
  const rows: readonly { icon: ReactNode; title: string; line: string }[] = [
    {
      icon: <ComposerGlyph name="message-circle" size={17} color={color} />,
      title: GhostexTourCopy.chatsTitle,
      line: GhostexTourCopy.chatsLine,
    },
    {
      icon: <ComposerGlyph name="coordinator-crown-points" size={17} color={color} />,
      title: GhostexTourCopy.coordinatorsTitle,
      line: GhostexTourCopy.coordinatorsLine,
    },
    {
      icon: <CardGlyph name="plane" size={17} color={color} />,
      title: GhostexTourCopy.autopilotTitle,
      line: GhostexTourCopy.autopilotLine,
    },
    {
      icon: <ComposerGlyph name="sparkles" size={17} color={color} />,
      title: GhostexTourCopy.boostsTitle,
      line: GhostexTourCopy.boostsLine,
    },
    {
      icon: <CardGlyph name="file-type-html" size={17} color={color} />,
      title: GhostexTourCopy.livePagesTitle,
      line: GhostexTourCopy.livePagesLine,
    },
  ];
  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        {rows.map((row, index) => (
          <View key={row.title} style={[styles.row, index > 0 ? styles.rowDivided : null]}>
            <View style={styles.icon}>{row.icon}</View>
            <View style={styles.text}>
              <Text style={styles.title}>{row.title}</Text>
              <Text style={styles.line}>{row.line}</Text>
            </View>
          </View>
        ))}
      </View>
      <Pressable
        onPress={openGhostexTourVideo}
        accessibilityRole="link"
        style={({ pressed }) => [styles.watch, pressed ? styles.watchPressed : null]}
      >
        <ComposerGlyph name="player-play" size={14} color={appearance.muted} />
        <Text style={styles.watchLabel}>{GhostexTourCopy.watch}</Text>
      </Pressable>
    </View>
  );
}

const createStyles = (appearance: Appearance) =>
  StyleSheet.create({
    wrap: {
      gap: 10,
    },
    card: {
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: appearance.border,
      backgroundColor: appearance.card,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    rowDivided: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: appearance.border,
    },
    icon: {
      paddingTop: 1,
    },
    text: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    title: {
      fontSize: 15,
      fontWeight: '600',
      color: appearance.foreground,
    },
    line: {
      fontSize: 13.5,
      lineHeight: 19,
      color: appearance.muted,
    },
    watch: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: 6,
      paddingHorizontal: 8,
      paddingVertical: 8,
      borderRadius: 8,
    },
    watchPressed: {
      backgroundColor: appearance.neutralFill,
    },
    watchLabel: {
      fontSize: 14,
      color: appearance.muted,
    },
  });
