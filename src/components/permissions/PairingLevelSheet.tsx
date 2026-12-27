/**
 * The one-time level sheet after pairing a computer that has no permission level yet: the three levels with
 * Ask for risky things picked, Continue saves it. A computer that already has a level shows nothing (zero extra
 * steps), and so does one whose Ghostex has no levels (`permissionLevels`). settings/permissionLevel.ts has the
 * user's decision.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { chatMachineLink, onChatLinkHandshake } from '../../chat/rust/machine-link';
import { PermissionsCopy } from '../../copy/permissions';
import { isDemoMachine } from '../../demo/identity';
import { useJustPairedStore } from '../../machines/justPaired';
import { useMachinesStore } from '../../machines/store';
import {
  PERMISSION_LEVELS_CAPABILITY,
  readPermissionLevel,
  savePermissionLevel,
  type PermissionLevel,
} from '../../settings/permissionLevel';
import { useAppearance, type Appearance } from '../../theme/useAppearance';
import BottomSheet from '../common/BottomSheet';
import { LevelChoices, SkipNoticeSheet } from './LevelChoices';
import { usePermissionLabels } from './usePermissionLabels';

const ASKED_STORAGE_KEY = 'ghostex.permissionLevelAsked.v1';
/** How long other post-pairing prompts wait for a newly paired computer's first handshake before moving on. */
const PRE_HANDSHAKE_WAIT_MS = 4_000;

async function readAsked(): Promise<Record<string, boolean>> {
  try {
    const raw = await AsyncStorage.getItem(ASKED_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed))
      return parsed as Record<string, boolean>;
  } catch {
    // A broken record reads as not asked.
  }
  return {};
}

async function markAsked(machineId: string): Promise<void> {
  try {
    const asked = await readAsked();
    asked[machineId] = true;
    await AsyncStorage.setItem(ASKED_STORAGE_KEY, JSON.stringify(asked));
  } catch {
    // Best effort: at worst the sheet asks once more.
  }
}

export function PairingLevelSheet({
  canPresent,
  onOpenChange,
  onSettled,
  onSaved,
  onError,
}: {
  /** No other sheet or overlay is open. */
  canPresent: boolean;
  /** The sheet opened or closed, so another one-time sheet waits its turn. */
  onOpenChange: (open: boolean) => void;
  /** The just-paired computer has either finished this sheet or does not need it (so later prompts may show). */
  onSettled?: (machineId: string) => void;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const pairedId = useJustPairedStore((state) => state.machineId);
  const [shown, setShown] = useState<string | null>(null);
  // Keep looking up the shown computer even after `JustPairedLine`'s 12 s timer clears `justPaired`.
  const targetId = shown ?? pairedId;
  const machine = useMachinesStore((state) => state.machines.find((entry) => entry.id === targetId) ?? null);
  const label = usePermissionLabels();
  const [checkedId, setCheckedId] = useState<string>();
  const computer = machine === null ? '' : label(machine, false, checkedId);
  const [level, setLevel] = useState<PermissionLevel>('ask-risky');
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [handshakes, setHandshakes] = useState(0);
  const checked = useRef<Set<string>>(new Set());

  // If the computer currently shown was removed from saved computers, close cleanly and release `levelSheetOpen`.
  useEffect(() => {
    if (shown === null || machine !== null) return;
    const removedId = shown;
    setShown(null);
    setNoticeOpen(false);
    onOpenChange(false);
    onSettled?.(removedId);
  }, [machine, onOpenChange, onSettled, shown]);

  // Bound how long other post-pairing prompts wait for an unreachable or slow computer's first handshake.
  useEffect(() => {
    if (pairedId === null || shown === pairedId || machine === null || machine.id !== pairedId) return undefined;
    if (isDemoMachine(machine)) {
      onSettled?.(pairedId);
      return undefined;
    }
    const timer = setTimeout(() => onSettled?.(pairedId), PRE_HANDSHAKE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [machine, onSettled, pairedId, shown]);

  useEffect(
    () =>
      onChatLinkHandshake((connected, capabilities) => {
        if (connected.id !== pairedId) return;
        if (capabilities.includes(PERMISSION_LEVELS_CAPABILITY)) setHandshakes((n) => n + 1);
        else onSettled?.(pairedId);
      }),
    [onSettled, pairedId],
  );

  useEffect(() => {
    if (!canPresent || machine === null || isDemoMachine(machine) || checked.current.has(machine.id)) return undefined;
    const caps = chatMachineLink(machine).capabilities();
    if (caps === null) return undefined;
    if (!caps.includes(PERMISSION_LEVELS_CAPABILITY)) {
      onSettled?.(machine.id);
      return undefined;
    }
    let live = true;
    const machineId = machine.id;
    checked.current.add(machineId);
    void (async () => {
      const asked = await readAsked();
      if (!live) {
        checked.current.delete(machineId);
        return;
      }
      if (asked[machineId] === true) {
        onSettled?.(machineId);
        return;
      }
      const reading = await readPermissionLevel(machine);
      if (!live) {
        checked.current.delete(machineId);
        return;
      }
      if (reading.kind !== 'values') {
        // Unreachable for now: try again on the next handshake, and unblock other prompts meanwhile.
        checked.current.delete(machineId);
        onSettled?.(machineId);
        return;
      }
      if (!reading.noLevel) {
        await markAsked(machineId);
        onSettled?.(machineId);
        return;
      }
      setCheckedId(reading.serverId);
      setNoticeOpen(false);
      setLevel('ask-risky');
      setShown(machineId);
      onOpenChange(true);
    })();
    return () => {
      live = false;
    };
  }, [canPresent, handshakes, machine, onOpenChange, onSettled]);

  const close = useCallback(() => {
    if (shown === null || busy) return;
    const closingId = shown;
    void markAsked(closingId);
    setShown(null);
    setNoticeOpen(false);
    onOpenChange(false);
    onSettled?.(closingId);
  }, [busy, onOpenChange, onSettled, shown]);

  const save = useCallback(
    async (picked: PermissionLevel) => {
      if (machine === null || machine.id !== shown) return;
      const savingId = shown;
      setBusy(true);
      try {
        const refused = await savePermissionLevel(
          machine,
          picked,
          `${PermissionsCopy.notice.reason} (${computer})`,
          checkedId,
        );
        if (refused !== null) {
          onError(refused);
          return;
        }
        await markAsked(savingId);
        setShown(null);
        setNoticeOpen(false);
        onOpenChange(false);
        onSettled?.(savingId);
        onSaved(`${PermissionsCopy.levels[picked].label} on ${computer}.`);
      } catch (thrown) {
        // Face ID or the fingerprint was cancelled: the sheet stays so another level can be picked.
        onError(thrown instanceof Error ? thrown.message : String(thrown));
      } finally {
        setBusy(false);
      }
    },
    [checkedId, computer, machine, onError, onOpenChange, onSaved, onSettled, shown],
  );

  const proceed = () => {
    if (level === 'skip-permissions') setNoticeOpen(true);
    else void save(level);
  };

  const visible = shown !== null && machine !== null && machine.id === shown;
  return (
    <>
      <BottomSheet visible={visible && !noticeOpen} onClose={close}>
        <View style={styles.wrap} testID="pairing-level-sheet">
          <Text style={styles.title}>{PermissionsCopy.sheet.title(computer)}</Text>
          <Text style={styles.body}>{PermissionsCopy.sheet.body}</Text>
          <LevelChoices level={level} disabled={busy} onPick={setLevel} />
          <Text style={styles.body}>{PermissionsCopy.footer}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ busy }}
            disabled={busy}
            onPress={proceed}
            style={({ pressed }) => [styles.button, pressed && styles.buttonPressed, busy && styles.busy]}
          >
            <Text style={styles.buttonLabel}>{busy ? PermissionsCopy.saving : PermissionsCopy.sheet.continue}</Text>
          </Pressable>
        </View>
      </BottomSheet>
      <SkipNoticeSheet
        computer={computer}
        visible={visible && noticeOpen}
        busy={busy}
        onCancel={() => setNoticeOpen(false)}
        onConfirm={() => void save('skip-permissions')}
      />
    </>
  );
}

const createStyles = (appearance: Appearance) =>
  StyleSheet.create({
    wrap: { gap: 12, paddingTop: 2 },
    title: { fontSize: 16.5, fontWeight: '600', color: appearance.foreground },
    body: { fontSize: 13, lineHeight: 18.5, color: appearance.muted },
    button: {
      height: 42,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: appearance.border,
      backgroundColor: appearance.neutralFill,
    },
    buttonPressed: { backgroundColor: appearance.neutralFillPressed },
    busy: { opacity: 0.5 },
    buttonLabel: { fontSize: 14, fontWeight: '600', color: appearance.foreground },
  });
