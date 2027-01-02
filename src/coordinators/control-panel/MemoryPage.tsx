/**
 * The coordinator's rules and notes, its own and those of all the project's coordinators in one list each. A tap on one
 * opens it to be changed, moved or removed.
 */

import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Masked } from '../../broadcast/Masked';
import { Glyph } from '../../chat/native/composer/icons';
import ActionSheet from '../../components/common/ActionSheet';
import Chevron from '../../components/common/Chevron';
import { t } from '../../i18n';
import { fill } from '../../i18n/fill';
import { TextAction } from '../../screens/settings/CoordinatorWorkKinds';
import { SettingsGroup, useSettingsStyles } from '../../screens/settings/SettingsControls';
import { useAppearance } from '../../theme/useAppearance';
import {
  givenRows,
  isHeard,
  memoryRows,
  otherList,
  placeOf,
  STANDING_TRIGGERS,
  timeLabel,
  wordsOf,
  type MemoryList,
  type MemoryRow,
  type StandingRuleTrigger,
} from '../controlPanel';
import { Actions, Heading, QuietAction, type PageProps } from './parts';

/** The longest rule or note the computer takes. */
const MAX_LENGTH = 600;

type Half = {
  own: 'standingRules' | 'memory';
  title: string;
  note: string;
  add: string;
  placeholder: string;
};
const RULES: Half = {
  own: 'standingRules',
  title: 'Rules',
  note: 'What it must do, and when.',
  add: 'Add a rule',
  placeholder: 'What must it do?',
};
const NOTES: Half = {
  own: 'memory',
  title: 'Notes',
  note: 'What it should know.',
  add: 'Add a note',
  placeholder: 'What should it know?',
};

/** The rule whose time is being picked; null for the one that is being added. */
type Timed = { list: MemoryList; row: MemoryRow | null; when: StandingRuleTrigger };

export function MemoryPage(props: PageProps) {
  const { store, draft } = props;
  const [timed, setTimed] = useState<Timed | null>(null);
  const [isPicking, setPicking] = useState(false);
  const pick = (next: Timed): void => {
    setTimed(next);
    setPicking(true);
  };
  return (
    <>
      {Array.isArray(draft.standingRules) ? <MemoryHalf {...props} half={RULES} pick={pick} /> : null}
      <MemoryHalf {...props} half={NOTES} pick={pick} />
      <ActionSheet
        visible={isPicking}
        title={t('When it counts')}
        items={STANDING_TRIGGERS.map(({ value, label }) => ({
          key: value,
          label: t(label),
          selected: value === timed?.when,
          onPress: () => {
            setPicking(false);
            if (timed === null || value === timed.when) return;
            if (timed.row === null) store.setNewWhen(value);
            else store.setWhen(timed.list, timed.row, value);
          },
        }))}
        onClose={() => setPicking(false)}
      />
    </>
  );
}

function MemoryHalf({ half, pick, ...props }: PageProps & { half: Half; pick: (timed: Timed) => void }) {
  const { store, state, panel, draft, project, fresh } = props;
  const styles = useSettingsStyles();
  const { muted } = useAppearance();
  const { own, title, note, add, placeholder } = half;
  const { edit } = state;
  const rows = memoryRows(draft, own);
  return (
    <>
      <Heading title={title} note={note} />
      <SettingsGroup>
        {givenRows(panel, own).map((row, at) => (
          <View key={`given:${at}`} style={[styles.groupedLine, local.row]}>
            {typeof row === 'string' ? null : <Text style={styles.linkDescription}>{timeLabel(row.when)}</Text>}
            <Text style={[styles.cardLabel, local.text]}>
              <Masked text={wordsOf(row)} />
            </Text>
            <Everyone project={project} />
          </View>
        ))}
        {rows.map(({ list, row }, at) => (
          <Row
            key={`${list}:${typeof row === 'string' || row.id === '' ? `${at}:${wordsOf(row)}` : row.id}`}
            {...props}
            list={list}
            row={row}
            placeholder={placeholder}
            pick={pick}
          />
        ))}
        {edit !== null && edit.was === null && (edit.list === own || edit.list === otherList(own)) ? (
          <View style={[styles.groupedLine, local.row]}>
            {own === 'standingRules' ? (
              <When when={state.newWhen} onPress={() => pick({ list: own, row: null, when: state.newWhen })} />
            ) : null}
            <Box store={store} text={edit.text} placeholder={placeholder} />
            {edit.list === own ? null : <Everyone project={project} />}
            {edit.isChanged === true ? (
              <ChangedMeanwhile store={store} />
            ) : (
              <Actions>
                <TextAction label="Done" onPress={() => store.finishRow(true)} />
              </Actions>
            )}
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() => store.writeRow(own, null)}
            style={({ pressed }) => [styles.groupedLine, local.add, pressed ? styles.rowPressed : null]}
          >
            <Glyph name="plus" size={16} color={muted} />
            <Text style={styles.value}>
              {t(fresh && own === 'memory' ? 'Add a note, or just tell it in the chat' : add)}
            </Text>
          </Pressable>
        )}
      </SettingsGroup>
    </>
  );
}

function Row({
  store,
  state,
  draft,
  project,
  list,
  row,
  placeholder,
  pick,
}: PageProps & { list: MemoryList; row: MemoryRow; placeholder: string; pick: (timed: Timed) => void }) {
  const styles = useSettingsStyles();
  const { foreground, muted } = useAppearance();
  const { edit } = state;
  const isEdited = edit !== null && edit.was !== null && edit.list === list && placeOf([row], edit.was) === 0;
  const isShared = list === 'sharedStandingRules' || list === 'sharedMemory';
  return (
    <View style={[styles.groupedLine, local.row]}>
      {typeof row === 'string' ? null : (
        <When when={row.when} onPress={() => pick({ list, row, when: row.when })} />
      )}
      {isEdited ? (
        <>
          {edit.isChanged === true ? (
            <Text style={[styles.cardLabel, local.text]}>
              <Masked text={wordsOf(row)} />
            </Text>
          ) : null}
          <Box store={store} text={edit.text} placeholder={placeholder} />
        </>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityHint={t('Opens it to change')}
          onPress={() => store.writeRow(list, row)}
          style={({ pressed }) => (pressed ? local.dim : null)}
        >
          <Text style={[styles.cardLabel, local.text]}>
            <Masked text={wordsOf(row)} />
          </Text>
        </Pressable>
      )}
      {isShared && !isEdited ? <Everyone project={project} /> : null}
      {isEdited && edit.isChanged === true ? (
        <ChangedMeanwhile store={store} />
      ) : isEdited ? (
        <Actions>
          {Array.isArray(draft[otherList(list)]) ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={6}
              onPress={() => {
                store.finishRow(true);
                // What was just typed moves with it.
                const now = moved(store.getState().draft?.[list], row, edit.text);
                if (now !== undefined) store.moveRow(list, now);
              }}
              style={({ pressed }) => [local.move, pressed ? local.dim : null]}
            >
              <Glyph name={isShared ? 'user' : 'users'} size={14} color={muted} />
              <Text style={[local.action, { color: muted }]}>
                {isShared ? t('Only in this coordinator') : <Masked text={everyone(project)} />}
              </Text>
            </Pressable>
          ) : null}
          <QuietAction
            label="Remove"
            onPress={() => {
              store.typeRow('');
              store.finishRow(true);
            }}
          />
          <TextAction label="Done" onPress={() => store.finishRow(true)} />
        </Actions>
      ) : isHeard(row) ? (
        <>
          <Text style={[styles.linkDescription, { color: foreground }]}>{t('It heard this in the chat. Keep it?')}</Text>
          <Actions>
            <QuietAction label="Remove" onPress={() => store.removeRow(list, row)} />
            <TextAction label="Keep" onPress={() => store.keepRow(list, row)} />
          </Actions>
        </>
      ) : null}
    </View>
  );
}

/** Under what was typed in a rule or note that the coordinator or another device changed or removed. */
function ChangedMeanwhile({ store }: Pick<PageProps, 'store'>) {
  const styles = useSettingsStyles();
  const { foreground } = useAppearance();
  return (
    <>
      <Text style={[styles.linkDescription, { color: foreground }]}>
        {t('This was changed or removed meanwhile.')}
      </Text>
      <Actions>
        <QuietAction label="Discard" onPress={() => store.dropTyped()} />
        <TextAction label="Keep mine" onPress={() => store.keepMine()} />
      </Actions>
    </>
  );
}

const everyone = (project: string): string =>
  project === '' ? t('All coordinators in this project') : fill('All coordinators in {project}', { project });

/** Says under a rule or note that all the project's coordinators have it. */
function Everyone({ project }: Pick<PageProps, 'project'>) {
  const styles = useSettingsStyles();
  const { muted } = useAppearance();
  return (
    <View style={local.shared}>
      <Glyph name="users" size={14} color={muted} />
      <Text style={[styles.linkDescription, local.project]}>
        <Masked text={everyone(project)} />
      </Text>
    </View>
  );
}

/** `row` as it stands in `all` after its words were changed to `text`. */
function moved(all: readonly MemoryRow[] | undefined, row: MemoryRow, text: string): MemoryRow | undefined {
  const words = text.trim();
  const now = typeof row === 'string' ? words : { ...row, text: words };
  return all?.[placeOf(all, now)];
}

function When({ when, onPress }: { when: StandingRuleTrigger; onPress: () => void }) {
  const styles = useSettingsStyles();
  const label = timeLabel(when);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={t('Opens the choices')}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [local.when, pressed ? local.dim : null]}
    >
      <Text style={styles.linkDescription}>{label}</Text>
      <Chevron down />
    </Pressable>
  );
}

function Box({ store, text, placeholder }: Pick<PageProps, 'store'> & { text: string; placeholder: string }) {
  const appearance = useAppearance();
  const styles = useSettingsStyles();
  return (
    <TextInput
      autoFocus
      multiline
      accessibilityLabel={t(placeholder)}
      keyboardAppearance={appearance.light ? 'light' : 'dark'}
      maxLength={MAX_LENGTH}
      placeholder={t(placeholder)}
      placeholderTextColor={appearance.muted}
      returnKeyType="done"
      style={[styles.input, local.box]}
      submitBehavior="blurAndSubmit"
      value={text}
      // A new one stays open without words (its time may be picked first), and so does one that was changed meanwhile.
      onBlur={() => store.finishRow(false)}
      onChangeText={store.typeRow}
    />
  );
}

const local = StyleSheet.create({
  row: { paddingHorizontal: 12, paddingVertical: 10, gap: 4 },
  text: { lineHeight: 20 },
  when: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 2, minHeight: 24 },
  shared: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 2 },
  project: { flexShrink: 1 },
  box: { paddingVertical: 8, lineHeight: 20, textAlignVertical: 'top', maxHeight: 200 },
  move: { flexDirection: 'row', alignItems: 'center', flexShrink: 1, gap: 6, minHeight: 32, marginRight: 'auto' },
  action: { flexShrink: 1, fontSize: 14 },
  add: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 12 },
  dim: { opacity: 0.5 },
});
