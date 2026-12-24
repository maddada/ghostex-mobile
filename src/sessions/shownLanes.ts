/**
 * The list by lanes as the Sessions screen has it (contract/flowLanes.ts), for an open chat's pill, which names the
 * chat's lane, and the lane's details. Empty while the list is Classic's.
 */

import { useMemo } from 'react';
import { create } from 'zustand';

import type { MergedComputers } from '../contract/mergedComputers';
import type { FlowLaneOfProject, GhostexSession } from '../contract/mobileSummary';
import type { MachineRecord } from '../machines/store';

export type ShownLanes = {
  list: MergedComputers;
  /** The computer whose lanes they are, which changes them. */
  computer: MachineRecord;
  /** Opens a chat as a tap on its row does. */
  open: (machineId: string, session: GhostexSession) => void;
};

export const useShownLanes = create<{ shown: ShownLanes | null }>(() => ({ shown: null }));

export type ChatLane = {
  shown: ShownLanes;
  /** The chat as its own computer lists it; null until the list has it. */
  session: GhostexSession | null;
  /** Null for a chat without a lane. */
  lane: FlowLaneOfProject | null;
};

/** Where a chat is in the list by lanes, or null while the list is Classic's. */
export function useLaneOfChat(machineId: string | undefined, sessionId: string | undefined): ChatLane | null {
  const shown = useShownLanes((state) => state.shown);
  return useMemo(() => {
    if (shown === null) return null;
    for (const [row, origin] of shown.list.origins) {
      if (origin.machineId !== machineId || origin.session.sessionId !== sessionId) continue;
      const project = shown.list.summary.projects.find(({ projectId }) => projectId === row.projectId);
      return { shown, session: origin.session, lane: project?.flowLane ?? null };
    }
    return { shown, session: null, lane: null };
  }, [shown, machineId, sessionId]);
}
