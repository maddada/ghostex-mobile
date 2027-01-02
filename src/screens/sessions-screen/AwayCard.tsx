/**
 * The card about a computer that can't be reached: how old what the page shows is, and Try again. The menu of a dim chat
 * opens it (SessionMenuComputer.tsx), and the line that says the phone has no internet. It closes by itself once that
 * computer answers, while its chats light up behind it.
 */

import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import BottomSheet from '../../components/common/BottomSheet';
import { useSheetMount } from '../../components/common/useSheetMount';
import { useAwayCardStore } from '../../components/sessions/AwayMark';
import { agoText, failureTitle, machineShortName } from '../../components/sessions/machineNotice';
import { SpinningLoader } from '../../components/sessions/SpinningLoader';
import { MachineNoticeCopy } from '../../copy';
import type { FailureReasonCode } from '../../inventory/client';
import { useInventoryStore } from '../../inventory/store';
import { useAwayComputersStore } from '../../machines/awayComputers';
import { useMachinesStore } from '../../machines/store';
import type { SidebarAppearance } from '../../theme/sidebarAppearance';
import { useNoticeClock } from './MachineNotice';

/** A try says so at least this long, so a refusal that comes back at once still shows that it was tried. */
const TRYING_AT_LEAST_MS = 1_000;

/** The computer answered, but its Ghostex did not: it is not asleep. */
const ANSWERED: readonly FailureReasonCode[] = [
  'ghostexNotAnswering',
  'channelsBusy',
  'authFailed',
  'hostKeyChanged',
  'ghostexMissing',
];

export function AwayCard({
  appearance,
  onCheck,
}: {
  appearance: SidebarAppearance;
  /** Opens the Connections sheet: the full reason, the fix and the logs. */
  onCheck: () => void;
}) {
  const machineId = useAwayCardStore((state) => state.machineId);
  const { mounted, done } = useSheetMount(machineId !== null);
  return mounted ? (
    <AwayCardBody machineId={machineId} appearance={appearance} onCheck={onCheck} onClosed={done} />
  ) : null;
}

function AwayCardBody({
  machineId,
  appearance,
  onCheck,
  onClosed,
}: {
  machineId: string | null;
  appearance: SidebarAppearance;
  onCheck: () => void;
  onClosed: () => void;
}) {
  const since = useAwayComputersStore((state) => (machineId === null ? undefined : state.away[machineId]));
  const phoneOffline = useAwayComputersStore((state) => state.phoneOffline);
  const machine = useMachinesStore((state) => state.machines.find((entry) => entry.id === machineId));
  const failure = useInventoryStore((state) =>
    machineId === null ? null : (state.inventoriesByMachineId[machineId]?.lastErrorCode ?? null),
  );
  const retryMachine = useInventoryStore((state) => state.retryMachine);
  const open = machineId !== null && since !== undefined && machine !== undefined;
  const now = useNoticeClock(open);
  const [trying, setTrying] = useState(false);
  const latest = useRef(machineId);
  latest.current = machineId;
  const everOpened = useRef(open);
  if (open) everOpened.current = true;
  const close = (): void => useAwayCardStore.setState({ machineId: null });
  useEffect(() => {
    if (!open) {
      close();
      setTrying(false);
    }
    if (machineId === null && !everOpened.current) onClosed();
  }, [open, machineId, onClosed]);

  const retry = (): void => {
    if (machineId === null) return;
    setTrying(true);
    // With no internet on the phone every computer waits for the same thing.
    const ids = phoneOffline ? Object.keys(useAwayComputersStore.getState().away) : [machineId];
    void Promise.all([
      ...ids.map((id) => retryMachine(id)),
      new Promise((resolve) => setTimeout(resolve, TRYING_AT_LEAST_MS)),
    ]).finally(() => {
      if (latest.current === machineId) setTrying(false);
    });
  };

  const ago = since === undefined ? '' : agoText(since, now);
  return (
    <BottomSheet visible={open} onClose={close} onClosed={onClosed}>
      <View style={styles.card}>
        <Text accessibilityRole="header" style={[styles.title, { color: appearance.foreground }]}>
          {phoneOffline
            ? MachineNoticeCopy.phoneOffline
            : machine === undefined
              ? ''
              : failureTitle(failure ?? 'unknown', machineShortName(machine))}
        </Text>
        <Text style={[styles.body, { color: appearance.muted }]}>
          {phoneOffline || (failure !== null && ANSWERED.includes(failure))
            ? MachineNoticeCopy.lastSeen(ago)
            : MachineNoticeCopy.lastSeenMaybeAsleep(ago)}
        </Text>
        <Text style={[styles.body, { color: appearance.muted }]}>
          {phoneOffline ? MachineNoticeCopy.safeUntilOnline : MachineNoticeCopy.safeUntilBack}
        </Text>
        <View style={styles.actions}>
          {phoneOffline ? null : (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                close();
                onCheck();
              }}
              style={styles.button}
            >
              <Text style={[styles.label, { color: appearance.muted }]}>{MachineNoticeCopy.whatToCheck}</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ busy: trying }}
            disabled={trying}
            onPress={retry}
            style={[styles.button, { backgroundColor: appearance.foreground }]}
          >
            {trying ? <SpinningLoader color={appearance.background} size={15} /> : null}
            <Text style={[styles.label, styles.main, { color: appearance.background }]}>
              {trying ? MachineNoticeCopy.trying : MachineNoticeCopy.tryAgain}
            </Text>
          </Pressable>
        </View>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  card: { gap: 8, paddingTop: 2 },
  title: { fontSize: 17, lineHeight: 23, fontWeight: '600' },
  body: { fontSize: 15, lineHeight: 21 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginTop: 8 },
  button: {
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: 12,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { fontSize: 15, lineHeight: 21 },
  main: { fontWeight: '600' },
});
