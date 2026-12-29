/**
 * The flat piece under the answer the reader picked (`askCard.tsx` `AskOption`), and its slide to the next one: the
 * desktop's ask_piece.rs. The list keeps where its answers are laid out; the piece is drawn by the picked answer and
 * starts from where the last one stood, so a pick made on the computer slides too.
 */

import { useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, type LayoutChangeEvent } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

import { useTranscriptTheme } from '../transcript/theme';

const SLIDE_MS = 300;

/** How far below its answer's own edges the piece starts. */
type Start = { top: number; bottom: number };

/** The slide to one answer, and when it began. */
type Slide = { question: string; picked: number | null; from: Start | null; since: number };

export type AnswerSlide = {
  from: Start | null;
  /** `onLayout` of an answer whose parent is the list. */
  onRow: (answer: number) => (event: LayoutChangeEvent) => void;
  /** For an answer that shares a box with something under it: `onLayout` of the box, and of the answer in it. */
  onBox: (answer: number) => (event: LayoutChangeEvent) => void;
  onAnswer: (answer: number) => (event: LayoutChangeEvent) => void;
};

/** What is left of a slide's way: 1 at its start, 0 once it is over. */
function wayLeft(since: number): number {
  return Math.pow(1 - Math.min((Date.now() - since) / SLIDE_MS, 1), 4);
}

/** `picked` is the answer picked in `question`, where one pick replaces the last. */
export function useAnswerSlide(question: string, picked: number | null): AnswerSlide {
  const rows = useRef(new Map<number, { y?: number; height?: number }>());
  const still = useReducedMotion();
  const [slide, setSlide] = useState<Slide>({ question, picked, from: null, since: 0 });
  let shown = slide;
  if (slide.question !== question || slide.picked !== picked) {
    const last = slide.picked === null ? undefined : rows.current.get(slide.picked);
    const next = picked === null ? undefined : rows.current.get(picked);
    const known =
      last?.y !== undefined && last.height !== undefined && next?.y !== undefined && next.height !== undefined;
    const left = slide.from === null ? 0 : wayLeft(slide.since);
    shown = {
      question,
      picked,
      since: Date.now(),
      from:
        known && !still && slide.question === question
          ? {
              top: last.y! + (slide.from?.top ?? 0) * left - next.y!,
              bottom: last.y! + last.height! + (slide.from?.bottom ?? 0) * left - next.y! - next.height!,
            }
          : null,
    };
    setSlide(shown);
  }
  const keep = (answer: number, part: { y?: number; height?: number }): void => {
    rows.current.set(answer, { ...rows.current.get(answer), ...part });
  };
  return {
    from: shown.from,
    onRow: (answer) => (event) => {
      const { y, height } = event.nativeEvent.layout;
      keep(answer, { y, height });
    },
    onBox: (answer) => (event) => keep(answer, { y: event.nativeEvent.layout.y }),
    onAnswer: (answer) => (event) => keep(answer, { height: event.nativeEvent.layout.height }),
  };
}

/**
 * The piece itself, the first child of the picked answer. `from`: where a slide starts; null stands still. `hue`: the
 * approvals' red on a card that asks for permission.
 */
export function AnswerPiece({ from, hue }: { from: Start | null; hue?: { fill: string; line: string } }) {
  const P = useTranscriptTheme();
  const start = useRef(from ?? { top: 0, bottom: 0 }).current;
  const left = useSharedValue(from === null ? 0 : 1);
  useLayoutEffect(() => {
    left.value = withTiming(0, { duration: SLIDE_MS, easing: Easing.out(Easing.poly(4)) });
  }, [left]);
  // Over the answer's own 1px line too.
  const place = useAnimatedStyle(() => ({
    top: start.top * left.value - 1,
    bottom: -start.bottom * left.value - 1,
  }));
  const ink = P.light ? '24,24,24' : '255,255,255';
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.piece,
        {
          backgroundColor: hue?.fill ?? `rgba(${ink},${P.light ? 0.075 : 0.09})`,
          borderColor: hue?.line ?? `rgba(${ink},0.5)`,
        },
        place,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  piece: {
    position: 'absolute',
    left: -1,
    right: -1,
    borderWidth: 1,
    borderRadius: 10,
  },
});
