/**
 * Whether a computer has Tool call lines switched on: the built-in extension on its Settings > Extensions
 * (`chatToolCallLines`, off by default), which its session summary names in `builtInFeatures` (id `toolCallLines`) only
 * while it is on. A chat draws its tool calls the way the computer it runs on does.
 *
 * CDXC:SessionChat 2026-12-30 DECISION:
 * User, of a tool call line on the phone beside the same chat on the computer: "Why is this tool calls thing different
 * between phone and pc?" The phone had a switch of its own, so the two could disagree. The phone now follows the
 * computer and has no row for it in its Settings, like Chat Status Line (`statusLineSwitch.ts`); a computer too old to
 * list it counts as off.
 * SEE-ALSO: packages/settings-catalog/src/data/official_extensions.rs (`toolCallLines`), gx-chat-core
 * `transcript/tool_card.rs`, server/src/ghostex_cli/sessions/mobile_summary.rs.
 */

import { useInventoryStore } from '../inventory/store';

/** Tool call lines' built-in extension id, as the computer lists it. */
export const TOOL_CALL_LINES_FEATURE = 'toolCallLines';

type Inventories = ReturnType<typeof useInventoryStore.getState>['inventoriesByMachineId'];

function onIn(inventories: Inventories, machineId: string): boolean {
  return inventories[machineId]?.summary?.builtInFeatures?.includes(TOOL_CALL_LINES_FEATURE) === true;
}

/** Whether Tool call lines is on for computer `machineId`, from the summary the phone holds now (none yet: off). */
export function toolCallLinesOnFor(machineId: string): boolean {
  return onIn(useInventoryStore.getState().inventoriesByMachineId, machineId);
}

/** `toolCallLinesOnFor` for a view, which follows the switch. */
export function useToolCallLinesOn(machineId: string | null | undefined): boolean {
  return useInventoryStore((state) =>
    machineId === null || machineId === undefined ? false : onIn(state.inventoriesByMachineId, machineId),
  );
}

/** Calls `onChange` with the new answer each time computer `machineId`'s switch flips. */
export function subscribeToolCallLines(machineId: string, onChange: (on: boolean) => void): () => void {
  let on = toolCallLinesOnFor(machineId);
  return useInventoryStore.subscribe((state) => {
    const next = onIn(state.inventoriesByMachineId, machineId);
    if (next === on) return;
    on = next;
    onChange(next);
  });
}
