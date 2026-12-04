/**
 * Puts what another app shared into this chat's chat box once the chat picker chose this chat
 * (`shareInbox.ts`): shared text at the end of the draft, files and pictures as attachments, as the attach button's
 * would go in. It waits for the composer's boot read, so the draft the computer keeps does not replace the shared
 * text a moment later. Nothing is sent.
 */

import { useEffect } from 'react';

import type { RustChat } from '../chat/rust/useRustChat';
import { draftWithShared, takeSharedFor, useShareInbox } from './shareInbox';

export function useSharedItemsDelivery(chat: RustChat, sessionKey: string | null): void {
  const waiting = useShareInbox((state) => sessionKey !== null && (state.forChat[sessionKey]?.length ?? 0) > 0);
  const ready = chat.state?.composer.ready === true && chat.composer !== null;

  useEffect(() => {
    if (!waiting || !ready || sessionKey === null) return;
    const items = takeSharedFor(sessionKey);
    const text = items
      .flatMap((item) => (item.kind === 'text' && item.text.trim().length > 0 ? [item.text] : []))
      .join('\n\n');
    if (text.length > 0) chat.composer?.replace(draftWithShared(chat.state?.composer.text ?? '', text));
    const files = items.flatMap((item) => (item.kind === 'file' ? [{ uri: item.uri, name: item.name }] : []));
    if (files.length > 0) void chat.attachFiles(files);
  }, [chat, ready, sessionKey, waiting]);
}
