/**
 * Whether the chat composer shows a coordinator's Control panel button for a computer, which its session summary names
 * in `builtInFeatures` (id `coordinatorControlPanel`).
 *
 * CDXC:Coordinators 2027-01-02 DECISION: User (Q4276, "At once, with the new Settings"): everybody has the Control
 * panel, with the rows of Settings › Coordinators in it. Supersedes the decision of 2026-12-30 that it is a Beta
 * extension, off by default: a computer from this day on always names it, and one from before still goes by the switch
 * it has (Settings > Extensions > Beta), so its panel, which can't show those rows, stays as its user left it.
 * SEE-ALSO: server/src/ghostex_cli/sessions/mobile_summary.rs (who names it).
 */

import { useInventoryStore } from '../inventory/store';

/** The id the computer lists it under. */
export const COORDINATOR_CONTROL_PANEL_FEATURE = 'coordinatorControlPanel';

/** Whether the computer with this session `summary` has it (none yet: not). */
export function coordinatorControlPanelOnIn(
  summary: { builtInFeatures?: readonly string[] } | null | undefined,
): boolean {
  return summary?.builtInFeatures?.includes(COORDINATOR_CONTROL_PANEL_FEATURE) === true;
}

/** `coordinatorControlPanelOnIn` as a hook for computer `machineId`, so the composer follows it live. */
export function useCoordinatorControlPanelOn(machineId: string | null | undefined): boolean {
  return useInventoryStore((state) =>
    machineId === null || machineId === undefined
      ? false
      : coordinatorControlPanelOnIn(state.inventoriesByMachineId[machineId]?.summary),
  );
}
