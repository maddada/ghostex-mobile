/** What opens over the Control panel's four pages: the suggestion, one long text, and the playbook as it is read. */

import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { Masked } from '../../broadcast/Masked';
import MarkdownBox from '../../components/common/MarkdownBox';
import KeyboardAwareScrollView from '../../components/common/keyboard/KeyboardAwareScrollView';
import { t } from '../../i18n';
import { HereLine, TextAction } from '../../screens/settings/CoordinatorWorkKinds';
import { READABLE_COLUMN, SegmentedRow, SettingsGroup, useSettingsStyles } from '../../screens/settings/SettingsControls';
import { useAppearance } from '../../theme/useAppearance';
import { isOwnText, pageTitle, type TextPath } from '../controlPanel';
import { suggested } from '../suggestion';
import { Actions, PanelText, QuietAction, type PageProps } from './parts';

/** Longer words of a suggestion scroll in their own box. */
const WORDS_MAX_HEIGHT = 260;

export function SuggestionView({ store, panel, back }: PageProps & { back: () => void }) {
  const styles = useSettingsStyles();
  return (
    <KeyboardAwareScrollView style={READABLE_COLUMN} contentContainerStyle={[styles.list, local.top]}>
      <Text style={[styles.linkDescription, local.note]}>{t('Nothing has changed yet.')}</Text>
      <SettingsGroup>
        {suggested(panel).map(({ text, page, words }, at) => (
          <View key={at} style={[styles.groupedLine, local.change]}>
            <Text style={styles.linkDescription}>{pageTitle(page)}</Text>
            <Text style={styles.cardLabel}>
              <Masked text={text} />
            </Text>
            {words === '' ? null : <MarkdownBox text={words} breaks maxHeight={WORDS_MAX_HEIGHT} />}
          </View>
        ))}
      </SettingsGroup>
      <Actions>
        <QuietAction
          label="Dismiss"
          onPress={() =>
            void store.dismiss().then((worked) => {
              if (worked) back();
            })
          }
        />
        <TextAction
          label="Use it"
          onPress={() => {
            store.useSuggestion();
            back();
          }}
        />
      </Actions>
    </KeyboardAwareScrollView>
  );
}

/** What the box of each text says while it is empty, and what to know about it. */
const TEXT_WORDS: Partial<Record<TextPath, { placeholder: string; note?: string }>> = {
  extraRules: { placeholder: 'What should it do beyond the playbook?' },
  workerRules: {
    placeholder: 'What should every thread be told?',
    note: 'Counts for threads it starts from now on.',
  },
  customPrompt: { placeholder: 'Write the whole playbook yourself.' },
};

export function TextView({ store, panel, draft, path, label }: PageProps & { path: TextPath; label: string }) {
  const styles = useSettingsStyles();
  const words = TEXT_WORDS[path];
  return (
    <View style={[READABLE_COLUMN, local.fill, local.sides]}>
      {isOwnText(panel, draft, path) ? <HereLine onUseSettings={() => store.useBaseText(path)} /> : null}
      <PanelText
        store={store}
        panel={panel}
        draft={draft}
        path={path}
        label={label}
        placeholder={words?.placeholder ?? 'What should it do?'}
        style={[styles.input, local.box]}
      />
      {words?.note === undefined ? null : <Text style={styles.linkDescription}>{t(words.note)}</Text>}
    </View>
  );
}

const READERS = [
  { value: 'coordinator', label: 'Coordinator' },
  { value: 'threads', label: 'Threads' },
] as const;

export function ReadView({ store, state, draft, back }: PageProps & { back: () => void }) {
  const styles = useSettingsStyles();
  const { muted } = useAppearance();
  const [reader, setReader] = useState<(typeof READERS)[number]['value']>('coordinator');
  useEffect(() => {
    void store.readPlaybook().then((worked) => {
      if (!worked) back();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store]);
  const { preview } = state;
  const text = (reader === 'threads' ? [preview?.worker] : [draft.goal, draft.instructions, preview?.guide])
    .map((part) => part?.trim() ?? '')
    .filter((part) => part !== '')
    .join('\n\n');
  return (
    <KeyboardAwareScrollView style={READABLE_COLUMN} contentContainerStyle={[styles.list, local.top]}>
      <SegmentedRow label={t('Playbook')} options={READERS} value={reader} onChange={setReader} />
      <Text style={[styles.linkDescription, local.note]}>
        {t(reader === 'threads' ? 'What every thread it starts reads' : 'What the coordinator reads')}
      </Text>
      {preview === null ? (
        <ActivityIndicator size="small" color={muted} style={local.wait} />
      ) : (
        <View style={styles.card}>
          <MarkdownBox key={reader} text={text} breaks={reader === 'coordinator'} />
        </View>
      )}
    </KeyboardAwareScrollView>
  );
}

const local = StyleSheet.create({
  top: { paddingTop: 0 },
  note: { paddingHorizontal: 4 },
  change: { paddingHorizontal: 12, paddingVertical: 10, gap: 4 },
  fill: { flex: 1 },
  sides: { paddingHorizontal: 12, paddingBottom: 12, gap: 8 },
  box: { flex: 1, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, lineHeight: 20 },
  wait: { marginTop: 24 },
});
