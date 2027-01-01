/**
 * "One-year sign-in" on a Claude account's page: whether it takes over when the sign-in ends, which computers without
 * a screen may use it, pasting a token the user already has, and End it.
 *
 * CDXC:AgentProviders 2026-12-27 WHY: a new token is made on the computer, never here. Claude's approval page returns to
 * `localhost` on the computer that asked, so approving it in the phone's browser could never finish.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { Masked } from '../broadcast/Masked';
import { AppSwitch } from '../components/common/AppSwitch';
import { showDateTimePicker } from '../components/common/dialog/alert';
import PromptDialog from '../components/common/PromptDialog';
import { SwitchRow } from '../components/common/SwitchRow';
import { LongTokenCopy } from '../copy';
import { machineTargetFor } from '../screens/terminal-screen/session-lookups';
import { GhostexRadii, GhostexUiScale } from '../theme/palette';
import { useAppearance, type Appearance } from '../theme/useAppearance';

import type { ManagedAccount } from './client';
import { longToken, type LongToken, type LongTokenChange } from './longTokens';

/** Where Claude lists the tokens, each with a trash icon. */
const CLAUDE_TOKENS_URL = 'https://claude.ai/settings/claude-code';
/** A token lasts a year, so an older one has ended. */
const YEAR_MS = 364 * 86_400_000;
/** While an approval or a computer's answer is awaited. */
const WATCH_MS = 2_000;

export function LongTokenSection({
  machineId,
  computer,
  account,
  onToken,
}: {
  machineId: string;
  computer: string;
  account: ManagedAccount;
  /** The account's own one-year sign-in as it was last read; null without one, or when it could not be read. */
  onToken: (token: LongToken | null) => void;
}) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const [token, setToken] = useState<LongToken | null>(null);
  const [busy, setBusy] = useState(false);
  const [ending, setEnding] = useState(false);
  const [issue, setIssue] = useState<string | null>(null);
  const [pasting, setPasting] = useState(false);
  const [pasteIssue, setPasteIssue] = useState<string | null>(null);
  const [madeOn, setMadeOn] = useState<Date | null>(null);
  const live = useRef(true);
  const changing = useRef(false);
  const read = useRef(false);
  const report = useRef(onToken);
  useEffect(() => {
    report.current = onToken;
  });

  const run = useCallback(
    async (change: LongTokenChange) => {
      const machine = machineTargetFor(machineId);
      if (machine === null || changing.current) return;
      const isChange = change.operation !== 'longTokens';
      const isPaste = change.operation === 'longTokenPaste';
      if (isChange) {
        changing.current = true;
        setBusy(true);
        setIssue(null);
        setPasteIssue(null);
        setEnding(false);
      }
      const answer = await longToken(machine, account.id, change);
      if (isChange) changing.current = false;
      if (!live.current) return;
      if (isChange) setBusy(false);
      // A read that was under way when a change started would show the old choice again.
      else if (changing.current) return;
      if (answer.ok) {
        setToken(answer.token);
        read.current = true;
        report.current(answer.token);
        if (isPaste) setPasting(false);
      }
      // The dialog stays open with the reason and what was pasted.
      else if (isPaste) setPasteIssue(answer.message);
      // An older computer has no tokens: the section stays away.
      else if (isChange) setIssue(answer.message);
      else if (!read.current) report.current(null);
    },
    [machineId, account.id],
  );

  useEffect(() => {
    live.current = true;
    void run({ operation: 'longTokens' });
    return () => {
      live.current = false;
    };
  }, [run]);

  const pending = token !== null && (token.state === 'waiting' || token.computers.some((entry) => entry.pending));
  useEffect(() => {
    if (!pending) return undefined;
    const timer = setInterval(() => void run({ operation: 'longTokens' }), WATCH_MS);
    return () => clearInterval(timer);
  }, [pending, run]);

  if (account.longToken !== null && account.longToken.coverSince === '') {
    return (
      <>
        <Text style={styles.heading}>{LongTokenCopy.title}</Text>
        <View style={styles.card}>
          <Text style={styles.strong}>{LongTokenCopy.held(account.longToken.from)}</Text>
          <Text style={styles.paragraph}>{LongTokenCopy.heldDetail}</Text>
        </View>
      </>
    );
  }
  if (token === null || (token.state === 'none' && account.disabled)) return null;
  // An older Ghostex there has no use for a token without another computer.
  if (token.state === 'none' && token.nightCover === null && token.computers.length === 0) return null;

  const button = (text: string, onPress: () => void) => (
    <Pressable
      key={text}
      accessibilityRole="button"
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed && styles.pressed, busy && styles.dim]}
    >
      <Text style={styles.buttonLabel}>{text}</Text>
    </Pressable>
  );
  const openPaste = () => {
    setEnding(false);
    setMadeOn(null);
    setPasteIssue(null);
    setPasting(true);
  };
  const askMadeOn = () => {
    Keyboard.dismiss();
    const now = new Date();
    showDateTimePicker({
      title: LongTokenCopy.madeDayTitle,
      dayOnly: true,
      value: madeOn ?? now,
      min: new Date(now.getTime() - YEAR_MS),
      max: now,
      onSet: setMadeOn,
    });
  };
  const savePaste = (value: string) => {
    if (busy || value.trim() === '') return;
    const day = madeOn === null ? '' : localDay(madeOn);
    void run({ operation: 'longTokenPaste', id: account.id, token: value, madeOn: day });
  };
  const setNightCover = (allowed: boolean) => void run({ operation: 'longTokenNightCover', id: account.id, allowed });
  const shown = token.computers.filter((entry) => token.state === 'ready' || entry.removing);
  return (
    <>
      <Text style={styles.heading}>{LongTokenCopy.title}</Text>
      <View style={styles.card}>
        <Text style={styles.strong}>{ending ? LongTokenCopy.endTitle : LongTokenCopy.state(token)}</Text>
        <Text style={styles.paragraph}>{ending ? LongTokenCopy.endDetail : LongTokenCopy.detail(token, computer)}</Text>
        {token.state === 'waiting' ? (
          button(LongTokenCopy.cancel, () => void run({ operation: 'longTokenCancel', id: account.id }))
        ) : token.state !== 'ready' ? null : ending ? (
          <View style={styles.buttons}>
            {button(LongTokenCopy.openClaude, () => void Linking.openURL(CLAUDE_TOKENS_URL).catch(() => undefined))}
            {button(LongTokenCopy.cancel, () => setEnding(false))}
            {button(LongTokenCopy.end, () => void run({ operation: 'longTokenEnd', id: account.id }))}
          </View>
        ) : null}
        {token.state === 'ready' && token.nightCover !== null ? (
          <SwitchRow
            label={LongTokenCopy.nightCover}
            value={token.nightCover}
            onValueChange={setNightCover}
            disabled={busy}
            style={styles.row}
          >
            <View style={styles.rowText}>
              <Text style={styles.strong}>{LongTokenCopy.nightCover}</Text>
              <Text style={styles.paragraph}>{LongTokenCopy.nightCoverDetail}</Text>
            </View>
            <AppSwitch value={token.nightCover} onValueChange={setNightCover} disabled={busy} />
          </SwitchRow>
        ) : null}
        {shown.map((entry) => {
          const change = (allowed: boolean) =>
            void run({ operation: 'longTokenComputer', id: account.id, serverId: entry.serverId, allowed });
          return (
            <SwitchRow
              key={entry.serverId}
              label={entry.name}
              value={entry.allowed}
              onValueChange={change}
              disabled={busy}
              style={styles.row}
            >
              <View style={styles.rowText}>
                <Text style={styles.strong}>{entry.name}</Text>
                {entry.detail ? <Text style={styles.paragraph}>{entry.detail}</Text> : null}
              </View>
              <AppSwitch value={entry.allowed} onValueChange={change} disabled={busy} />
            </SwitchRow>
          );
        })}
        {ending ? null : (
          <View style={styles.buttons}>
            {button(token.state === 'ready' ? LongTokenCopy.pasteAnother : LongTokenCopy.paste, openPaste)}
            {token.state === 'ready' ? button(LongTokenCopy.askEnd, () => setEnding(true)) : null}
          </View>
        )}
        {issue ? (
          <Text style={styles.paragraph}>
            <Masked text={issue} />
          </Text>
        ) : null}
      </View>
      <PromptDialog
        visible={pasting}
        title={LongTokenCopy.pasteTitle}
        body={LongTokenCopy.pasteBody}
        placeholder={LongTokenCopy.pastePlaceholder}
        secureTextEntry
        extra={
          <View style={styles.madeDay}>
            {button(madeOn === null ? LongTokenCopy.madeDay : LongTokenCopy.madeOn(madeOn), askMadeOn)}
            <Text style={styles.paragraph}>{LongTokenCopy.madeDayHint}</Text>
          </View>
        }
        error={pasteIssue}
        confirmLabel={busy ? LongTokenCopy.checking : LongTokenCopy.save}
        onSubmit={savePaste}
        onCancel={() => setPasting(false)}
      />
    </>
  );
}

/** "2026-05-03" as this phone's calendar has it. */
function localDay(day: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
}

const createStyles = (appearance: Appearance) =>
  StyleSheet.create({
    heading: { color: appearance.muted, fontSize: 12, fontWeight: '600', paddingLeft: 4, marginTop: 4 },
    card: { gap: 10, padding: 12, borderRadius: GhostexUiScale.chat, backgroundColor: appearance.panel },
    strong: { color: appearance.foreground, fontSize: 14, fontWeight: '600' },
    paragraph: { color: appearance.muted, fontSize: 13, lineHeight: 18 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
    rowText: { flex: 1, gap: 2 },
    madeDay: { gap: 6, marginTop: 10 },
    buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    button: {
      alignSelf: 'flex-start',
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: GhostexRadii.control,
      backgroundColor: appearance.neutralFill,
    },
    pressed: { backgroundColor: appearance.neutralFillPressed },
    dim: { opacity: 0.45 },
    buttonLabel: { color: appearance.foreground, fontSize: 13, fontWeight: '600' },
  });
