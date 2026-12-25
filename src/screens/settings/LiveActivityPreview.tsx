/**
 * What the Live Activity switches control, drawn once with sample agents, so that it is clear what they change. A
 * picture of the Lock Screen card, not live data: the real one is drawn by the widget extension
 * (modules/ghostex-live-activity/ios/Extension/GhostexActivityViews.swift, `LockScreenBoard` with rows of
 * `LockRow.Style.regular`), and the sizes, colours and words here are that card's. It is dark on a light page too, as on
 * the Lock Screen. The samples hold no approval, so no button stands here that does nothing.
 *
 * `showSessionNames` is the "Show session names" switch: a row leads with its session's sample name, or with its
 * agent's name while it is off. `hideProjectNames` leaves the projects out.
 *
 * The real card's text keeps one size; this one follows the phone's text size, as the rest of Settings does. With larger
 * text a row that has no room for its state beside the name puts state and time on a line below, and the counts wrap.
 */

import { useState } from 'react';
import { Image, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { AGENT_ICONS } from '../../assets/agentIcons.generated';
import { agentIconTint } from '../../contract/mobileSummary';
import { LiveActivityCopy } from '../../copy';
import { SidebarPalette } from '../../theme/palette';
import { useAppearance } from '../../theme/useAppearance';

type PreviewState = (typeof LiveActivityCopy.previewRows)[number]['state'];

/** The samples' states: the place in the header, most urgent first, the dot's colour, and the room dot and word take. */
const STATES: Record<PreviewState, { rank: number; color: string; width: number }> = {
  question: { rank: 0, color: SidebarPalette.ROW_QUESTION, width: 100 },
  finished: { rank: 1, color: SidebarPalette.ROW_ATTENTION, width: 64 },
  working: { rank: 2, color: SidebarPalette.ROW_WORKING, width: 64 },
};
const STATE_ORDER = [...new Set(LiveActivityCopy.previewRows.map((row) => row.state))].sort(
  (a, b) => STATES[a].rank - STATES[b].rank,
);

/** The widths the real card is drawn in (`LockScreenPresentation.widths`): the widest one that fits. */
const CARD_WIDTHS = [371, 364, 338, 320];
const FRAME_PADDING = 14;
const MARK_SIZE = 18;
const TIME_WIDTH = 35;

function cardWidth(room: number): number {
  return CARD_WIDTHS.find((width) => width <= room) ?? room;
}

/** The real card's estimate of a text's width (`GhostexHeaderFit.textWidth`). */
function textWidth(text: string, size: number, bold: boolean): number {
  let width = 0;
  for (const character of text) {
    if (/[0-9]/.test(character)) width += 0.6;
    else if (character === ' ') width += 0.27;
    else if (character === '·' || character === '.') width += 0.3;
    else width += bold ? 0.54 : 0.5;
  }
  return width * size;
}

/** Whether a row keeps its project beside the name (`GhostexHeaderFit.lockProjectFits`), at the phone's text size. */
function projectFits(name: string, project: string, state: PreviewState, fontScale: number): boolean {
  const texts = textWidth(name, 14.5, true) + textWidth(project, 12.5, false) + STATES[state].width + TIME_WIDTH;
  return texts * fontScale + 8 <= 336 - 18 - 6 - 6 - 10;
}

function Dot({ state }: { state: PreviewState }) {
  return <View style={[styles.dot, { backgroundColor: STATES[state].color }]} />;
}

export default function LiveActivityPreview({
  showSessionNames,
  hideProjectNames = false,
}: {
  showSessionNames: boolean;
  hideProjectNames?: boolean;
}) {
  const appearance = useAppearance();
  const { fontScale } = useWindowDimensions();
  const [frameWidth, setFrameWidth] = useState<number | null>(null);
  const rows = LiveActivityCopy.previewRows;
  const counts = STATE_ORDER.map((state) => ({
    state,
    count: rows.filter((row) => row.state === state).length,
  })).filter(({ count }) => count > 0);
  return (
    <View
      style={[styles.frame, { backgroundColor: appearance.background }]}
      onLayout={(event) => setFrameWidth(event.nativeEvent.layout.width)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={
        showSessionNames ? LiveActivityCopy.previewLabelWithSessionNames : LiveActivityCopy.previewLabel
      }
    >
      <View style={[styles.card, frameWidth !== null && { width: cardWidth(frameWidth - 2 * FRAME_PADDING) }]}>
        <View style={styles.head}>
          <Image
            source={require('../../../modules/ghostex-live-activity/ios/Extension/Assets.xcassets/GhostexMark.imageset/GhostexMark.png')}
            style={styles.logo}
          />
          <View style={styles.counts}>
            {counts.map(({ state, count }, index) => (
              <View key={state} style={styles.count}>
                <View style={styles.countDot}>
                  <Dot state={state} />
                </View>
                <Text style={[styles.countText, styles.number]}>{count}</Text>
                <Text style={styles.countText}>{LiveActivityCopy.previewWords[state]}</Text>
                {index < counts.length - 1 ? <Text style={styles.countText}>·</Text> : null}
              </View>
            ))}
          </View>
        </View>
        {rows.map((row) => {
          const name = showSessionNames ? row.session : row.agent;
          const Mark = AGENT_ICONS[row.icon];
          return (
            <View key={row.session} style={[styles.row, fontScale > 1 && styles.rowWraps]}>
              <View style={styles.lead}>
                <View style={styles.mark}>
                  {Mark === undefined ? null : <Mark size={MARK_SIZE} color={agentIconTint(row.icon)} />}
                </View>
                <View style={styles.identity}>
                  <Text style={styles.name} numberOfLines={1}>
                    {name}
                  </Text>
                  {!hideProjectNames && projectFits(name, row.project, row.state, fontScale) ? (
                    <Text style={styles.project} numberOfLines={1}>
                      {row.project}
                    </Text>
                  ) : null}
                </View>
              </View>
              <View style={styles.tail}>
                <View style={styles.state}>
                  <Dot state={row.state} />
                  <Text style={styles.stateText}>{LiveActivityCopy.previewWords[row.state]}</Text>
                </View>
                <Text style={[styles.time, { minWidth: TIME_WIDTH * fontScale }]}>{row.time}</Text>
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

/** The Lock Screen card's text colours (`BoardPalette.lockScreen`). */
const INK = '#FFFFFF';
const SECONDARY_INK = 'rgba(255,255,255,0.72)';

const styles = StyleSheet.create({
  frame: {
    borderRadius: 28,
    padding: FRAME_PADDING,
    alignItems: 'center',
  },
  card: {
    width: '100%',
    maxWidth: CARD_WIDTHS[0],
    borderRadius: 22,
    // The real card's translucent black lies on iOS's own material, which an app cannot draw: this is how both look.
    backgroundColor: '#121317',
    paddingTop: 6,
    paddingHorizontal: 14,
    paddingBottom: 4,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 22,
    paddingBottom: 2,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  logo: {
    width: 15,
    height: 15,
    borderRadius: 15 / 4,
  },
  counts: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 3,
  },
  count: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  countDot: {
    transform: [{ translateY: 0.75 }],
  },
  countText: {
    color: INK,
    fontSize: 11,
    fontWeight: '500',
  },
  number: {
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 6,
    minHeight: 28,
  },
  rowWraps: {
    flexWrap: 'wrap',
  },
  lead: {
    flexGrow: 1,
    flexShrink: 1,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  mark: {
    width: MARK_SIZE,
    alignItems: 'center',
  },
  identity: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  name: {
    color: INK,
    fontSize: 14,
    fontWeight: '600',
    flexShrink: 1,
  },
  /** The project gives way before the name does. */
  project: {
    color: SECONDARY_INK,
    fontSize: 12,
    flexShrink: 1000,
  },
  tail: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginLeft: 'auto',
  },
  state: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  stateText: {
    color: INK,
    fontSize: 12,
    fontWeight: '500',
  },
  time: {
    color: SECONDARY_INK,
    fontSize: 11,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
});
