/**
 * A Live page as a file and the answers given in one, through the page's computer. The desktop's twins are
 * apps/desktop/src/app/visual_page_modal_lifecycle.rs `export_visual_page_to_file` and native_inbox/page_actions.rs
 * `import_answers_to_page` in the main repo.
 */

import { pickExportedAnswers, readExportedPage, shareExportedPage } from '../chat/native/cards/pageExport';
import { chatMachineLink } from '../chat/rust/machine-link';
import { showToast } from '../components/common/appToast';
import { InboxCopy } from '../copy';
import { refreshInbox } from '../inbox/store';
import { enabledMachines, useMachinesStore } from '../machines/store';

const CALL_TIMEOUT_MS = 20_000;
const FILE_TIMEOUT_MS = 60_000;

/** What a call answered, or in words why it did not go through. */
export async function callPageComputer(
  machineId: string,
  method: string,
  params: unknown,
  timeoutMs = CALL_TIMEOUT_MS,
): Promise<{ result: unknown } | { refused: string }> {
  const machine = enabledMachines(useMachinesStore.getState()).find((entry) => entry.id === machineId);
  if (machine === undefined) return { refused: InboxCopy.unreachable };
  const link = chatMachineLink(machine);
  if ((await link.route()) !== 'socket') return { refused: InboxCopy.unreachable };
  const { error, result } = await link.rpc(method, params, timeoutMs);
  if (error === null || error === undefined) return { result };
  if (error.code === 'unreachable') return { refused: InboxCopy.unreachable };
  // A computer whose Ghostex does not know the call yet.
  const older = error.code === 'notFound' || error.message.includes(method) || error.message.startsWith('Unknown');
  return { refused: older ? InboxCopy.updateThatComputer : error.message };
}

const failed = (title: string, why: string): void => {
  showToast(why, { error: true, title });
};

/** Share's Web page: the page as one file, to the iPhone's share sheet or a folder on Android. */
export async function exportPage(machineId: string, id: string): Promise<void> {
  const answer = await callPageComputer(machineId, 'exportVisualPage', { pageId: id }, FILE_TIMEOUT_MS);
  if ('refused' in answer) {
    failed(InboxCopy.pageNotExported, answer.refused);
    return;
  }
  const file = readExportedPage(answer.result);
  if (file === null) {
    failed(InboxCopy.pageNotExported, InboxCopy.updateThatComputer);
    return;
  }
  try {
    const done = await shareExportedPage(file);
    if (done !== null) showToast(done, { title: InboxCopy.pageExported });
  } catch (error) {
    failed(InboxCopy.pageNotExported, error instanceof Error ? error.message : String(error));
  }
}

/** Import answers from a file: the computer knows which chat they belong to. */
export async function importAnswers(machineId: string): Promise<void> {
  const exported = await pickExportedAnswers().catch(() => null);
  if (exported === null) return;
  const answer = await callPageComputer(machineId, 'importVisualPageAnswers', { exported }, FILE_TIMEOUT_MS);
  if ('refused' in answer) {
    failed(InboxCopy.answersNotImported, answer.refused);
    return;
  }
  showToast(InboxCopy.answersImportedWords, { title: InboxCopy.answersImported });
  void refreshInbox(machineId, true);
}
