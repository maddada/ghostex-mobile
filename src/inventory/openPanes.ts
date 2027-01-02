/**
 * Which chats are open as panes in Ghostex Flow on one of the user's computers, for the small dot at a row's left
 * (components/sessions/OpenDot.tsx). Each computer's list names what its own app has open (`openPanes`), chats of other
 * computers too, so every list is asked. An older computer sends none.
 *
 * SEE-ALSO: apps/desktop/src/app/native_sidebar/open_in_flow.rs, CDXC:Mobile 2027-01-02 in server/src/client_presence.rs.
 */

import type { MachineInventory } from './store';
import { useInventoryStore } from './store';

type Inventories = Record<string, MachineInventory>;

export type OpenRows = {
  /** The chats with a pane, as `<machineId>:<sessionId>`. */
  rows: ReadonlySet<string>;
  /** The coordinators above them, which stand in for them while folded. */
  above: ReadonlySet<string>;
  /** The projects they are in, as `<machineId>:<projectId>`. */
  projects: ReadonlySet<string>;
};

const NONE: OpenRows = { rows: new Set(), above: new Set(), projects: new Set() };

export function openRowsOf(inventories: Inventories): OpenRows {
  const lists = Object.values(inventories);
  const open = new Set(lists.flatMap((inventory) => inventory.summary?.openPanes ?? []));
  if (open.size === 0) return NONE;
  const rows = new Set<string>();
  const above = new Set<string>();
  const projects = new Set<string>();
  for (const [machineId, { summary }] of Object.entries(inventories)) {
    const sessions = summary?.sessions ?? [];
    const here = sessions.filter((session) => session.globalRef.length > 0 && open.has(session.globalRef));
    if (here.length === 0) continue;
    const byId = new Map(sessions.map((session) => [session.sessionId, session]));
    for (const session of here) {
      rows.add(`${machineId}:${session.sessionId}`);
      projects.add(`${machineId}:${session.projectId}`);
      let parent = session.coordinatorSessionId;
      while (parent.length > 0 && !above.has(`${machineId}:${parent}`)) {
        above.add(`${machineId}:${parent}`);
        parent = byId.get(parent)?.coordinatorSessionId ?? '';
      }
    }
  }
  return { rows, above, projects };
}

let last: { inventories: Inventories; open: OpenRows } | null = null;

/** Worked out once per change of the lists, however many rows ask. */
function openRows(inventories: Inventories): OpenRows {
  if (last?.inventories !== inventories) last = { inventories, open: openRowsOf(inventories) };
  return last.open;
}

/** Whether this row's chat has a pane, or one below it that it hides while folded. */
export function useRowOpen(machineId: string | undefined, sessionId: string, folded: boolean): boolean {
  return useInventoryStore((state) => {
    const open = openRows(state.inventoriesByMachineId);
    const key = `${machineId}:${sessionId}`;
    return open.rows.has(key) || (folded && open.above.has(key));
  });
}

/** Whether a folded project hides a chat that has a pane, in any of its copies. */
export function useProjectHidesOpen(
  collapsed: boolean,
  copies: readonly { machineId: string; projectId: string }[],
): boolean {
  return useInventoryStore((state) => {
    if (!collapsed) return false;
    const { projects } = openRows(state.inventoriesByMachineId);
    return copies.some((copy) => projects.has(`${copy.machineId}:${copy.projectId}`));
  });
}
