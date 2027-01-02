import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { sessionChatRpc } from '../chat/rust/transport';
import type { MachineConnectionTarget } from '../machines/credentials';
import { pairingEpoch, samePairing } from '../machines/pairingEpoch';
import type { CoordinatorDraft } from './controlPanel';
import { cachedPanel, keepPanel, readStart, type ReadStart } from './controlPanelCache';
import { ControlPanelStore, type PanelState } from './controlPanelStore';

/** How often an open panel asks whether something changed. */
const WATCH_EVERY_MS = 3000;

/**
 * A coordinator's Control panel while it is open: read on opening, watched for what the coordinator or another device
 * changes, and what isn't saved yet when it goes away is saved then. `sessionId` is '' for one that isn't started yet.
 */
export function useControlPanel(options: {
  machine: MachineConnectionTarget;
  projectId: string;
  sessionId: string;
  initial: CoordinatorDraft | null;
  onDraft: (draft: CoordinatorDraft | null) => void;
}): { store: ControlPanelStore; state: PanelState } {
  const latest = useRef(options);
  latest.current = options;
  const [store] = useState(() => {
    const { machine, projectId, sessionId, initial } = options;
    const ids = { machineId: machine.id, projectId, sessionId };
    const pairing = pairingEpoch(machine.id);
    return new ControlPanelStore(
      {
        call: async (op, more) => {
          const answer = await sessionChatRpc(latest.current.machine, 'coordinatorControlPanel', {
            op,
            projectId,
            sessionId,
            ...more,
          });
          if (samePairing(machine.id, pairing)) return { error: answer.error, result: answer.result };
          return { error: { message: 'This computer was paired again. Open the Control panel again.' }, result: null };
        },
        keep: (panel, from) => keepPanel(ids, panel, from.save ? undefined : ((from.read as ReadStart) ?? readStart(ids))),
        readStarts: () => readStart(ids),
        onDraft: (draft) => latest.current.onDraft(draft),
      },
      sessionId === '',
      initial,
      cachedPanel(ids),
    );
  });
  const state = useSyncExternalStore(store.subscribe, store.getState);
  useEffect(() => {
    void store.refresh();
    const timer = setInterval(() => void store.watch(), WATCH_EVERY_MS);
    return () => {
      clearInterval(timer);
      // The chat around it went away: what was typed still counts.
      store.leave(() => undefined);
    };
  }, [store]);
  return { store, state };
}
