/**
 * The card that asks the user to connect something, in the command strip's place on a dock row and in its sheet. Its
 * words, steps and buttons are the chat core's (gx-chat-core `extras/connect_card.rs`, which holds the user's decision);
 * the desktop draws the same in `native_chat/work_cards/connect_card.rs`.
 *
 * A step's page opens in this phone's browser. One that only answers to the chat's computer runs there instead and its
 * button names that computer.
 */

import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import type { RustChat } from '../../rust/useRustChat';
import { AgentMark } from './agentMark';
import { Glyph } from './icons';
import { arr, isTrue, obj, realStr, str, type JsonRecord } from './json';
import { PROSE_LINE, PROSE_SIZE, useTranscriptTheme } from '../transcript/theme';

const TEXT_SIZE = PROSE_SIZE * 0.93;
const LINE = PROSE_LINE * 0.93;
const GOOD = '#30a46c';
const WAITING = '#e5a00d';
const FAILED = '#e5484d';

export function ConnectCard({
  card,
  body,
  dispatch,
  computerName,
}: {
  card: JsonRecord;
  /** The colour of the chat's own words. */
  body: string;
  dispatch: RustChat['dispatch'];
  computerName: string;
}) {
  const P = useTranscriptTheme();
  const computer = computerName.trim().length > 0 ? computerName.trim() : 'your computer';
  const frame = [styles.frame, { backgroundColor: P.ink(0.05), borderColor: P.ink(0.09) }];
  const quiet = [styles.text, { color: P.cardMuted }];
  const strong = [styles.text, styles.strong, { color: body }];

  const done = obj(card.done);
  if (done !== null) {
    return (
      <View style={[frame, styles.line]}>
        <View style={styles.mark}>
          <Glyph name="circle-check-filled" size={16} color={GOOD} />
        </View>
        <View style={styles.grow}>
          <Text style={strong}>{str(done, 'title')}</Text>
          <Text style={quiet}>{str(done, 'text')}</Text>
        </View>
      </View>
    );
  }

  const press = (button: JsonRecord) => () => {
    const url = realStr(button, 'url');
    if (url.length > 0) void Linking.openURL(url).catch(() => undefined);
    dispatch(obj(button.action) as never);
  };
  const account = str(card, 'account').trim();
  const answers = [
    { label: 'Done', action: obj(card.answer) },
    { label: 'Not now', action: obj(card.notNow) },
  ].filter((answer) => answer.action !== null);

  return (
    <View style={frame}>
      <View style={styles.line}>
        <Text style={[quiet, styles.grow]}>{str(card, 'why')}</Text>
        {answers.map(({ label, action }) => (
          <Pressable
            key={label}
            accessibilityRole="button"
            accessibilityLabel={label}
            hitSlop={10}
            onPress={() => dispatch(action as never)}
            style={({ pressed }) => [styles.answer, pressed && { backgroundColor: P.ink(0.08) }]}
          >
            <Text style={[styles.text, { color: label === 'Done' ? body : P.cardMuted }]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {account.length > 0 ? (
        <View style={[styles.account, { backgroundColor: P.ink(0.04), borderColor: P.ink(0.08) }]}>
          <AgentMark icon="claude" size={15} />
          <Text style={[quiet, styles.grow]}>
            Use this account: <Text style={strong}>{account}</Text>
          </Text>
        </View>
      ) : null}
      {arr(card.steps)
        .map(obj)
        .filter((step): step is JsonRecord => step !== null)
        .map((step, index) => {
          const state = str(step, 'state');
          const button = obj(step.button);
          const words = str(step, 'text').replace(/on this computer/gi, `on ${computer}`);
          const there = button !== null && isTrue(button, 'onComputer');
          const label = button === null ? '' : `${str(button, 'label')}${there ? ` on ${computer}` : ''}`;
          const opens = button !== null && (there || realStr(button, 'url').length > 0);
          return (
            <View key={`step:${index}`} style={[styles.line, state === 'later' && styles.later]}>
              <View style={styles.mark}>
                {state === 'done' ? (
                  <Glyph name="circle-check-filled" size={16} color={GOOD} />
                ) : (
                  <Glyph name="circle" size={16} color={P.cardMuted} />
                )}
              </View>
              <View style={styles.grow}>
                <Text style={strong}>{str(step, 'title')}</Text>
                {words.length > 0 ? (
                  <View style={styles.words}>
                    {isTrue(step, 'waiting') ? <View style={styles.dot} /> : null}
                    <Text style={[quiet, styles.grow, isTrue(step, 'failed') && styles.failed]}>{words}</Text>
                  </View>
                ) : null}
                {button !== null ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    onPress={press(button)}
                    style={({ pressed }) => [
                      styles.button,
                      { backgroundColor: P.ink(pressed ? 0.14 : 0.08), borderColor: P.ink(0.14) },
                    ]}
                  >
                    <Text style={[styles.text, styles.strong, styles.label, { color: body }]}>
                      {label}
                    </Text>
                    {opens ? <Glyph name="external-link" size={13} color={body} /> : null}
                  </Pressable>
                ) : null}
              </View>
            </View>
          );
        })}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { gap: 12, paddingHorizontal: 12, paddingVertical: 11, borderRadius: 12, borderWidth: 1 },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  grow: { flex: 1, minWidth: 0 },
  text: { fontSize: TEXT_SIZE, lineHeight: LINE },
  strong: { fontWeight: '500' },
  mark: { height: LINE, justifyContent: 'center' },
  later: { opacity: 0.5 },
  words: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: (LINE - 8) / 2, backgroundColor: WAITING },
  failed: { color: FAILED },
  label: { flexShrink: 1 },
  answer: { paddingHorizontal: 6, borderRadius: 6 },
  account: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: 1,
  },
  button: {
    marginTop: 8,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
});
