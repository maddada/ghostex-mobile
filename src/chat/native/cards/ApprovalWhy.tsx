/**
 * An approval card's reason line for a request the chat's level asked for, its "Stop asking…" button with the list of
 * where to stop, and the notice each choice shows first. All of it is the chat core's `approvalWhy`
 * (`packages/gx-chat-core/src/questions/approval_why.rs`: words and commands); this only draws it, on the chat's own card,
 * in the Inbox and on a worker's card in its coordinator's chat. Port of desktop `approval_why.rs`.
 */

import { useState } from 'react';
import { Text, View } from 'react-native';

import { useWasmMaskedText } from '../../../broadcast/wasmMask';
import type { RustChat } from '../../rust/useRustChat';
import { useAnswerGuard } from './AnswerGuard';
import { obj, str, type JsonRecord } from './json';
import { ToneButton } from './ToneCard';
import { Glyph, ModeGlyph } from '../composer/icons';
import { MenuSheet, type MenuRow } from '../composer/MenuSheet';
import { modeLook } from '../composer/OptionPills';
import { themedStyles, useTranscriptTheme } from '../transcript/theme';

export function ApprovalWhy({ why, dispatch }: { why: unknown; dispatch: RustChat['dispatch'] }) {
  const shown = obj(why as never);
  if (shown === null) return null;
  return <ApprovalWhyBody shown={shown} dispatch={dispatch} />;
}

function ApprovalWhyBody({ shown, dispatch }: { shown: JsonRecord; dispatch: RustChat['dispatch'] }) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const notice = obj(shown.notice);
  const line = useWasmMaskedText(str(shown, 'text'));
  const words = useWasmMaskedText(str(notice, 'text'));
  const stopLabel = str(shown, 'stopLabel');
  // A button that takes another's place under the finger waits a moment, as the answers do.
  const menu = Array.isArray(shown.stopMenu) ? (shown.stopMenu as MenuRow[]) : null;
  const guard = useAnswerGuard(JSON.stringify([shown.stopCommand ?? menu, notice !== null]), [stopLabel]);
  const [open, setOpen] = useState(false);
  const run = (holder: JsonRecord | null, key: string) =>
    guard.press(() => {
      const command = obj(holder?.[key]);
      if (command !== null) dispatch(command as never);
    });
  if (notice !== null) {
    return (
      <View style={styles.notice}>
        <Text style={styles.title}>{str(notice, 'title')}</Text>
        <Text style={styles.line}>{words}</Text>
        <View style={styles.buttons}>
          <ToneButton kind="secondary" label={str(notice, 'cancelLabel')} onPress={run(notice, 'cancelCommand')} />
          <ToneButton kind="secondary" label={str(notice, 'confirmLabel')} onPress={run(notice, 'confirmCommand')} />
        </View>
      </View>
    );
  }
  // The level's name in bold, unless Broadcast mode masked it away.
  const name = str(shown, 'levelName');
  const at = name.length > 0 ? line.indexOf(name) : -1;
  return (
    <View style={styles.column}>
      {line.length > 0 ? (
        <View style={styles.reason}>
          <View style={styles.glyph}>
            <ModeGlyph {...modeLook(str(shown, 'level'), P.light)} />
          </View>
          <Text style={[styles.line, styles.words]}>
            {at < 0 ? line : line.slice(0, at)}
            {at < 0 ? null : <Text style={styles.level}>{name}</Text>}
            {at < 0 ? null : line.slice(at + name.length)}
          </Text>
        </View>
      ) : null}
      {stopLabel.length > 0 ? (
        <View style={styles.buttons}>
          <ToneButton
            kind="secondary"
            label={stopLabel}
            onPress={menu !== null ? guard.press(() => setOpen(true)) : run(shown, 'stopCommand')}
            trailing={menu !== null ? <Glyph name="chevron-down" size={12} color={P.cardMuted} /> : undefined}
          />
        </View>
      ) : null}
      {menu !== null ? (
        <MenuSheet
          rows={open ? menu : null}
          title={stopLabel}
          onClose={() => setOpen(false)}
          onCommand={(command) => dispatch(command as never)}
        />
      ) : null}
    </View>
  );
}

const useStyles = themedStyles((P) => ({
  column: { gap: 8 },
  notice: { gap: 6, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: P.border },
  title: { color: P.foreground, fontSize: 14, fontWeight: '600' },
  line: { color: P.cardMuted, fontSize: 13, lineHeight: 18 },
  reason: { flexDirection: 'row', gap: 7 },
  glyph: { marginTop: 2 },
  words: { flex: 1 },
  level: { color: P.foreground, fontWeight: '600' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
}));
