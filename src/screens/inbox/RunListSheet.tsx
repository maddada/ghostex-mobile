/**
 * Catch up's list as a sheet over the item: what is done, what is left, and where the reader is. A tap opens a row (a
 * done one to look at, with Restore at its end to make it open again), folds a section by its head as in the Inbox (Catch
 * up goes past it then, `run.ts`), or brings a skipped project back. The computer has it beside the item (apps/desktop/src/app/native_inbox/run/list.rs in
 * the main repo).
 */

import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Glyph } from '../../chat/native/cards/icons';
import { ageLabel } from '../../chat/native/cards/questionAge';
import BottomSheet from '../../components/common/BottomSheet';
import { ChevronDownGlyph, ChevronRightGlyph } from '../../components/sessions/icons';
import { InboxCopy } from '../../copy';
import { coreText } from '../../i18n/coreText';
import { foldAllLook } from '../../inbox/foldAll';
import { inboxMark } from '../../inbox/mark';
import { plainTitle } from '../../inbox/list';
import { ageWidth, RatingMark, RepeatMark } from '../../inbox/RatingMark';
import { InboxRun, sameStep, type InboxRunEntry, type InboxRunSection, type InboxStepId } from '../../inbox/run';
import { changeInboxRun, restoreInInboxRun, whyNotRestored } from '../../inbox/runStore';
import { GhostexRadii } from '../../theme/palette';
import { useAppearance } from '../../theme/useAppearance';
import { InboxCounts, InboxProjectIcon, SuggestionsTile, UrgentTile, useRunMask } from './parts';

export default function RunListSheet({
  run,
  visible,
  onOpen,
  onSkip,
  onClose,
}: {
  run: InboxRun;
  visible: boolean;
  onOpen: (id: InboxStepId) => void;
  onSkip: (project: string) => void;
  onClose: () => void;
}) {
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      {visible ? <List run={run} onOpen={onOpen} onSkip={onSkip} /> : null}
    </BottomSheet>
  );
}

function List({
  run,
  onOpen,
  onSkip,
}: {
  run: InboxRun;
  onOpen: (id: InboxStepId) => void;
  onSkip: (project: string) => void;
}) {
  const appearance = useAppearance();
  const masked = useRunMask(run);
  const [now] = useState(() => Date.now());
  /** The finished sections tapped open again. */
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const { foreground, muted, light } = appearance;
  const pressed = appearance.neutralFill;

  const row = (entry: InboxRunEntry) => {
    const id = { item: entry.key };
    const on = sameStep(run.current, id);
    const done = entry.mark !== null || entry.gone;
    const mark = inboxMark(entry.item, light);
    const title = masked(plainTitle(entry.item));
    const looks = run.isDone(id);
    const restores = looks && whyNotRestored(run, entry) === null;
    return (
      <Pressable
        key={entry.key}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ selected: on }}
        disabled={!looks && !run.opens(id)}
        onPress={() => onOpen(id)}
        style={(state) => [styles.row, (on || state.pressed) && { backgroundColor: pressed }]}
      >
        {done ? (
          <Glyph name={entry.mark === 'later' ? 'clock' : 'check'} size={17} color={muted} />
        ) : (
          <Glyph name={mark.name} size={17} color={mark.color} />
        )}
        <Text numberOfLines={1} style={[styles.title, { color: done ? muted : foreground }]}>
          {entry.item.suggestion !== null ? (
            <Text style={{ color: muted }}>{`${coreText(entry.item.suggestion.word)}  `}</Text>
          ) : null}
          {title}
        </Text>
        {done ? null : <RepeatMark count={entry.item.count} muted={muted} />}
        {done ? null : <RatingMark rating={entry.item.rating} light={light} muted={muted} />}
        <Text style={[styles.small, { color: muted, minWidth: ageWidth(13), textAlign: 'right' }]}>
          {entry.fresh && !done ? InboxCopy.newMark : entry.item.at === null ? '' : ageLabel(now, entry.item.at)}
        </Text>
        {restores ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${entry.mark === 'answered' ? InboxCopy.takeBack : InboxCopy.restore} ${title}`}
            hitSlop={6}
            onPress={() => restoreInInboxRun(entry.key)}
            style={(press) => [
              styles.restore,
              press.pressed && { backgroundColor: appearance.neutralFillPressed },
            ]}
          >
            <Glyph name="arrow-back-up" size={17} color={muted} />
          </Pressable>
        ) : null}
      </Pressable>
    );
  };

  const section = (one: InboxRunSection) => {
    const { group, project, entries } = one;
    const key = InboxRun.sectionKey(one);
    const state = run.sectionState(one);
    const open = state.kind === 'open' ? !run.isFolded(key) : state.kind === 'done' && unfolded.has(key);
    const Chevron = open ? ChevronDownGlyph : ChevronRightGlyph;
    const waiting = entries.filter((entry) => !entry.gone && (entry.mark === null || entry.mark === 'later'));
    const count = (...parts: InboxRunEntry['part'][]): number =>
      waiting.filter((entry) => parts.includes(entry.part)).length;
    /** What is on screen is in here, folded away: the head stands in for its row. */
    const holds = !open && entries.some((entry) => entry.key === run.step()?.entries[0]?.key);
    const name =
      project !== null
        ? masked(project.name)
        : group === 'urgent'
          ? InboxCopy.urgent
          : InboxCopy.suggestions;
    const tap = (): void => {
      if (state.kind === 'open') changeInboxRun((next) => next.toggleFold(key));
      else if (state.kind === 'skipped' && project !== null) changeInboxRun((next) => next.unskip(project.key));
      else if (state.kind === 'done')
        setUnfolded((folds) => {
          const next = new Set(folds);
          if (!next.delete(key)) next.add(key);
          return next;
        });
    };
    return (
      <View key={key} style={[styles.section, { borderColor: appearance.border }]}>
        <View style={styles.head}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={name}
            accessibilityState={{ expanded: open }}
            testID={`inbox-run-fold-${key}`}
            onPress={tap}
            style={(press) => [styles.headName, (holds || press.pressed) && { backgroundColor: pressed }]}
          >
            <Chevron size={16} color={muted} />
            {project === null ? (
              group === 'urgent' ? (
                <UrgentTile light={light} />
              ) : (
                <SuggestionsTile light={light} />
              )
            ) : (
              <InboxProjectIcon project={project} title={name} />
            )}
            <Text
              numberOfLines={1}
              style={[styles.name, { color: state.kind === 'open' ? foreground : muted }]}
            >
              {name}
            </Text>
            {state.kind === 'open' ? (
              open ? null : (
                <>
                  <InboxCounts
                    pings={count('quick', 'page')}
                    review={count('review')}
                    finished={count('finished')}
                    light={light}
                  />
                  {count('suggestion') > 0 ? (
                    <Text style={[styles.small, { color: muted }]}>{count('suggestion')}</Text>
                  ) : null}
                  {waiting.some((entry) => entry.fresh) ? (
                    <Text style={[styles.small, { color: foreground }]}>{InboxCopy.newMark}</Text>
                  ) : null}
                </>
              )
            ) : (
              <Text style={[styles.small, { color: muted }]}>
                {state.kind === 'done' ? state.words : InboxCopy.skipped}
              </Text>
            )}
          </Pressable>
          {state.kind === 'open' && project !== null && run.projects.length > 1 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={InboxCopy.skip(name)}
              hitSlop={6}
              onPress={() => onSkip(project.key)}
              style={(press) => [styles.skip, press.pressed && { backgroundColor: pressed }]}
            >
              <Text style={[styles.small, { color: muted }]}>{InboxCopy.skipShort}</Text>
            </Pressable>
          ) : null}
        </View>
        {open ? entries.map(row) : null}
      </View>
    );
  };
  const folds = run.foldSections();
  const { label, icon } = foldAllLook(folds);
  return (
    <>
      {folds.length > 1 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          testID="inbox-run-fold-all"
          onPress={() => changeInboxRun((next) => next.toggleFoldAll())}
          style={(press) => [styles.foldAll, press.pressed && { backgroundColor: pressed }]}
        >
          <Glyph name={icon} size={16} color={muted} />
          <Text style={[styles.small, { color: muted }]}>{label}</Text>
        </Pressable>
      ) : null}
      {run.sections().map(section)}
    </>
  );
}

const styles = StyleSheet.create({
  section: { paddingVertical: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  head: { flexDirection: 'row', alignItems: 'center' },
  headName: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minHeight: 44,
    paddingHorizontal: 6,
    borderRadius: GhostexRadii.card,
  },
  name: { flexShrink: 1, fontSize: 15, fontWeight: '600' },
  foldAll: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-end',
    gap: 7,
    minHeight: 44,
    paddingHorizontal: 10,
    borderRadius: GhostexRadii.card,
  },
  skip: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 10, borderRadius: GhostexRadii.card },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    minHeight: 44,
    paddingHorizontal: 7,
    borderRadius: GhostexRadii.card,
  },
  title: { flex: 1, minWidth: 0, fontSize: 15 },
  /** An icon alone: the word is in its label (CDXC:Inbox 2026-12-26 in the desktop's inbox_hints.rs). */
  restore: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: GhostexRadii.card },
  small: { fontSize: 13, fontVariant: ['tabular-nums'] },
});
