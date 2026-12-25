/**
 * The words of the chat's notes and cards about an agent on another model, or a reply a safety check stopped. The chat
 * core and gxserver send them finished, in English (packages/gx-chat-core/src/transcript/model_change.rs and
 * api_errors.rs, server/src/acp/driver_codex_notices.rs); the desktop's list is packages/i18n/src/sent.rs.
 */
import { sentWords } from './sentWords';

/** Listed so the translations are looked up and collected (scripts/extract-i18n-strings.mjs). */
export const CHAT_NOTE_SENTENCES = [
  'Claude switched to {model}',
  "Your organization doesn't allow {model}.",
  "Your organization doesn't allow the model you picked.",
  "A safety check stopped {model}'s reply. Pick {same} in the chat box to go back.",
  'A safety check stopped the reply. Pick your old model in the chat box to go back.',
  "A cybersecurity safety check stopped {model}'s reply. Pick {same} in the chat box to go back.",
  'A cybersecurity safety check stopped the reply. Pick your old model in the chat box to go back.',
  "A biology safety check stopped {model}'s reply. Pick {same} in the chat box to go back.",
  'A biology safety check stopped the reply. Pick your old model in the chat box to go back.',
  'A safety check stopped a helper',
  'Its part of the work may be missing. Check the answer before you use it.',
  'A safety check stopped Claude',
  'A safety check stopped the reply',
  'Change your message and send it again. If it is stopped again, start a new chat.',
  'Codex used another model',
  'This reply came from {model}, because a safety check flagged your message.',
  'This reply came from {model}.',
];

export function chatNoteWords(text: string): string {
  return sentWords(CHAT_NOTE_SENTENCES, text);
}
