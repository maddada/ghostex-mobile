/**
 * The bar under every card of Catch up, a chat's and the full Inbox's: four seats of the same width on all of them, so
 * the button that goes on stays under the thumb.
 *
 * CDXC:Coordinators 2026-12-26 DECISION:
 * User: "seen button here moves around so i can't just tap in the same spot always", and of six ways picked "Five fixed seats": Later, Snooze, Reply, Open or Dismiss, and last Seen or Next. What a card doesn't have is dimmed, not gone. The last seat never approves or answers.
 *
 * CDXC:Coordinators 2026-12-27 DECISION:
 * User, of the drawing "One bar gives them room, and every button keeps its place" (their words touched the edges of five boxes): "Do all of these". On the phone the seats share one bar and only the last one, and what a card is mostly for, has a fill of its own.
 *
 * CDXC:Inbox 2026-12-31 DECISION:
 * User, of a question's bar with Later in grey: "I don't understand why we have "Next," "Later," and "Dismiss." They are all similar ... it's like not allowing me to click it", then picked "Fewer buttons": "I like the one with the four buttons: seen, open, replies, snooze", and "call "discard" instead of "dismiss" ... That's the name everywhere". So: Snooze, Reply, Open or Discard, and last Seen or an arrow that leaves the item in the Inbox. What a card doesn't have is an empty place, never a grey button. Finished work is left there with Skip for now in Snooze's list.
 * SEE-ALSO: the main repo's packages/gx-chat-core/src/extras/inbox_catch_up/seats.rs (which seat says what) and apps/desktop native_chat/inbox_catch_up/seats.rs.
 */

import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';

import { ANSWER_TOUCH } from './AnswerGuard';
import { Glyph } from './icons';
import { widestWord } from '../../../components/common/wordRoom';
import { GhostexRadii } from '../../../theme/palette';

export type CatchUpSeat = {
  label: string;
  /** What a screen reader says, where the word on the seat is a short one. */
  says?: string;
  /** The arrow that goes on stands in the word's place. */
  arrow?: boolean;
  /** None: the card has nothing for this seat, which stays in its place, dimmed. */
  onPress?: () => void;
  onLongPress?: () => void;
  /** What the card is mostly for. */
  main?: boolean;
  testID?: string;
};

export type SeatColors = {
  foreground: string;
  /** The bar the seats stand in. */
  bar: string;
  fill: string;
  fillPressed: string;
  mainFill: string;
  mainFillPressed: string;
};

const LABEL_SIZE = 14;
/** The bar's own edge around its seats. */
const BAR = 3;
const SIDE = 12;
const SEAT_SIDE = 3;
/** No seat is narrower than a thumb needs, the arrow's too. */
const SEAT_LEAST = 44;
/** Between the third seat's words and the last seat's fill. */
const LAST_GAP = 5;

/** The widest word each seat has had: cards have other words, and the seats must not move between them. */
const widestAt = ['', '', 'Discard', ''];

/** `null` keeps a seat's place with nothing in it. */
export function CatchUpSeats({
  seats,
  colors,
  maxWidth,
}: {
  seats: readonly (CatchUpSeat | null)[];
  colors: SeatColors;
  maxWidth?: number;
}): ReactNode {
  const { width: windowWidth, fontScale } = useWindowDimensions();
  seats.forEach((seat, place) => {
    if (seat !== null && seat.arrow !== true && widestWord([seat.label], 1, 1) > widestWord([widestAt[place] ?? ''], 1, 1))
      widestAt[place] = seat.label;
  });
  const needs = seats.map((_, place) =>
    Math.max(SEAT_LEAST, widestWord([widestAt[place] ?? ''], LABEL_SIZE, fontScale) + 2 * SEAT_SIDE),
  );
  const room = Math.min(windowWidth, maxWidth ?? windowWidth) - 2 * (SIDE + BAR) - LAST_GAP;
  // Words are never cut or shrunk: with words too wide for four equal seats, each seat is as wide as its widest word and
  // an equal part of what is left, and with words too wide for one row the bar has more rows.
  const equal = room / seats.length >= Math.max(...needs);
  const fits = (each: number) =>
    needs.every(
      (_, from) => from % each > 0 || needs.slice(from, from + each).reduce((sum, need) => sum + need, 0) <= room,
    );
  const each = equal ? seats.length : ([seats.length, 3, 2].find(fits) ?? 1);
  return (
    <View style={[styles.place, maxWidth !== undefined && { maxWidth }]}>
      <View style={[styles.bar, { backgroundColor: colors.bar }]}>
        {seats.map((_, from) =>
          from % each > 0 ? null : (
            <View key={from} style={styles.row}>
              {seats
                .slice(from, from + each)
                .map((seat, place) =>
                  drawSeat(seat, from + place, [
                    styles.seat,
                    !equal && { flexBasis: needs[from + place] },
                    each === seats.length && place === seats.length - 1 && styles.last,
                  ]),
                )}
            </View>
          ),
        )}
      </View>
    </View>
  );

  function drawSeat(seat: CatchUpSeat | null, place: number, width: StyleProp<ViewStyle>): ReactNode {
    if (seat === null) return <View key={place} style={width} />;
    const off = seat.onPress === undefined;
    return (
      <Pressable
        {...ANSWER_TOUCH}
        key={place}
        accessibilityRole="button"
        accessibilityLabel={seat.says ?? seat.label}
        accessibilityState={{ disabled: off }}
        disabled={off}
        testID={seat.testID}
        onPress={seat.onPress}
        onLongPress={seat.onLongPress}
        style={({ pressed }) => [
          width,
          styles.button,
          {
            backgroundColor:
              seat.main === true
                ? pressed
                  ? colors.mainFillPressed
                  : colors.mainFill
                : pressed
                  ? colors.fillPressed
                  : place === seats.length - 1
                    ? colors.fill
                    : 'transparent',
          },
          off && styles.off,
        ]}
      >
        {seat.arrow === true ? (
          <Glyph name="arrow-right" size={19} color={colors.foreground} />
        ) : (
          <Text style={[styles.label, { color: colors.foreground, fontWeight: seat.main === true ? '600' : '500' }]}>
            {seat.label}
          </Text>
        )}
      </Pressable>
    );
  }
}

const styles = StyleSheet.create({
  place: { width: '100%', alignSelf: 'center', paddingHorizontal: SIDE, paddingVertical: 8 },
  bar: { padding: BAR, borderRadius: BAR + GhostexRadii.card },
  row: { flexDirection: 'row' },
  // Equal shares of the row, whatever the words: none of them moves another.
  seat: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, paddingHorizontal: SEAT_SIDE },
  last: { marginLeft: LAST_GAP },
  button: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: GhostexRadii.card,
  },
  off: { opacity: 0.4 },
  label: { fontSize: LABEL_SIZE, textAlign: 'center' },
});
