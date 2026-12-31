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
/** How long other post-pairing prompts wait for a newly paired computer's first handshake. The sheet itself waits on. */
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
  /** Sessions is in front, with no other sheet, overlay or question open. */
  canPresent: boolean;
  /** The sheet opened or closed, so another one-time sheet waits its turn. */
  onOpenChange: (open: boolean) => void;
  /** Later prompts may show: the just-paired computer finished this sheet, does not need it, or does not answer yet. */
  onSettled?: (machineId: string) => void;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const pairedId = useJustPairedStore((state) => state.levelMachineId);
  const [shown, setShown] = useState<string | null>(null);
  const targetId = shown ?? pairedId;
  const machine = useMachinesStore((state) => state.machines.find((entry) => entry.id === targetId) ?? null);
  const label = usePermissionLabels();
  const [checkedId, setCheckedId] = useState<string>();
  const computer = machine === null ? '' : label(machine, false, checkedId);
  const [level, setLevel] = useState<PermissionLevel>('ask-risky');
  const [setsFolderTrust, setSetsFolderTrust] = useState(false);
  const [folderTrustStaysOff, setFolderTrustStaysOff] = useState(false);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [handshakes, setHandshakes] = useState(0);
  const checked = useRef<Set<string>>(new Set());
  /** The computer has its level, was asked, or can have none: nothing is left to ask it. */
  const finish = useCallback(
    (machineId: string) => {
      useJustPairedStore.getState().clearLevel(machineId);
      onSettled?.(machineId);
    },
    [onSettled],
  );

  // If the computer currently shown was removed from saved computers, close cleanly and release `levelSheetOpen`.
  useEffect(() => {
    if (shown === null || machine !== null) return;
    const removedId = shown;
    setShown(null);
    setNoticeOpen(false);
    onOpenChange(false);
    finish(removedId);
  }, [finish, machine, onOpenChange, shown]);

  // Bound how long other post-pairing prompts wait for an unreachable or slow computer's first handshake. The time
  // counts only while the sheet could open, so a question answered slowly does not use it up.
  useEffect(() => {
    if (!canPresent || pairedId === null || shown === pairedId) return undefined;
    if (machine === null || machine.id !== pairedId) return undefined;
    if (isDemoMachine(machine)) {
      finish(pairedId);
      return undefined;
    }
    const timer = setTimeout(() => onSettled?.(pairedId), PRE_HANDSHAKE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [canPresent, finish, machine, onSettled, pairedId, shown]);

  useEffect(
    () =>
      onChatLinkHandshake((connected, capabilities) => {
        if (connected.id !== pairedId) return;
        if (capabilities.includes(PERMISSION_LEVELS_CAPABILITY)) setHandshakes((n) => n + 1);
        else finish(pairedId);
      }),
    [finish, pairedId],
  );

  useEffect(() => {
    if (!canPresent || machine === null || isDemoMachine(machine) || checked.current.has(machine.id)) return undefined;
    const caps = chatMachineLink(machine).capabilities();
    if (caps === null) return undefined;
    if (!caps.includes(PERMISSION_LEVELS_CAPABILITY)) {
      finish(machine.id);
      return undefined;
    }
    let live = true;
    let settled = false;
    const machineId = machine.id;
    checked.current.add(machineId);
    void (async () => {
      const asked = await readAsked();
      if (!live) return;
      if (asked[machineId] === true) {
        settled = true;
        finish(machineId);
        return;
      }
      const reading = await readPermissionLevel(machine);
      if (!live) return;
      if (reading.kind !== 'values') {
        // Unreachable for now: try again on the next handshake, and unblock other prompts meanwhile.
        checked.current.delete(machineId);
        onSettled?.(machineId);
        return;
      }
      settled = true;
      if (!reading.noLevel) {
        await markAsked(machineId);
        finish(machineId);
        return;
      }
      setCheckedId(reading.serverId);
      setNoticeOpen(false);
      setLevel('ask-risky');
      setSetsFolderTrust(reading.setsFolderTrust);
      setFolderTrustStaysOff(reading.folderTrustStaysOff);
      setShown(machineId);
      onOpenChange(true);
    })();
    return () => {
      live = false;
      // Cut off half-way, such as by a question that opened: the next run checks again.
      if (!settled) checked.current.delete(machineId);
    };
  }, [canPresent, finish, handshakes, machine, onOpenChange, onSettled]);

  const close = useCallback(() => {
    if (shown === null || busy) return;
    const closingId = shown;
    void markAsked(closingId);
    setShown(null);
    setNoticeOpen(false);
    onOpenChange(false);
    finish(closingId);
  }, [busy, finish, onOpenChange, shown]);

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
          setsFolderTrust,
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
        finish(savingId);
        onSaved(`${PermissionsCopy.levels[picked].label} on ${computer}.`);
      } catch (thrown) {
        // Face ID or the fingerprint was cancelled: the sheet stays so another level can be picked.
        onError(thrown instanceof Error ? thrown.message : String(thrown));
      } finally {
        setBusy(false);
      }
    },
    [checkedId, computer, finish, machine, onError, onOpenChange, onSaved, setsFolderTrust, shown],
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
          <LevelChoices
            level={level}
            disabled={busy}
            onPick={setLevel}
            folderTrustOffOn={folderTrustStaysOff ? computer : null}
          />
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
