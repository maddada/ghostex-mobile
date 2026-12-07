/**
 * The computer Settings › Permissions and its Allowed folders page change: the one picked at the top of
 * Settings › Permissions, else the selected computer, else the first.
 */

import { useMemo } from 'react';
import { create } from 'zustand';

import { isDemoMachine } from '../../demo/identity';
import { isMachineEnabled, useMachinesStore, type MachineRecord } from '../../machines/store';

const usePickedComputer = create<{ machineId: string | null; pick: (machineId: string) => void }>((set) => ({
  machineId: null,
  pick: (machineId) => set({ machineId }),
}));

export function usePermissionsComputer(): {
  machine: MachineRecord | null;
  machines: MachineRecord[];
  pick: (machineId: string) => void;
} {
  const all = useMachinesStore((state) => state.machines);
  const selectedId = useMachinesStore((state) => state.selectedMachineId);
  const pickedId = usePickedComputer((state) => state.machineId);
  const pick = usePickedComputer((state) => state.pick);
  return useMemo(() => {
    const machines = all.filter((entry) => isMachineEnabled(entry) && !isDemoMachine(entry));
    const machine =
      machines.find((entry) => entry.id === pickedId) ??
      machines.find((entry) => entry.id === selectedId) ??
      machines[0] ??
      null;
    return { machine, machines, pick };
  }, [all, pickedId, selectedId, pick]);
}
