/** What the coordinator is for, what it suggests, and what changed. */

import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Masked } from '../../broadcast/Masked';
import { t } from '../../i18n';
import { fill } from '../../i18n/fill';
import { TextAction } from '../../screens/settings/CoordinatorWorkKinds';
import { LinkRow, SettingsGroup, useSettingsStyles } from '../../screens/settings/SettingsControls';
import { useHour24 } from '../../time/clock';
import {
  changedHere,
  changeTime,
  differences,
  followsSettings,
  givenRows,
  hasSuggestion,
  isOlder,
  kindRows,
  latestChanges,
  rowsOf,
  wordsOf,
  type TextPath,
} from '../controlPanel';
import { suggested } from '../suggestion';
import { kindTitle, pickLabel } from '../workKinds';
import { Actions, Heading, PanelText, QuietAction, type PageProps } from './parts';

/** More of the latest changes are one tap away. */
const FIRST_CHANGES = 5;

export function OverviewPage(props: PageProps) {
  const { panel, fresh } = props;
  return (
    <>
      {hasSuggestion(panel) ? <Suggestion {...props} /> : null}
      <Heading title="Goal and instructions" />
      <SettingsGroup>
        <Words {...props} path="goal" label="Goal" placeholder="What should it get done?" />
        <Words {...props} path="instructions" label="Instructions" placeholder="What should every thread know?" />
        {fresh ? (
          <Words {...props} path="firstRequest" label="First request" placeholder="What should it start with?" />
        ) : null}
      </SettingsGroup>
      {fresh ? <StartsWith {...props} /> : <LatestChanges {...props} />}
    </>
  );
}

function Words({ path, label, placeholder, ...props }: PageProps & { path: TextPath; label: string; placeholder: string }) {
  const styles = useSettingsStyles();
  return (
    <View style={[styles.groupedLine, local.words]}>
      <Text style={styles.linkDescription}>{t(label)}</Text>
      <PanelText {...props} path={path} label={t(label)} placeholder={placeholder} style={local.box} />
    </View>
  );
}

function Suggestion({ store, panel, open }: PageProps) {
  const styles = useSettingsStyles();
  const all = suggested(panel);
  const isPast = isOlder(panel) && panel.pending.revision !== panel.revision;
  const [first] = all;
  const detail = isPast
    ? t('It is from before the latest changes.')
    : first === undefined
      ? ''
      : all.length === 1
        ? first.text
        : fill('{change}, and {count} more', { change: first.text, count: all.length - 1 });
  return (
    <View style={[styles.card, local.card]}>
      <Text style={styles.cardLabel}>{t('Your coordinator suggests a change')}</Text>
      {detail === '' ? null : (
        <Text style={styles.linkDescription}>
          <Masked text={detail} />
        </Text>
      )}
      <Actions>
        <QuietAction label="Dismiss" onPress={() => void store.dismiss()} />
        {isPast ? null : (
          <TextAction label="Look" onPress={() => open({ type: 'suggestion', id: panel.pending.id ?? '' })} />
        )}
      </Actions>
    </View>
  );
}

function LatestChanges({ store, panel }: PageProps) {
  useHour24();
  const styles = useSettingsStyles();
  const [isAll, setAll] = useState(false);
  const [undoing, setUndoing] = useState<readonly number[]>([]);
  const changes = latestChanges(panel);
  if (changes.length === 0) return null;
  const undo = (number: number): void => {
    setUndoing((known) => [...known, number]);
    void store.undo(number).then((worked) => {
      if (!worked) setUndoing((known) => known.filter((other) => other !== number));
    });
  };
  return (
    <>
      <Heading title="Latest changes" />
      <SettingsGroup>
        {(isAll ? changes : changes.slice(0, FIRST_CHANGES)).map(({ number, at, by, text, undoneAt, canUndo }) => {
          const isUndone = undoneAt !== undefined && undoneAt !== '';
          return (
            <View key={number} style={[styles.groupedLine, local.change]}>
              <View style={[styles.rowText, isUndone ? styles.rowDisabled : null]}>
                <Text style={styles.cardLabel}>
                  <Masked text={text} />
                </Text>
                <Text style={styles.linkDescription}>
                  {`${t(by === 'you' ? 'You' : 'Coordinator')}, ${changeTime(at)}`}
                </Text>
              </View>
              {isUndone ? (
                <Text style={[styles.linkDescription, local.undone]}>{t('Undone')}</Text>
              ) : canUndo === true ? (
                <QuietAction label="Undo" disabled={undoing.includes(number)} onPress={() => undo(number)} />
              ) : null}
            </View>
          );
        })}
        {isAll || changes.length <= FIRST_CHANGES ? null : (
          <Pressable
            accessibilityRole="button"
            onPress={() => setAll(true)}
            style={({ pressed }) => [styles.groupedLine, local.all, pressed ? styles.rowPressed : null]}
          >
            <Text style={styles.value}>{t('Show all')}</Text>
          </Pressable>
        )}
      </SettingsGroup>
    </>
  );
}

/** What a coordinator that isn't started yet starts with, each opening its page. */
function StartsWith({ panel, draft, project, go }: PageProps) {
  const models = (): string => {
    const changed = changedHere(differences(panel, draft, 'models'));
    if (changed !== null) return changed;
    const first = followsSettings(panel)
      ? kindRows(panel, draft).find(({ kind }) => kind.unused !== true && kind.models.length > 0)?.kind
      : undefined;
    if (first === undefined) return t('As in Settings');
    return fill('As in Settings. {kind} starts with {model}', {
      kind: kindTitle(first),
      model: pickLabel(first.models[0]!),
    });
  };
  const memory = (): string => {
    const count = (lists: readonly ('standingRules' | 'memory' | 'sharedStandingRules' | 'sharedMemory')[]): number =>
      lists.flatMap((list) => rowsOf(draft, list)).filter((row) => wordsOf(row).trim() !== '').length;
    const own = count(['standingRules', 'memory']);
    const given = givenRows(panel, 'standingRules').length + givenRows(panel, 'memory').length;
    const shared = count(['sharedStandingRules', 'sharedMemory']) + given;
    if (own + shared === 0) return t('Nothing yet');
    if (own === 1 && shared === 0) return t('1 rule or note');
    return own === 0 && project !== ''
      ? fill('{count} from all coordinators in {project}', { count: shared, project })
      : fill('{count} rules and notes', { count: own + shared });
  };
  const playbook = changedHere(differences(panel, draft, 'playbook')) ?? t("Ghostex's, every switch as in Settings");
  return (
    <>
      <Heading title="It starts with" />
      <SettingsGroup>
        <LinkRow title="Models" description={models()} onPress={() => go('models')} />
        <LinkRow title="Memory" description={memory()} onPress={() => go('memory')} />
        <LinkRow title="Playbook" description={playbook} onPress={() => go('playbook')} />
      </SettingsGroup>
    </>
  );
}

const local = StyleSheet.create({
  words: { paddingHorizontal: 12, paddingTop: 10, paddingBottom: 12, gap: 4 },
  box: { maxHeight: 260 },
  card: { gap: 4, marginTop: 8 },
  change: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    paddingLeft: 12,
    paddingRight: 4,
    paddingVertical: 8,
  },
  undone: { paddingHorizontal: 12 },
  all: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12 },
});
