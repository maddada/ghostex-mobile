/** What a chat asks its computer for first. */

import type { RustChatTarget } from './host';
import { chatMachineLink, TOOL_OUTPUT_CUT_CAPABILITY } from './machine-link';

/** The rows of a chat's whole window (`INITIAL_LIMIT` in gx-chat-core `session/constants.rs`). */
export const WHOLE_WINDOW = 300;

/** Long tool outputs come cut on this computer's socket; the chat's reads ask for the same cut. */
export const cutsToolOutputs = (machine: RustChatTarget['machine']): boolean =>
  chatMachineLink(machine).capabilities()?.includes(TOOL_OUTPUT_CUT_CAPABILITY) === true;

/** The core asks for the same in its seed read. */
export function firstRead(
  { machine, projectId, sessionId }: RustChatTarget,
  limit = WHOLE_WINDOW,
): Record<string, unknown> {
  return { projectId, sessionId, limit, ...(cutsToolOutputs(machine) ? { cutToolOutputs: true } : {}) };
}
