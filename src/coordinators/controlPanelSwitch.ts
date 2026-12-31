/**
 * Whether a computer has its Coordinator control panel UI switched on: the Beta built-in extension
 * on Settings > Extensions > Beta (`coordinatorControlPanelEnabled`, off by default), which its
 * session summary names in `builtInFeatures` (id `coordinatorControlPanel`) only while it is on.
 * While it is off, or the computer is too old to list it, the phone hides the Control panel button
 * in the chat composer while all coordinator runtime behavior, saved overrides, and CLI commands
 * keep running identically.
 *
 * CDXC:Coordinators 2026-12-30 DECISION:
 * User: "hide the button that shows the ui to work on the coordinator in the ui under experimental
 * (keep eveyrthing running the same just hide the ability to edit this please cuz i don't think we
 * really need it for 99% of people and it's very rough ui still".
 * Read from `builtInFeatures`, not `builtInFeaturesOff`, like Beads (`beads/featureSwitch.ts`) and
 * Chat Status Line (`chat/statusLineSwitch.ts`): off by default, and a computer whose gxserver
 * predates the switch leaves it out and counts as off.
 * SEE-ALSO: packages/settings-catalog/src/data/official_extensions.rs (`coordinatorControlPanel`),
 * apps/desktop/src/app/native_chat/first_message_card.rs (`control_panel_ui_enabled`),
 * server/src/ghostex_cli/sessions/mobile_summary.rs.
 */

import { useInventoryStore } from '../inventory/store';

/** The Coordinator control panel built-in extension id, as the computer lists it. */
export const COORDINATOR_CONTROL_PANEL_FEATURE = 'coordinatorControlPanel';

/** Whether the Coordinator control panel UI is on for a computer whose session summary is `summary` (none yet: off). */
export function coordinatorControlPanelOnIn(
  summary: { builtInFeatures?: readonly string[] } | null | undefined,
): boolean {
  return summary?.builtInFeatures?.includes(COORDINATOR_CONTROL_PANEL_FEATURE) === true;
}

/** `coordinatorControlPanelOnIn` as a hook for computer `machineId`, so the composer follows the switch live. */
export function useCoordinatorControlPanelOn(machineId: string | null | undefined): boolean {
  return useInventoryStore((state) =>
    machineId === null || machineId === undefined
      ? false
      : coordinatorControlPanelOnIn(state.inventoriesByMachineId[machineId]?.summary),
  );
}
