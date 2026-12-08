/**
 * The Inbox's Being built group (gx-chat-core `extras::being_built`, the dock's `beingBuilt`): the
 * Live pages the user asked for that are not shown yet, plus active work items (`kind: "work"`).
 * Its header folds open in place like Snoozed and Recent, and each entry under it shows its title
 * with its short age (and the agent's icon on a task) at the line's end, its current line or user
 * words, then Read message (for pages), and Restart and Drop on a stopped page. Read message
 * shows the user's whole message inside the same fold, drawn as the chat draws a sent message.
 * The phone only lays out what the core gives; an older core sends no `beingBuilt` and nothing
 * is drawn.
 *
 * CDXC:Coordinators 2026-12-07 DECISION: User (Q750, "Yes, same on the phone"): the phone's Being
 * built matches the desktop's. A page that is simply being built shows no state (the group's header
 * says it), Read message shows the whole message with its pictures, and the group opens in place in
 * the Inbox instead of a sheet. The fold follows the core's `open`.
 *
 * CDXC:Coordinators 2026-12-08 DECISION: User picked A on "Being built row options": "name of the
 * thread doing the work isn't important in most cases so let's hide it" and "the minutes since asked
 * can be moved". The grey line under the words is gone; the core's short `age` ("33m", "2h") sits at
 * the title line's end with the agent's icon beside it. The phone does not show the thread's name
 * (no hover here); the desktop has it in the age's tooltip.
 * SEE-ALSO: the main repo's server/src/coordinators/coming_pages.rs (the pages) and
 * apps/desktop/src/app/native_chat/being_built.rs (the desktop's group).
 */
import { useMemo } from 'react';
import { Pressable, Text, View } from 'react-native';

import { CountBadge } from '../../../components/common/CountBadge';
import type { ChatDocument } from '../../rust/document';
import type { RustChat } from '../../rust/useRustChat';
import { TranscriptEnvProvider, type TranscriptEnv } from '../transcript/context';
import { FoldChevron } from '../transcript/foldChevron';
import { animateNextFold } from '../transcript/foldMotion';
import { useChatGlassFills } from '../transcript/glassFills';
import { ImageRow } from '../transcript/Images';
import { Markdown } from '../transcript/markdown/Markdown';
import { strengthenedText } from '../transcript/textStrength';
import { PROSE_LINE, PROSE_SIZE, themedStyles, useTranscriptTheme } from '../transcript/theme';
import { AgentMark } from './agentMark';
import { Glyph, type GlyphName } from './icons';
import { arr, isTrue, obj, str, type JsonRecord } from './json';
import { ToneButton } from './ToneCard';

/** The dock's Being built value, or null when nothing is being built. */
export function dockBeingBuilt(document: ChatDocument | null): JsonRecord | null {
  return obj(obj(document?.workDock)?.beingBuilt);
}

/** A row's icon and the gap after it: where a page's lines start, under its title. */
const LEAD = 13 + 10;

function stateGlyph(icon: string): GlyphName {
  if (icon === 'half') return 'circle-half';
  if (icon === 'stop') return 'player-stop';
  return 'loader';
}

/**
 * The group beside Snoozed and Recent: its header, and while the core says it is open, its pages
 * (or the message one page was asked in) under it.
 */
export function BeingBuiltGroup({ value, dispatch }: { value: JsonRecord; dispatch: RustChat['dispatch'] }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const count = typeof value.count === 'number' ? value.count : 0;
  const toggle = obj(value.toggle);
  const open = isTrue(value, 'open');
  const panel = obj(value.panel);
  const reading = obj(panel?.reading);
  const entries = arr(panel?.entries)
    .map(obj)
    .filter((entry): entry is JsonRecord => entry !== null);
  const send = (command: JsonRecord | null) => {
    if (command !== null) dispatch(command as never);
  };
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={str(value, 'countLabel')}
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: P.ink(0.04) }]}
        onPress={() => {
          animateNextFold();
          send(toggle);
        }}
      >
        <Glyph name="tool" size={13} color={P.cardMuted} />
        <View style={styles.rowMain}>
          <Text style={styles.rowLabel} numberOfLines={1}>
            {str(value, 'label') || 'Being built'}
          </Text>
          <CountBadge count={count} light={P.light} />
        </View>
        <FoldChevron open={open} half size={12} color={P.cardMuted} />
      </Pressable>
      {open && reading !== null ? <Reading reading={reading} dispatch={dispatch} /> : null}
      {open && reading === null
        ? entries.map((entry) => <Entry key={str(entry, 'id')} entry={entry} send={send} />)
        : null}
    </>
  );
}

/** One page: its title (and where it stands, unless it is simply being built) with its short age, the user's words, then its buttons. */
function Entry({ entry, send }: { entry: JsonRecord; send: (command: JsonRecord | null) => void }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  // Read message first, then Restart and Drop on a stopped page.
  const buttons = [obj(entry.read), ...arr(entry.buttons).map(obj)].filter(
    (button): button is JsonRecord => button !== null,
  );
  const agent = str(entry, 'agent');
  // A core from before `age` sends none: the old grey line (who · asked · why) shows, as it did.
  const age = typeof entry.age === 'string' ? entry.age : null;
  const meta = [str(entry, 'who'), str(entry, 'asked'), str(entry, 'why')].filter((part) => part.length > 0);
  // A core from before `stateShown` sends none: the state shows, as it did.
  const stateShown = entry.stateShown !== false;
  return (
    <View style={styles.entry}>
      <View style={styles.entryTop}>
        <Glyph name={str(entry, 'kind') === 'work' ? 'tool' : 'file'} size={13} color={P.cardMuted} />
        <Text style={styles.entryTitle} numberOfLines={2}>
          {str(entry, 'title')}
        </Text>
        {stateShown ? (
          <View style={styles.state}>
            <Glyph name={stateGlyph(str(entry, 'stateIcon'))} size={13} color={P.cardMuted} />
            <Text style={styles.stateLabel}>{str(entry, 'stateLabel')}</Text>
          </View>
        ) : null}
        {age !== null && (age.length > 0 || agent.length > 0) ? (
          <View style={styles.age}>
            {agent.length > 0 ? <AgentMark icon={agent} size={12} /> : null}
            {age.length > 0 ? <Text style={styles.ageText}>{age}</Text> : null}
          </View>
        ) : null}
      </View>
      {str(entry, 'ask').length > 0 ? <Text style={styles.ask}>{str(entry, 'ask')}</Text> : null}
      {age === null ? (
        <View style={styles.meta}>
          {agent.length > 0 ? <AgentMark icon={agent} size={12} /> : null}
          <Text style={styles.metaText}>{meta.join(' · ')}</Text>
        </View>
      ) : null}
      {buttons.length > 0 ? (
        <View style={styles.buttons}>
          {buttons.map((button) => (
            <ToneButton
              key={str(button, 'label')}
              label={str(button, 'label')}
              kind="secondary"
              onPress={() => {
                animateNextFold();
                send(obj(button.command));
              }}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/**
 * Read message inside the fold: a line back to the pages with the page's title, then the message
 * as the chat draws a sent one (its pictures, then the bubble with the Markdown), with no actions.
 */
function Reading({ reading, dispatch }: { reading: JsonRecord; dispatch: RustChat['dispatch'] }) {
  const theme = useTranscriptTheme();
  const styles = useStyles();
  const fills = useChatGlassFills(theme);
  const message = obj(reading.message);
  const back = obj(reading.back);
  const env = useMemo<TranscriptEnv>(
    () => ({ dispatch, theme, simple: false, workOpen: false, filePreviews: false, mutedThinking: false, main: false }),
    [dispatch, theme],
  );
  const body = str(message, 'text');
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={str(reading, 'backLabel') || 'Back to the list'}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: theme.ink(0.04) }]}
        onPress={() => {
          animateNextFold();
          if (back !== null) dispatch(back as never);
        }}
      >
        <Glyph name="chevron-left" size={13} color={theme.cardMuted} />
        <Text style={styles.entryTitle} numberOfLines={1}>
          {str(reading, 'title')}
        </Text>
      </Pressable>
      {message !== null ? (
        <TranscriptEnvProvider value={env}>
          <View style={styles.reading} accessibilityLabel={`user message: ${body.slice(0, 2000)}`}>
            <ImageRow images={message.images} user />
            {body.length > 0 ? (
              <View style={[styles.bubble, { backgroundColor: fills.userBubble }]}>
                <Markdown
                  text={body}
                  references={message.markdownReferences}
                  color={strengthenedText(theme.primary, 0, theme.light)}
                  codeColor={theme.primary}
                  breaks
                  selectable
                  strips={false}
                />
              </View>
            ) : null}
          </View>
        </TranscriptEnvProvider>
      ) : null}
    </View>
  );
}

const useStyles = themedStyles((P) => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  rowMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 },
  rowLabel: { fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, color: P.muted },
  entry: { paddingVertical: 6, paddingHorizontal: 8, gap: 2 },
  entryTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  entryTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: PROSE_SIZE,
    lineHeight: PROSE_LINE,
    color: P.foreground,
    fontWeight: '600',
  },
  state: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stateLabel: { fontSize: 13, color: P.cardMuted },
  age: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  ageText: { fontSize: 12, color: P.cardMuted },
  ask: { paddingLeft: LEAD, fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, color: P.prose },
  meta: { paddingLeft: LEAD, flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  metaText: { fontSize: 12.5, lineHeight: 19, color: P.cardMuted, flexShrink: 1 },
  buttons: { paddingLeft: LEAD, flexDirection: 'row', gap: 6, paddingTop: 4 },
  reading: { paddingLeft: 8 + LEAD, paddingRight: 8, paddingTop: 2, paddingBottom: 8, gap: 4, alignItems: 'flex-end' },
  bubble: { maxWidth: '100%', flexShrink: 1, borderRadius: 16, padding: 12 },
}));
