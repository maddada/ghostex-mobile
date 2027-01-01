/**
 * The pill over the transcript's bottom edge while the chat shows its saved copy and Ghostex has not
 * answered yet (`saved_copy_line.rs` on desktop): "Loading" with a spinner, then "Ghostex is busy,
 * so this may be out of date." with Try now. gx-chat-core decides when it shows and what it says
 * (`savedCopy`, `extras/saved_copy.rs`, which holds the user's decision); this only lays it out.
 *
 * CDXC:SessionChat 2026-12-30 DECISION: the user (Q3699; their words are on the desktop file) wants it floating over
 * the end of the transcript without moving the messages or touching the chat box, looking like the scroll-to-bottom
 * button (`LoneScrollBottom` in ../cards/WorkingCard.tsx), at its height, in the middle. The interrupt toasts have the
 * same place and hide it while they show.
 */

import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import type { UserAction } from '../../rust/actions';
import type { SavedCopyNotice } from '../../rust/document';
import { useTranscriptBottomStore } from '../transcript/bottomStore';
import { columnPercentStyle, useTranscriptColumnPercent } from '../transcript/rowWidth';
import { themedStyles, useTranscriptTheme } from '../transcript/theme';

/** The transcript rows' column (`Transcript.tsx` `ROW_MAX_WIDTH`), widened like the rows by ../transcript/rowWidth.ts. */
const ROW_MAX_WIDTH = 768;
/** The ↓ button's height and its distance from the edge. */
const HEIGHT = 28;
const EDGE = 12;
/** While the ↓ shows: its room at the right end, and as much at the left to stay in the middle. */
const SIDES_BESIDE_BUTTON = EDGE + HEIGHT + 4;
const ACTION_HEIGHT = 20;
/** The words keep to the pill's height when the system's text size is large. */
const MAX_TEXT_GROWTH = 1.2;

export function SavedCopyLine({
  notice,
  dispatch,
}: {
  notice: SavedCopyNotice;
  dispatch: (action: UserAction) => void;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const columnWidth = columnPercentStyle(useTranscriptColumnPercent());
  const besideButton = useTranscriptBottomStore((store) => store.awayFromBottom && store.jumpToBottom !== null);
  return (
    <View pointerEvents="box-none" style={styles.edge}>
      <View style={[styles.column, besideButton && styles.columnBesideButton, columnWidth]} pointerEvents="box-none">
        {/* Only Try now takes touches: a finger that lands on the rest of the pill scrolls the messages under it. */}
        <View
          pointerEvents="box-none"
          style={[styles.pill, notice.action ? styles.pillWithAction : null]}
          accessibilityRole="text"
          accessibilityLiveRegion="polite"
        >
          <View pointerEvents="none" style={styles.tint} />
          <View pointerEvents="none" style={styles.words}>
            {notice.stage === 'updating' ? (
              <ActivityIndicator size="small" color={P.primary} style={styles.spinner} />
            ) : null}
            <Text style={styles.title} numberOfLines={1} maxFontSizeMultiplier={MAX_TEXT_GROWTH}>
              {notice.title}
            </Text>
          </View>
          {notice.action ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={notice.action}
              onPress={() => dispatch({ type: 'retry' })}
              hitSlop={{ top: 14, bottom: 8, left: 8, right: 12 }}
              style={({ pressed }) => [styles.button, pressed ? styles.pressed : null]}
            >
              <Text style={styles.buttonText} maxFontSizeMultiplier={MAX_TEXT_GROWTH}>
                {notice.action}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const useStyles = themedStyles((P) => ({
  // The ↓ button's place and face (`lone`, `jumpDown`, `jumpDownTint` in ../cards/WorkingCard.tsx).
  edge: { position: 'absolute', left: 0, right: 0, bottom: 4, alignItems: 'center' },
  column: { width: '100%', maxWidth: ROW_MAX_WIDTH, paddingHorizontal: EDGE, alignItems: 'center' },
  columnBesideButton: { paddingHorizontal: SIDES_BESIDE_BUTTON },
  pill: {
    maxWidth: '100%',
    height: HEIGHT,
    borderRadius: HEIGHT / 2,
    borderWidth: 1,
    borderColor: P.ink(0.1),
    backgroundColor: P.cardPanel,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  /** Try now sits as far from the pill's end as from its top and bottom. */
  pillWithAction: { paddingRight: (HEIGHT - ACTION_HEIGHT) / 2 - 1 },
  /** Rounded itself: with `overflow: 'hidden'` on the pill, Try now would take no touches outside it (`hitSlop`). */
  tint: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: HEIGHT / 2,
    backgroundColor: P.ink(0.035),
  },
  words: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  spinner: { transform: [{ scale: 0.7 }] },
  title: { color: P.primary, fontSize: 12, lineHeight: 16, flexShrink: 1 },
  button: {
    height: ACTION_HEIGHT,
    paddingHorizontal: 8,
    borderRadius: ACTION_HEIGHT / 2,
    backgroundColor: P.ink(0.09),
    justifyContent: 'center',
  },
  pressed: { backgroundColor: P.ink(0.17) },
  buttonText: { color: P.primary, fontSize: 12, lineHeight: 16 },
}));
