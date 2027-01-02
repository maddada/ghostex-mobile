/**
 * "Fall back to Easy Connect?": asked once per Tailscale or SSH computer, the first time this phone connects to
 * one that can offer it (src/machines/easyConnectFallbackAsk.ts). Two answers drawn alike, neither suggested;
 * put away without an answer, it asks again next launch. Mounting it registers the ask with the chat link.
 */

import { useEffect, useRef } from 'react';

import { EasyConnectFallbackCopy } from '../../copy';
import {
  answerFallbackAsk,
  dismissFallbackAsk,
  useEasyConnectFallbackAsk,
} from '../../machines/easyConnectFallbackAsk';
import { machineDisplayLabel, sshRouteLabel, useMachinesStore, type MachineRecord } from '../../machines/store';
import ConfirmDialog from '../common/ConfirmDialog';
import { useSheetMount } from '../common/useSheetMount';

export default function EasyConnectFallbackAsk() {
  const hasAsking = useEasyConnectFallbackAsk((state) => state.asking.length > 0);
  const { mounted, done } = useSheetMount(hasAsking);
  return mounted ? <EasyConnectFallbackAskBody onClosed={done} /> : null;
}

function EasyConnectFallbackAskBody({ onClosed }: { onClosed: () => void }) {
  const asking = useEasyConnectFallbackAsk((state) => state.asking);
  const machines = useMachinesStore((state) => state.machines);
  // One computer at a time, in the order they connected; one removed meanwhile is skipped.
  const machine = asking
    .map((id) => machines.find((record) => record.id === id))
    .find((record) => record !== undefined);
  const lastMachine = useRef<MachineRecord | null>(null);
  if (machine !== undefined) lastMachine.current = machine;
  useEffect(() => {
    if (asking.length === 0 && lastMachine.current === null) onClosed();
  }, [asking.length, onClosed]);
  const shown = machine ?? lastMachine.current;
  if (shown === null) return null;
  const name = machineDisplayLabel(shown);
  return (
    <ConfirmDialog
      visible={machine !== undefined}
      title={EasyConnectFallbackCopy.askTitle}
      body={EasyConnectFallbackCopy.askBody(name, sshRouteLabel(shown))}
      confirmLabel={EasyConnectFallbackCopy.yes}
      cancelLabel={EasyConnectFallbackCopy.no}
      equalButtons
      asksAbout={shown.id}
      onConfirm={() => answerFallbackAsk(shown.id, true)}
      onCancel={() => answerFallbackAsk(shown.id, false)}
      onDismiss={() => dismissFallbackAsk(shown.id)}
      onClosed={onClosed}
    />
  );
}
