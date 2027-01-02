/**
 * Asks once whether this phone should use all of the person's computers, and shows the PIN to compare while the
 * computer waits for its Approve (`machines/groupComputers.ts`). Mounting it starts that module.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { PhoneOnAllCopy as copy } from '../../copy/mesh';
import { answerOffer, installGroupComputers, useGroupComputers } from '../../machines/groupComputers';
import { machineName, useMachinesStore } from '../../machines/store';
import ConfirmDialog from '../common/ConfirmDialog';
import { useSheetMount } from '../common/useSheetMount';
import PairingCode from './PairingCode';

/** Right after a pairing whose card named the others, the computer answers by itself. */
const SHOW_AFTER_MS = 6_000;

installGroupComputers();

type GroupComputersState = ReturnType<typeof useGroupComputers.getState>;
type DialogModel =
  | {
      kind: 'ask';
      title: string;
      body: string;
      confirmLabel: string;
      pin: string | null;
      since: number;
    }
  | {
      kind: 'offer';
      machineId: string;
      title: string;
      body: string;
      confirmLabel: string;
      cancelLabel: string;
    };

export default function GroupComputersAsk() {
  const offer = useGroupComputers((state) => state.offer);
  const ask = useGroupComputers((state) => state.ask);
  const active = offer !== null || ask !== null;
  const [mounted, setMounted] = useState(active);
  if (active && !mounted) setMounted(true);
  const activeRef = useRef(active);
  activeRef.current = active;
  const onIdle = useCallback(() => {
    if (!activeRef.current) setMounted(false);
  }, []);
  return active || mounted ? <GroupComputersAskBody offer={offer} ask={ask} onIdle={onIdle} /> : null;
}

function GroupComputersAskBody({
  offer,
  ask,
  onIdle,
}: {
  offer: GroupComputersState['offer'];
  ask: GroupComputersState['ask'];
  onIdle: () => void;
}) {
  const machines = useMachinesStore((state) => state.machines);
  /** The ask whose PIN is shown, and the one the person put away. */
  const [due, setDue] = useState<number | null>(null);
  const [hidden, setHidden] = useState<number | null>(null);
  const since = ask?.since ?? null;

  useEffect(() => {
    if (since === null) return;
    const timer = setTimeout(() => setDue(since), Math.max(0, since + SHOW_AFTER_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [since]);

  const machine = machines.find((entry) => entry.id === (ask?.machineId ?? offer));
  let dialog: DialogModel | null = null;
  if (machine !== undefined) {
    const name = machineName(machine);
    if (ask !== null) {
      if (due === ask.since && hidden !== ask.since) {
        const at = ask.app === '' ? name : ask.app;
        dialog = {
          kind: 'ask',
          title: ask.pin === null ? copy.offerTitle : copy.waitTitle(at),
          body: ask.pin === null ? copy.openBody : copy.waitBody(at),
          confirmLabel: copy.hide,
          pin: ask.pin,
          since: ask.since,
        };
      }
    } else if (offer !== null) {
      dialog = {
        kind: 'offer',
        machineId: machine.id,
        title: copy.offerTitle,
        body: copy.offerBody(name),
        confirmLabel: copy.offerYes,
        cancelLabel: copy.offerNo,
      };
    }
  }

  const { mounted: sheetMounted, done: sheetDone } = useSheetMount(dialog !== null);
  const lastDialog = useRef<DialogModel | null>(dialog);
  if (dialog !== null) lastDialog.current = dialog;

  useEffect(() => {
    if (offer === null && ask === null && !sheetMounted) onIdle();
  }, [offer, ask, sheetMounted, onIdle]);

  const shown = dialog ?? lastDialog.current;
  if (!sheetMounted || shown === null) return null;

  if (shown.kind === 'ask') {
    const hide = (): void => setHidden(shown.since);
    return (
      <ConfirmDialog
        visible={dialog !== null}
        title={shown.title}
        body={shown.body}
        confirmLabel={shown.confirmLabel}
        cancelLabel={null}
        onConfirm={hide}
        onCancel={hide}
        onClosed={sheetDone}
      >
        {shown.pin === null ? null : <PairingCode pin={shown.pin} size="card" testID="group-computers-pin" />}
      </ConfirmDialog>
    );
  }
  return (
    <ConfirmDialog
      visible={dialog !== null}
      title={shown.title}
      body={shown.body}
      confirmLabel={shown.confirmLabel}
      cancelLabel={shown.cancelLabel}
      onConfirm={() => answerOffer(shown.machineId, true)}
      onCancel={() => answerOffer(shown.machineId, false)}
      onClosed={sheetDone}
    />
  );
}
