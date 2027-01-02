/**
 * The muted line under a sheet's title. Where it is cut off it has an arrow at its right end, and a tap anywhere on it
 * unfolds the whole text; another tap folds it. A line that fits is plain text.
 *
 * CDXC:SessionChat 2027-01-02 DECISION: User, of Autopilot's sheet: "I cant read what autopilot does ... Make this expand
 * when i click on it and put arrow on the right side of it pls". Every sheet with such a line (`Sheet.tsx`) has it.
 */

import { useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { FoldBox } from '../../../components/common/fold/FoldBox';
import { FoldChevron } from '../transcript/foldChevron';
import { animateNextFold } from '../transcript/foldMotion';
import { PROSE_SIZE, themedStyles, useTranscriptTheme } from '../transcript/theme';

const LINE = 20;

export function SheetSubtitle({ text }: { text: string }) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const { fontScale } = useWindowDimensions();
  const [cut, setCut] = useState(false);
  const [wanted, setWanted] = useState(false);
  const open = cut && wanted;
  const toggle = () => {
    animateNextFold();
    setWanted(!open);
  };
  return (
    <View style={styles.place}>
      {/* Laid out in the whole width, arrow or not, so the arrow's own room never decides whether it is needed. */}
      <View
        pointerEvents="none"
        style={styles.measure}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Text style={styles.text} onTextLayout={(event) => setCut(event.nativeEvent.lines.length > 1)}>
          {text}
        </Text>
      </View>
      <Pressable
        testID="sheet-subtitle"
        disabled={!cut}
        onPress={toggle}
        hitSlop={8}
        style={styles.row}
        accessibilityRole={cut ? 'button' : 'text'}
        accessibilityLabel={text}
        {...(cut ? { accessibilityState: { expanded: open } } : {})}
      >
        <View style={styles.words}>
          <FoldBox open={open} moves least={LINE * fontScale}>
            {(drawn) => (
              <Text style={styles.text} {...(drawn.open ? {} : { numberOfLines: 1 })}>
                {text}
              </Text>
            )}
          </FoldBox>
        </View>
        {cut ? (
          <View style={[styles.arrow, { height: LINE * fontScale }]}>
            <FoldChevron open={open} half size={16} color={P.cardMuted} />
          </View>
        ) : null}
      </Pressable>
    </View>
  );
}

const useStyles = themedStyles((P) => ({
  /** Tucked under the title. */
  place: { paddingHorizontal: 16, marginTop: -4, paddingBottom: 8, flexShrink: 1 },
  measure: { ...StyleSheet.absoluteFill, left: 16, right: 16, bottom: undefined, opacity: 0 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, flexShrink: 1 },
  words: { flex: 1 },
  /** The pill sheets' muted detail line (`AgentPanels.tsx` `MenuMeta`'s look). */
  text: { color: P.cardMuted, fontSize: PROSE_SIZE, lineHeight: LINE },
  arrow: { justifyContent: 'center' },
}));
