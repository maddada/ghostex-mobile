/**
 * A compaction (`CompactionLine`): a thin line with its words and time in the middle. A tap shows how
 * much smaller the chat got and why, with the ⋯ when it was automatic; a hold opens the ⋯ menu. What a
 * change made from the menu did, and its Undo, show without a tap. A model change keeps its card
 * (`CompactionRow`). The words, the menu's rows and the commands are the core's (`suppressed.compaction`).
 *
 * CDXC:SessionChat 2026-12-23 SEE-ALSO: packages/gx-chat-core/src/transcript/compaction.rs (the
 * user's decision and the words) and apps/desktop/src/app/native_chat/compaction_row.rs (the
 * desktop's line and the user's decision of 2026-12-30 on its look; there the facts are its tooltip).
 */

import { chatNoteWords } from '../../../copy/chatNotes';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { UserAction } from '../../rust/actions';
import { CardMoreMenu } from '../cards/CardMoreMenu';
import type { MenuRow } from '../composer/MenuSheet';
import { toneColor } from './AgentMessageCards';
import { chatTextSheet } from './chatText';
import { useTranscriptEnv } from './context';
import type { GlyphName } from './icons';
import { arr, obj, str, type JsonRecord } from './json';
import { OWNS_HOLD } from './messageSelection';
import { highlightLabel, useRowFind } from './searchHighlight';
import { SINGLE_LINE_CARD, SINGLE_LINE_TITLE, SingleLineTile, singleLineShell } from './singleLineCard';
import { steadyHold } from './steadyHold';

const GAP = 10;

export function CompactionLine({ id, suppressed, time }: { id: string; suppressed: JsonRecord; time: string }) {
  const { theme, dispatch } = useTranscriptEnv();
  const find = useRowFind();
  const [shown, setShown] = useState(false);
  const [held, setHeld] = useState(false);
  const compaction = obj(suppressed.compaction) ?? {};
  const label = chatNoteWords(str(suppressed, 'label'));
  const undo = obj(compaction.undo);
  const failed = compaction.failed === true;
  const changed = undo !== null || failed;
  const note = chatNoteWords(str(compaction, 'note'));
  const statuses = arr(suppressed.statuses)
    .map((status) => obj(status))
    .filter((status): status is JsonRecord => status !== null);
  const facts = [
    ...statuses.map((status) => str(status, 'detail')),
    // Claude's own idle notice says how to turn it off in a second status.
    ...statuses.slice(1).map((status) => str(status, 'label')),
    ...(changed ? [] : [note]),
  ].filter((fact) => fact.length > 0);
  const menu = arr(compaction.menu)
    .map((row) => obj(row))
    .filter((row): row is JsonRecord => row !== null) as MenuRow[];
  const opens = facts.length > 0 || menu.length > 0;
  return (
    <View style={styles.column}>
      <Pressable
        accessibilityRole={opens ? 'button' : 'text'}
        accessibilityLabel={`${label} ${time}`}
        accessibilityState={opens ? { expanded: shown } : undefined}
        disabled={!opens}
        onPress={() => setShown(!shown)}
        {...steadyHold(() => setHeld(menu.length > 0))}
        nativeID={OWNS_HOLD}
        style={styles.line}
      >
        <View style={[styles.rule, { backgroundColor: theme.border }]} />
        <Text numberOfLines={2} style={[styles.lineText, { color: theme.muted }]}>
          {highlightLabel(label, find, `compaction:${id}`)}
          {time.length > 0 ? ` ${time}` : ''}
        </Text>
        {menu.length > 0 ? (
          <CardMoreMenu
            rows={menu}
            dispatch={dispatch}
            color={theme.muted}
            size={16}
            button={shown}
            held={held}
            onHeldClose={() => setHeld(false)}
          />
        ) : null}
        <View style={[styles.rule, { backgroundColor: theme.border }]} />
      </Pressable>
      {shown
        ? facts.map((fact) => (
            <Text key={fact} style={[styles.noteText, styles.centered, { color: theme.muted }]}>
              {chatNoteWords(fact)}
            </Text>
          ))
        : null}
      {changed && note.length > 0 ? (
        <Text
          style={[styles.noteText, styles.centered, { color: failed ? toneColor('failed', theme) : theme.muted }]}
        >
          {highlightLabel(note, find, `compaction-note:${id}`)}
        </Text>
      ) : null}
      {undo !== null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Undo"
          hitSlop={8}
          onPress={() => dispatch(undo as unknown as UserAction)}
          style={({ pressed }) => [
            styles.undo,
            styles.undoCentered,
            { backgroundColor: pressed ? theme.neutralFillPressed : theme.neutralFill },
          ]}
        >
          <Text style={[styles.undoText, { color: theme.primary }]}>Undo</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function CompactionRow({
  id,
  suppressed,
  compaction,
  glyph,
}: {
  id: string;
  suppressed: JsonRecord;
  /** Where the note and the way back are: `suppressed` itself. */
  compaction: JsonRecord;
  glyph: GlyphName;
}) {
  const { theme, dispatch } = useTranscriptEnv();
  const find = useRowFind();
  const label = chatNoteWords(str(suppressed, 'label'));
  const sizes = str(obj(arr(suppressed.statuses)[0]) ?? {}, 'detail');
  const note = chatNoteWords(str(compaction, 'note'));
  // Undo, or a model change's way back, which names its model ("Go back to Opus 5.6").
  const goBack = obj(compaction.goBack);
  const undo = goBack !== null ? obj(goBack.command) : obj(compaction.undo);
  const undoLabel = goBack !== null ? chatNoteWords(str(goBack, 'label')) : 'Undo';
  const menu = arr(compaction.menu)
    .map((row) => obj(row))
    .filter((row): row is JsonRecord => row !== null) as MenuRow[];
  const failed = compaction.failed === true;
  return (
    <View style={styles.column}>
      <View style={[styles.head, singleLineShell(theme)]}>
        <SingleLineTile glyph={glyph} />
        <Text style={[SINGLE_LINE_TITLE, styles.label, { color: theme.foreground }]}>{highlightLabel(label, find, `compaction:${id}`)}</Text>
        {menu.length > 0 ? <CardMoreMenu rows={menu} dispatch={dispatch} color={theme.muted} size={16} /> : null}
      </View>
      {sizes.length > 0 || note.length > 0 || undo !== null ? (
        <View style={styles.note}>
          {sizes.length > 0 ? <Text style={[styles.noteText, { color: theme.cardMuted }]}>{sizes}</Text> : null}
          {note.length > 0 ? (
            <Text style={[styles.noteText, { color: failed ? toneColor('failed', theme) : theme.muted }]}>{highlightLabel(note, find, `compaction-note:${id}`)}</Text>
          ) : null}
          {undo !== null ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={undoLabel}
              hitSlop={8}
              onPress={() => dispatch(undo as unknown as UserAction)}
              style={({ pressed }) => [
                styles.undo,
                { backgroundColor: pressed ? theme.neutralFillPressed : theme.neutralFill },
              ]}
            >
              <Text style={[styles.undoText, { color: theme.primary }]}>{undoLabel}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = chatTextSheet({
  column: { minWidth: 0 },
  line: { flexDirection: 'row', alignItems: 'center', gap: GAP, minHeight: 28, minWidth: 0 },
  rule: { flex: 1, minWidth: 12, height: 1 },
  lineText: { flexShrink: 1, fontSize: 12.5, lineHeight: 18, textAlign: 'center' },
  centered: { textAlign: 'center' },
  undoCentered: { alignSelf: 'center' },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: GAP,
    minHeight: SINGLE_LINE_CARD.height,
    paddingHorizontal: SINGLE_LINE_CARD.paddingX,
    minWidth: 0,
  },
  label: { flex: 1, minWidth: 0 },
  note: {
    paddingLeft: SINGLE_LINE_CARD.paddingX + SINGLE_LINE_CARD.tile.size + GAP,
    paddingRight: SINGLE_LINE_CARD.paddingX,
    gap: 2,
  },
  noteText: { fontSize: 13, lineHeight: 18 },
  undo: { alignSelf: 'flex-start', marginTop: 4, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  undoText: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
});
