/**
 * Every pick of a main computer on the phone goes through here (Settings › Sync and the GBots list): it asks the
 * person's connected computers what the pick would change, picks at once when that is nothing, and shows the question
 * otherwise (components/security/MainComputerAsk.tsx). When no computer can tell, the question says so.
 */

import { create } from 'zustand';

import { chatMachineLink } from '../chat/rust/machine-link';
import { isCloudBoxMachineId } from '../cloudBoxes/types';
import { machineSyncsSettings, useMachinesStore, type MachineRecord } from '../machines/store';
import {
  knowsEverything,
  mainComputerQuestion,
  marksOf,
  type MainComputerQuestion,
  type PreviewAnswer,
} from './mainComputerQuestion';

const PREVIEW_TIMEOUT_MS = 15_000;
/** How a Ghostex from before the question answers it. */
const OLDER = /unknown|not a gxserver|no gxserver endpoint|404/i;

type Asking = {
  /** The computer whose changes are being read. */
  reading: string | null;
  question: MainComputerQuestion | null;
};

export const useMainComputerAsk = create<Asking>(() => ({ reading: null, question: null }));

let asked = 0;
/** Picks, with the marks of what the person has seen (`marksOf`). */
type Pick = (seen: string[]) => void;
let picks: (() => void) | null = null;

async function preview(machine: MachineRecord, serverId: string): Promise<PreviewAnswer> {
  try {
    const answer = await chatMachineLink(machine).rpc(
      'previewSettingsSync',
      { mainServerId: serverId },
      PREVIEW_TIMEOUT_MS,
    );
    if (answer.error === null) return (answer.result ?? {}) as Record<string, unknown>;
    return OLDER.test(answer.error.message) ? 'older' : 'unreachable';
  } catch {
    return 'unreachable';
  }
}

/** The first answer that knows about every computer, else the first one there is once all have answered. */
function bestAnswer(asking: Promise<PreviewAnswer>[]): Promise<PreviewAnswer> {
  return new Promise((resolve) => {
    for (const one of asking) {
      void one.then((answer) => {
        if (typeof answer !== 'string' && knowsEverything(answer)) resolve(answer);
      });
    }
    void Promise.all(asking).then((answers) =>
      resolve(
        answers.find((answer) => typeof answer !== 'string') ??
          (answers.includes('older') ? 'older' : 'unreachable'),
      ),
    );
  });
}

/** The computers that can tell: the connected ones that share settings. `at` is asked in any case. */
function computersToAsk(at: MachineRecord | null): MachineRecord[] {
  const connected = useMachinesStore
    .getState()
    .machines.filter(
      (machine) =>
        machine.id !== at?.id &&
        !isCloudBoxMachineId(machine.id) &&
        machineSyncsSettings(machine) &&
        chatMachineLink(machine).current() === 'socket',
    );
  return at === null ? connected : [at, ...connected];
}

/** Picks `computer` as the main one with `pick`, after the person has seen what that changes. */
export async function askMainComputer(
  computer: { serverId: string; name: string },
  pick: Pick,
  at: MachineRecord | null = null,
): Promise<void> {
  asked += 1;
  const mine = asked;
  picks = null;
  useMainComputerAsk.setState({ reading: computer.serverId, question: null });
  const answer = await bestAnswer(computersToAsk(at).map((machine) => preview(machine, computer.serverId)));
  if (mine === asked) showMainComputerAsk(computer, answer, pick);
}

/**
 * The question for what `answer` says, or the pick at once when nothing would change. Also for a computer that picked
 * nothing because something changed since the question was shown (`lookAgain`).
 */
export function showMainComputerAsk(
  computer: { serverId: string; name: string },
  answer: PreviewAnswer,
  pick: Pick,
): void {
  asked += 1;
  const question = mainComputerQuestion(computer, answer);
  const now = () => pick(marksOf(answer));
  picks = question === null ? null : now;
  useMainComputerAsk.setState({ reading: null, question });
  if (question === null) now();
}

/** The person's answer. */
export function answerMainComputer(yes: boolean): void {
  const pick = picks;
  picks = null;
  useMainComputerAsk.setState({ question: null });
  if (yes) pick?.();
}

/** The page that asked is left: a question that still waits for its answer doesn't come any more. */
export function forgetMainComputerAsk(): void {
  if (useMainComputerAsk.getState().reading === null) return;
  asked += 1;
  useMainComputerAsk.setState({ reading: null });
}
