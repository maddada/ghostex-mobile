/**
 * Pairing ends in the sessions list (the user's pick on the pairing page, Q2189): the computer just added is
 * remembered here so Sessions can say "Connected to <computer>" on top once it answers, and the screen that saved it
 * opens Sessions once that route exists (it is registered on the render after the first computer is saved, App.tsx).
 *
 * CDXC:RemotePairing 2026-12-06 DECISION: the user approved (Q6 `phone_ready_chat`) that pairing a new computer ends
 * in a ready Native Chat instead of stopping on the list. Sessions still opens first (its "Connected to" line
 * stays as Q2189 chose); `landing` then asks it to open that computer's newest
 * running chat, or an empty chat draft on it, once its list arrives (sessions-screen/use-pairing-landing.ts). With no
 * project to start in, or when nothing arrives in time, the person stays on Sessions. Re-pairing a computer the phone
 * already had keeps landing on Sessions.
 */

import { useCallback, useEffect, useState } from 'react';
import { create } from 'zustand';

import { useMachinesStore } from './store';

/** A request for Sessions to open a ready chat on a newly paired computer, and when it was made. */
export type PairingLanding = { machineId: string; at: number };

type JustPairedState = {
  /** The computer the "Connected to" line names; the line clears it after a few seconds. */
  machineId: string | null;
  /**
   * The computer whose permission level still has to be asked, or found to be there already (PairingLevelSheet.tsx).
   *
   * CDXC:RemotePairing 2026-12-29 WHY: the sheet read `machineId`, so another question left open for more than the
   * line's 12 seconds (settings sync, notifications) cleared the computer and the level was never asked.
   */
  levelMachineId: string | null;
  landing: PairingLanding | null;
  mark: (machineId: string) => void;
  clear: () => void;
  clearLevel: (machineId: string) => void;
  requestLanding: (machineId: string) => void;
  clearLanding: () => void;
};

export const useJustPairedStore = create<JustPairedState>((set) => ({
  machineId: null,
  levelMachineId: null,
  landing: null,
  mark: (machineId) => set({ machineId, levelMachineId: machineId }),
  clear: () => set({ machineId: null }),
  clearLevel: (machineId) => set((state) => (state.levelMachineId === machineId ? { levelMachineId: null } : state)),
  requestLanding: (machineId) => set({ landing: { machineId, at: Date.now() } }),
  clearLanding: () => set({ landing: null }),
}));

type ResetsToSessions = { reset: (state: { index: number; routes: { name: 'Sessions' }[] }) => void };

/**
 * `open(machineId)`: select the new computer and land on Sessions, its first line saying it is connected; with
 * `landInChat`, Sessions then opens a ready chat on it.
 */
export function useOpenSessionsAfterPairing(
  navigation: ResetsToSessions,
  options: { landInChat: boolean } = { landInChat: true },
): (machineId: string) => void {
  const { landInChat } = options;
  const hasMachines = useMachinesStore((state) => state.machines.length > 0);
  const [opened, setOpened] = useState<string | null>(null);
  useEffect(() => {
    if (opened !== null && hasMachines) navigation.reset({ index: 0, routes: [{ name: 'Sessions' }] });
  }, [opened, hasMachines, navigation]);
  return useCallback(
    (machineId: string) => {
      useMachinesStore.getState().selectMachine(machineId);
      useJustPairedStore.getState().mark(machineId);
      if (landInChat) useJustPairedStore.getState().requestLanding(machineId);
      setOpened(machineId);
    },
    [landInChat],
  );
}
