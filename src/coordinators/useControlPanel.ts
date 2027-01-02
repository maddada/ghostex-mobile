import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { sessionChatRpc } from '../chat/rust/transport';
import type { MachineConnectionTarget } from '../machines/credentials';
import { pairingEpoch, samePairing } from '../machines/pairingEpoch';
import type { CoordinatorDraft } from './controlPanel';
import { cachedPanel, keepPanel, readStart, type ReadStart } from './controlPanelCache';
import { ControlPanelStore, whilePaired, type PanelState, type Undecided } from './controlPanelStore';

/** How often an open panel asks whether something changed. */
const WATCH_EVERY_MS = 3000;
/** What a panel that went away had left for the user to decide, by its coordinator: its next opening asks again. */
const undecided = new Map<string, Undecided>();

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
  const [{ store, key }] = useState(() => {
    const { machine, projectId, sessionId, initial } = options;
    const ids = { machineId: machine.id, projectId, sessionId };
    const pairing = pairingEpoch(machine.id);
    const store = new ControlPanelStore(
      {
        call: (op, more) =>
          whilePaired(
            () => samePairing(machine.id, pairing),
            async () => {
              // Its address may have changed since; another computer is never the one it was opened for.
              const now = latest.current.machine;
              const to = now.id === machine.id ? now : machine;
              const params = { op, projectId, sessionId, ...more };
              const { error, result } = await sessionChatRpc(to, 'coordinatorControlPanel', params);
              return { error, result };
            },
          ),
        keep: (panel, from) => keepPanel(ids, panel, from.save ? undefined : ((from.read as ReadStart) ?? readStart(ids))),
        readStarts: () => readStart(ids),
        onDraft: (draft) => latest.current.onDraft(draft),
      },
      sessionId === '',
      initial,
      cachedPanel(ids),
    );
    const key = [machine.id, pairing, projectId, sessionId].join(' ');
    const left = undecided.get(key);
    undecided.delete(key);
    if (left !== undefined) store.resume(left);
    return { store, key };
  });
  const state = useSyncExternalStore(store.subscribe, store.getState);
  useEffect(() => {
    void store.refresh();
    const timer = setInterval(() => void store.watch(), WATCH_EVERY_MS);
    return () => {
      clearInterval(timer);
      // The chat around it went away: what was typed still counts.
      store.leave(() => undefined);
      // Its last save may still find one that was changed meanwhile.
      let kept: Undecided | null = null;
      const keep = () => {
        const left = store.undecided();
        // The next panel may have asked for these words already.
        if (left === null || (kept !== null && !undecided.has(key) && left.edit.text === kept.edit.text)) return;
        undecided.set(key, left);
        kept = left;
      };
      keep();
      store.subscribe(keep);
    };
  }, [store, key]);
  return { store, state };
}
