/**
 * "Make Atlas your main computer?": what the pick would change on the other computers, before it happens
 * (settingsSync/askMainComputer.ts). Mounted once in App.tsx, over whichever page asked.
 */

import { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Masked } from '../../broadcast/Masked';
import { MainComputerCopy as copy } from '../../copy/mainComputer';
import { answerMainComputer, useMainComputerAsk } from '../../settingsSync/askMainComputer';
import type { MainComputerQuestion } from '../../settingsSync/mainComputerQuestion';
import { useAppearance, type Appearance } from '../../theme/useAppearance';
import ConfirmDialog from '../common/ConfirmDialog';
import { useSheetMount } from '../common/useSheetMount';
import { ChevronRightGlyph } from '../sessions/icons';

export default function MainComputerAsk() {
  const question = useMainComputerAsk((state) => state.question);
  const { mounted, done } = useSheetMount(question !== null);
  return mounted ? <MainComputerAskBody question={question} onClosed={done} /> : null;
}

function MainComputerAskBody({
  question,
  onClosed,
}: {
  question: MainComputerQuestion | null;
  onClosed: () => void;
}) {
  /** What the sheet shows while it slides away. */
  const last = useRef<MainComputerQuestion | null>(question);
  if (question !== null) last.current = question;
  const shown = question ?? last.current;
  if (shown === null) return null;
  return (
    <ConfirmDialog
      visible={question !== null}
      title={copy.title(shown.name)}
      body={[shown.body, shown.note].filter((part) => part.length > 0).join('\n\n')}
      confirmLabel={copy.yes(shown.name)}
      cancelLabel={copy.cancel}
      asksAbout={`main-computer-${shown.serverId}`}
      onConfirm={() => answerMainComputer(true)}
      onCancel={() => answerMainComputer(false)}
      onClosed={onClosed}
    >
      {shown.count > 0 ? <Changes key={shown.serverId} question={shown} /> : null}
    </ConfirmDialog>
  );
}

function Changes({ question }: { question: MainComputerQuestion }) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.toggle, pressed && styles.pressed]}
      >
        <Text style={styles.toggleText}>{open ? copy.hide : copy.show(question.count)}</Text>
        <ChevronRightGlyph size={12} color={appearance.muted} rotated={open} />
      </Pressable>
      {open ? (
        <ScrollView style={styles.list} contentContainerStyle={styles.computers} bounces={false}>
          {question.computers.map((computer) => (
            <View key={computer.serverId} style={styles.computer}>
              <Text style={styles.name}>
                <Masked text={computer.name} />
              </Text>
              {computer.changes.map((change, index) => (
                <View key={`${index}-${change.title}`} style={styles.change}>
                  <Text style={styles.setting}>
                    <Masked text={change.title} />
                  </Text>
                  <Text style={styles.values}>
                    <Masked text={`${change.from} → ${change.to}`} />
                  </Text>
                </View>
              ))}
            </View>
          ))}
        </ScrollView>
      ) : null}
    </>
  );
}

const createStyles = (appearance: Appearance) =>
  StyleSheet.create({
    toggle: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, marginTop: 6, alignSelf: 'flex-start' },
    toggleText: { color: appearance.foreground, fontSize: 14, fontWeight: '600' },
    pressed: { opacity: 0.6 },
    // Two computers' worth at once; the text above and the buttons below stay in view.
    list: { flexGrow: 0, flexShrink: 1, maxHeight: 280 },
    computers: { gap: 14, paddingBottom: 2 },
    computer: { gap: 6 },
    name: { color: appearance.foreground, fontSize: 14, fontWeight: '600' },
    change: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
    setting: { flex: 1, minWidth: 0, color: appearance.foreground, fontSize: 13, lineHeight: 18 },
    values: { maxWidth: '55%', color: appearance.muted, fontSize: 13, lineHeight: 18, textAlign: 'right' },
  });
