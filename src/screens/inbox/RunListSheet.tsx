/**
 * Catch up's list as a sheet over the item: what is done, what is left, and where the reader is. A tap opens a row, or
 * brings a skipped project back. The computer has it beside the item (apps/desktop/src/app/native_inbox/run/list.rs in
 * the main repo).
 */

import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Glyph } from '../../chat/native/cards/icons';
import { ageLabel } from '../../chat/native/cards/questionAge';
import BottomSheet from '../../components/common/BottomSheet';
import { InboxCopy } from '../../copy';
import { inboxMark } from '../../inbox/mark';
import { sameStep, type InboxRun, type InboxRunEntry, type InboxRunSection, type InboxStepId } from '../../inbox/run';
import { changeInboxRun } from '../../inbox/runStore';
import { GhostexRadii } from '../../theme/palette';
import { useAppearance } from '../../theme/useAppearance';
import { InboxProjectIcon, UrgentTile, useRunMask } from './parts';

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
    const title = masked(entry.item.title);
    return (
      <Pressable
        key={entry.key}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ selected: on }}
        disabled={!run.opens(id)}
        onPress={() => onOpen(id)}
        style={(state) => [styles.row, (on || state.pressed) && { backgroundColor: pressed }]}
      >
        {done ? (
          <Glyph name={entry.mark === 'later' ? 'clock' : 'check'} size={17} color={muted} />
        ) : (
          <Glyph name={mark.name} size={17} color={mark.color} />
        )}
        <Text numberOfLines={1} style={[styles.title, { color: done ? muted : foreground }]}>
          {title}
        </Text>
        <Text style={[styles.small, { color: muted }]}>
          {entry.fresh && !done ? InboxCopy.newMark : entry.item.at === null ? '' : ageLabel(now, entry.item.at)}
        </Text>
      </Pressable>
    );
  };

  const section = (one: InboxRunSection) => {
    const { project, entries } = one;
    const key = project?.key ?? 'urgent';
    const state = run.sectionState(one);
    const open = state.kind === 'open' || (state.kind === 'done' && unfolded.has(key));
    const name = project === null ? InboxCopy.urgent : masked(project.name);
    const finished = entries.filter((entry) => entry.part === 'finished' && project !== null);
    const several = project !== null && finished.length > 1;
    const all = project === null ? null : { finished: project.key };
    const read = finished.every((entry) => entry.mark !== null || entry.gone);
    const tap = (): void => {
      if (state.kind === 'skipped' && project !== null) changeInboxRun((next) => next.unskip(project.key));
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
            disabled={state.kind === 'open'}
            onPress={tap}
            style={(press) => [styles.headName, press.pressed && { backgroundColor: pressed }]}
          >
            {project === null ? (
              <UrgentTile light={light} />
            ) : (
              <InboxProjectIcon project={project} title={name} />
            )}
            <Text
              numberOfLines={1}
              style={[styles.name, { color: state.kind === 'open' ? foreground : muted }]}
            >
              {name}
            </Text>
            {state.kind === 'open' ? null : (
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
        {open ? entries.filter((entry) => !several || entry.part !== 'finished').map(row) : null}
        {open && several && all !== null ? (
          <Pressable
            accessibilityRole="button"
            disabled={!run.opens(all)}
            onPress={() => onOpen(all)}
            style={(press) => [
              styles.row,
              (press.pressed || sameStep(run.current, all)) && { backgroundColor: pressed },
            ]}
          >
            <Glyph
              name={read ? 'check' : 'circle-check'}
              size={17}
              color={read ? muted : inboxMark(finished[0]!.item, light).color}
            />
            <Text style={[styles.title, { color: read ? muted : foreground }]}>
              {InboxCopy.finished(finished.length)}
            </Text>
          </Pressable>
        ) : null}
      </View>
    );
  };
  return run.sections().map(section);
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
  small: { fontSize: 13, fontVariant: ['tabular-nums'] },
});
