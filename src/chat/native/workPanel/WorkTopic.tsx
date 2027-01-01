/**
 * The Work panel's Topic (desktop `native_chat/work_topic.rs`): "Add a topic" is a button; a tap turns it into the
 * "Topic" heading with a text area under it. A set Topic shows under its heading and a tap rewrites it. Only where the
 * computer keeps one (the core's `topicEditable`) and its Work item topics flag is on.
 * CDXC:Coordinators 2026-12-07 DECISION: User: "make the add a topic thingy a button left aligned there when he clicks on it turns into a "Topic" heading and below it there's text area to type the topic in".
 */
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import type { UserAction } from '../../rust/actions';
import type { RustChat } from '../../rust/useRustChat';
import { useWorkItemTopics } from '../../../settingsSync/workItemTopics';
import { isTrue, obj, str, type JsonRecord } from '../cards/json';
import { ChatButton } from '../cards/primitives';
import { PROSE_SIZE, themedStyles, useTranscriptTheme } from '../transcript/theme';

/** `board` null: the chat's masks are held. */
export function WorkTopic({ board, dispatch }: { board: JsonRecord | null; dispatch: RustChat['dispatch'] }) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  // The Topic being rewritten in place, and its words so far.
  const [draft, setDraft] = useState<string | null>(null);
  // The stored topic when the editor opened: what a save compares with while there is no board (masks held).
  const openedOn = useRef('');
  // CDXC:Coordinators 2026-12-09 SEE-ALSO: hidden unless the computer's Work item topics flag is on (the user's words are in apps/desktop/src/app/native_chat/work_topic.rs).
  const offered = useWorkItemTopics();
  const value = obj(board?.topic);
  const topic = str(value, 'text');
  /*
   * CDXC:ScreenshotMode 2026-12-19 WHY: while Broadcast mode masks part of the Work topic (`topic.realText` exists),
   * the closed topic is drawn masked and not offered for editing, since an edit would save dots or draw the real text.
   * An editor already open stays open and editable whatever happens meanwhile (tenth review, as the desktop's
   * `work_topic.rs`): it used to close itself when `realText` appeared and drop what the user had typed. Saving it
   * stores the typed words; the topic is then masked again. While the chat's masks are held (Broadcast mode turned on,
   * new private values) the panel stays up without a document and only the open editor is drawn, in the same place,
   * so it neither closes nor loses its words (Astra ninth check: it used to unmount with the held document).
   */
  const masked = str(value, 'realText').length > 0;
  const real = masked ? str(value, 'realText') : topic;
  const typed = useRef<string | null>(null);
  const saveNow = useRef<() => void>(() => undefined);
  useEffect(() => () => saveNow.current(), []);
  const type = (words: string) => {
    typed.current = words;
    setDraft(words);
  };
  const edit = (words: string) => {
    openedOn.current = real;
    type(words);
  };
  // Saved when the field loses the keyboard (Return blurs it), or goes with the panel or the chat's view before it
  // does; unchanged words send nothing. One line: a line break reads as a space.
  const save = () => {
    if (typed.current === null) return;
    const words = typed.current.replace(/\s+/g, ' ').trim();
    typed.current = null;
    setDraft(null);
    if (words !== (board === null ? openedOn.current : real)) {
      dispatch({ type: 'setWorkTopic', text: words } as unknown as UserAction);
    }
  };
  saveNow.current = save;
  if (board === null ? draft === null : !isTrue(board, 'topicEditable') || !offered) return null;
  if (draft === null && topic.length === 0) {
    return (
      <View style={[styles.block, styles.add]}>
        <ChatButton label="Add a topic" onPress={() => edit('')} />
      </View>
    );
  }
  return (
    <View style={styles.block}>
      <Text accessibilityRole="header" style={styles.heading}>
        Topic
      </Text>
      {draft !== null ? (
        <TextInput
          accessibilityLabel="Topic"
          autoFocus
          multiline
          submitBehavior="blurAndSubmit"
          value={draft}
          onChangeText={type}
          onBlur={save}
          returnKeyType="done"
          maxLength={200}
          placeholder="What this session is about"
          placeholderTextColor={P.cardMuted}
          style={[styles.topic, styles.field]}
        />
      ) : masked ? (
        <Text style={styles.topic} numberOfLines={2}>
          {topic}
        </Text>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Topic: ${topic}. Tap to rewrite it`}
          onPress={() => edit(topic)}
        >
          <Text style={styles.topic} numberOfLines={2}>
            {topic}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const useStyles = themedStyles((P) => ({
  block: { gap: 4, paddingHorizontal: 12, paddingTop: 8 },
  add: { flexDirection: 'row' },
  heading: { color: P.cardMuted, fontSize: PROSE_SIZE, fontWeight: '300' },
  topic: { color: P.foreground, fontSize: PROSE_SIZE, paddingVertical: 4 },
  field: {
    minHeight: 64,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: P.border,
    backgroundColor: P.neutralFill,
    textAlignVertical: 'top',
  },
}));
