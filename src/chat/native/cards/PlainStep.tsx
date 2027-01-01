/**
 * A command that waits for the user, in plain words (gx-chat-core `questions/plain_step.rs`, with the user's decision):
 * what it touches in a box of its own, why it waits, the agent's note, and the command folded under them as code with
 * the lines that made it stop marked. Drawn by every card that quotes a command. Desktop: `native_chat/plain_step.rs`.
 */

import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { commandText } from '../../../broadcast/drawnRegistry';
import { animateNextFold } from '../transcript/foldMotion';
import { MONO_FONT, themedStyles, useTranscriptTheme, type TranscriptTheme } from '../transcript/theme';
import { arr, isTrue, obj, realStr, str, type JsonRecord } from './json';
import { toneLook } from './ToneCard';

/** An opened command scrolls inside its card past this, so the answers stay in view. */
const CODE_MAX = 260;

type Piece = { marker: boolean; text: string };
type Mask = (text: string) => string;

/** The card's plain words, or null for a card without them. */
export function stepOf(value: unknown): JsonRecord | null {
  return obj(obj(value)?.step);
}

/** Whether the command is folded in them, so the card draws it nowhere else. */
export function stepFolds(step: JsonRecord | null): boolean {
  return step !== null && isTrue(step, 'folds');
}

/** What it touches, as the box shows it. */
export function stepTargets(step: JsonRecord | null): string[] {
  return step === null ? [] : arr(step.targets).map((target) => str(target, 'fullText'));
}

/** Every text it draws, for a screen that masks them itself in Broadcast mode. */
export function stepTexts(step: JsonRecord | null): string[] {
  if (step === null) return [];
  return [
    str(step, 'why'),
    str(step.note, 'fullText'),
    ...stepTargets(step),
    str(step.commandDisplay, 'fullText'),
  ].filter((text) => text.length > 0);
}

/** A display's lines in their pieces; masked ones are plain text. */
function linesOf(display: unknown, masked: Mask | undefined): Piece[][] {
  const whole = str(display, 'fullText');
  const shown = masked === undefined ? whole : masked(whole);
  if (shown !== whole) return shown.split('\n').map((text) => [{ marker: false, text }]);
  const lines: Piece[][] = [[]];
  for (const span of arr(obj(display)?.full)) {
    const marker = str(span, 'kind') !== 'text';
    str(span, 'text')
      .split('\n')
      .forEach((text, index) => {
        if (index > 0) lines.push([]);
        if (text.length > 0) lines[lines.length - 1]?.push({ marker, text });
      });
  }
  return lines;
}

export function PlainStep({
  step,
  masked,
  theme,
}: {
  step: JsonRecord | null;
  /** For a screen whose words the chat core has not masked. */
  masked?: Mask;
  /** For a surface with a fixed appearance. */
  theme?: TranscriptTheme;
}) {
  const current = useTranscriptTheme();
  const P = theme ?? current;
  const styles = useStyles(theme);
  const [pressed, setPressed] = useState(false);
  if (step === null) return null;
  const open = isTrue(step, 'open') !== pressed;
  const warning = toneLook('warning', P.light).hue ?? P.foreground;
  const draw = (line: Piece[]) =>
    line.length === 0
      ? ' '
      : line.map((piece, index) =>
          piece.marker ? (
            <Text key={index} style={{ color: warning, fontWeight: '600' }}>
              {piece.text}
            </Text>
          ) : (
            piece.text
          ),
        );
  const why = str(step, 'why');
  const targets = arr(step.targets);
  const marked = new Set(arr(step.marked));
  const cut = str(step, 'commandCut');
  const label = str(step, open ? 'hideLabel' : 'showLabel');
  return (
    <View style={styles.column}>
      {targets.length > 0 ? (
        <View style={styles.box}>
          {targets.map((target, index) => (
            <Text key={index} selectable style={styles.target}>
              {linesOf(target, masked).map(draw)}
            </Text>
          ))}
        </View>
      ) : null}
      {why.length > 0 ? <Text style={styles.words}>{masked === undefined ? why : masked(why)}</Text> : null}
      {obj(step.note) !== null ? (
        <Text style={[styles.words, styles.note]}>{linesOf(step.note, masked).map(draw)}</Text>
      ) : null}
      {stepFolds(step) ? (
        <View style={styles.head}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            hitSlop={10}
            onPress={() => {
              animateNextFold();
              setPressed((was) => !was);
            }}
          >
            <Text style={styles.link}>{label}</Text>
          </Pressable>
          {open ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Copy the command"
              hitSlop={10}
              onPress={() => void Clipboard.setStringAsync(realStr(step, 'command'))}
            >
              <Text style={styles.link}>Copy</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {stepFolds(step) && open ? (
        <ScrollView style={[styles.box, styles.codeBox]} nestedScrollEnabled>
          {linesOf(step.commandDisplay, masked).map((line, index) => (
            <Text
              key={index}
              {...commandText()}
              selectable
              style={[styles.code, marked.has(index) && styles.marked]}
            >
              {draw(line)}
            </Text>
          ))}
        </ScrollView>
      ) : null}
      {open && cut.length > 0 ? <Text style={[styles.words, styles.note]}>{cut}</Text> : null}
    </View>
  );
}

const useStyles = themedStyles((P) => ({
  column: { gap: 9 },
  box: { borderRadius: 7, paddingVertical: 7, backgroundColor: P.ink(0.05) },
  target: { paddingHorizontal: 10, color: P.foreground, fontFamily: MONO_FONT, fontSize: 13, lineHeight: 20 },
  words: { color: P.foreground, fontSize: 14, lineHeight: 21 },
  note: { color: P.cardMuted },
  head: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  link: { color: P.cardMuted, fontSize: 13, lineHeight: 18 },
  codeBox: { maxHeight: CODE_MAX, flexGrow: 0 },
  code: {
    paddingLeft: 8,
    paddingRight: 10,
    borderLeftWidth: 2,
    borderLeftColor: 'transparent',
    color: P.foreground,
    fontFamily: MONO_FONT,
    fontSize: 12,
    lineHeight: 18,
  },
  marked: { borderLeftColor: P.error, backgroundColor: P.destructiveFill },
}));
