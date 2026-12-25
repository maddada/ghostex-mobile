/**
 * Runs the Home Screen widgets' writer for the app's lifetime: every change of the inventory (each summary refresh),
 * of the machines, of the app's approval requests (`approvals.ts`) or of the settings (the "Show session names"
 * switch) brings the App Group snapshot in line and, when it changed, asks WidgetKit to reload the widgets
 * (`widgetWriter.ts`). iOS only; on Android the native module does not exist and nothing is installed.
 *
 * `updateWidgets` applies the latest summaries after a background push refreshed them, beside `updateLiveActivity`.
 * It installs the existing writer when a background launch mounted no screen and resolves after its write/reload.
 *
 * Approve and Deny tapped on a widget or the Live Activity reach the app as the native module's `onAnswer` events,
 * listened to here once; each is sent to its session's computer (`answerTransport.ts`) and settled back.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { GhostexWidgets } from '../../modules/ghostex-widgets/src/GhostexWidgets';
import { logAppEvent } from '../app/appLog';
import { readStartupKey } from '../app/startupStorage';
import { chatMachineLink } from '../chat/rust/machine-link';
import { wasmCoreBridge } from '../chat/rust/wasm-core/bridge';
import { redrawInbox } from '../inbox/store';
import { useInventoryStore } from '../inventory/store';
import { selectedMachine, useMachinesStore } from '../machines/store';
import { machineTargetFor } from '../screens/terminal-screen/session-lookups';
import { useSettingsStore } from '../settings/store';
import { readAccountsAnswer } from '../usage/client';
import { onMeterChange } from '../usage/meterChanges';
import { buildUsageBars, withUsageAccounts } from '../usage/usageMeters';
import { broadcastModeForOutsideText } from '../settingsSync/broadcastMode';
import { useSyncedEntriesStore } from '../settingsSync/syncedEntries';
import { subscribeMaskGeneration, wasmMaskGeneration } from '../broadcast/wasmMask';
import { maskRowNames } from './broadcastRows';
import { readComputerChat } from './answerDirect';
import { createAnswerTransport } from './answerTransport';
import {
  answeredInChat,
  approvalWaitFor,
  computerBindsNamedAnswers,
  currentApprovals,
  holdApproval,
  holdInChat,
  initApprovals,
  keepShownFor,
  mayWriteContent,
  onApprovalsChange,
  readSessionList,
} from './approvals';
import { computerName, currentSources } from './liveActivity';
import { createWidgetWriter, type NamesRecord, type WidgetInputs, type WidgetWriter } from './widgetWriter';

let installed = false;
let writer: WidgetWriter | null = null;

/** Where the writer's record is stored: '1' while the snapshot in the App Group may carry session names. */
const NAMES_RECORD_KEY = 'widgets.snapshotMayHoldNames.v1';
/**
 * What is known of that record; null until the read answered. A read that fails leaves it `unknown`: the file may
 * carry names, but '1' is not known to be stored, so the writer stores it before it writes names.
 */
let namesRecord: NamesRecord | null = null;
/** Resolves once the record was read and the widgets were brought in line with it. */
let namesRecordRead: Promise<void> = Promise.resolve();

/**
 * Null until the saved computers, the settings, the synced settings and the names record are loaded: before that, no
 * computer would read as the last one removed, a "Show session names" switched off would read as its default and put
 * the names into the snapshot, Broadcast mode would count as on (`broadcastModeForOutsideText`) and every start of the
 * app would delete the snapshot, and a snapshot that carries names would read as free of them.
 */
function currentInputs(): WidgetInputs | null {
  const machines = useMachinesStore.getState();
  const settings = useSettingsStore.getState();
  if (!machines.hydrated || !settings.hydrated || namesRecord === null) return null;
  if (!useSyncedEntriesStore.getState().loaded) return null;
  const sources = currentSources();
  // Without a list the writer writes nothing, but it may have to delete the file.
  if (sources.length > 0 && !mayWriteContent(sources)) return null;
  return {
    computersSaved: machines.machines.length > 0,
    sources,
    selectedMachineId: selectedMachine(machines)?.id ?? null,
    polling: useInventoryStore.getState().polling,
    showSessionNames: settings.settings.liveActivitySessionNames,
    computerName,
    approvals: currentApprovals(),
    broadcastMode: broadcastModeForOutsideText(),
    maskGeneration: wasmMaskGeneration(),
  };
}

function syncWidgets(): Promise<void> {
  const inputs = currentInputs();
  return writer === null || inputs === null ? Promise.resolve() : writer.sync(inputs);
}

/** Install once at app startup; subscriptions live for the app's lifetime. */
export function initWidgets(): void {
  if (installed) return;
  installed = true;
  if (Platform.OS !== 'ios' || GhostexWidgets === null) return;
  const native = GhostexWidgets;
  writer = createWidgetWriter({
    host: {
      write: (json) => native.writeSnapshot(json),
      remove: () => native.removeSnapshot(),
      reloadTimelines: () => native.reloadTimelines(),
      namesRecord: () => namesRecord ?? 'unknown',
      rememberNames: async (mayHold) => {
        await AsyncStorage.setItem(NAMES_RECORD_KEY, mayHold ? '1' : '0');
        namesRecord = mayHold ? 'names' : 'none';
      },
    },
    now: Date.now,
    readUsageBars: async (machineId) => {
      const machine = machineTargetFor(machineId);
      if (machine === null) return [];
      const answer = withUsageAccounts(await readAccountsAnswer(machine, false));
      const columns = await wasmCoreBridge.call({
        op: 'accountUsageColumns',
        args: [JSON.stringify(answer), Date.now()],
      });
      return buildUsageBars(answer, columns);
    },
    onError: logAppEvent,
    maskNames: maskRowNames,
  });
  onMeterChange((machineId) => {
    writer?.invalidateUsage(machineId);
    void syncWidgets();
  });
  useInventoryStore.subscribe(() => void syncWidgets());
  useMachinesStore.subscribe(() => void syncWidgets());
  initApprovals(currentSources);
  onApprovalsChange(() => void syncWidgets());
  // A build made before the widgets answered has no `settleAnswer` and sends no `onAnswer`.
  if (native.settleAnswer !== undefined) {
    const transport = createAnswerTransport({
      waitFor: approvalWaitFor,
      bindsNamedAnswers: computerBindsNamedAnswers,
      readList: readSessionList,
      answeredInChat,
      readChat: (wait, ms) => readComputerChat(chatMachineLink(wait.machine), wait, ms),
      taken: (wait, answered) => {
        holdInChat(wait, answered);
        redrawInbox();
        // The next approval frees its row again; the same listener is kept only once.
        onApprovalsChange(redrawInbox);
      },
      after: (ms, run) => {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
      now: Date.now,
      log: logAppEvent,
    });
    native.addListener('onAnswer', (event) => {
      keepShownFor(event);
      let release = (): void => undefined;
      void transport
        .answer(event, () => {
          // Not before the list was read: a session it does not have is let go.
          release = holdApproval(event);
        })
        .then(async (outcome) => {
          if (!outcome.sent) release();
          await native.settleAnswer?.(event.id, outcome.sent, outcome.sent ? null : outcome.reason);
          // Taken: the approval stays until the computer's next summary no longer has it, so that is read now.
          const machine = useMachinesStore.getState().machines.find((entry) => entry.id === event.machineId);
          if (outcome.sent && machine !== undefined) await useInventoryStore.getState().refreshMachineFresh(machine);
        })
        .catch((error: unknown) =>
          logAppEvent(`widgets answer: ${error instanceof Error ? error.message : String(error)}`),
        );
    });
  }
  subscribeMaskGeneration(() => void syncWidgets());
  // Broadcast mode flips through sync; the snapshot is written again masked or plain. The first load counts as well:
  // nothing was written before it (`currentInputs`).
  let broadcastMode = broadcastModeForOutsideText();
  useSyncedEntriesStore.subscribe((state, previous) => {
    if (broadcastModeForOutsideText() === broadcastMode && state.loaded === previous.loaded) return;
    broadcastMode = broadcastModeForOutsideText();
    void syncWidgets();
  });
  // Of the settings only these two reach the snapshot; any other change would rebuild it to write nothing.
  useSettingsStore.subscribe((state, previous) => {
    if (
      state.hydrated !== previous.hydrated ||
      state.settings.liveActivitySessionNames !== previous.settings.liveActivitySessionNames
    ) {
      void syncWidgets();
    }
  });
  namesRecordRead = readStartupKey(NAMES_RECORD_KEY)
    .then(
      (stored) => {
        namesRecord = stored === '1' ? 'names' : 'none';
      },
      () => {
        namesRecord = 'unknown';
      },
    )
    .then(syncWidgets);
}

/** Installs the existing writer and applies the summaries read last; resolves after the snapshot write and reload. */
export async function updateWidgets(): Promise<void> {
  initWidgets();
  await namesRecordRead;
  await syncWidgets();
}
