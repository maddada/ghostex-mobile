/**
 * Transcript search (desktop `search.rs`): a find bar above the list while `transcriptSearch` is
 * open, with the core's match label and previous / next. The screen opens it with `searchOpen`
 * (the terminal header's Find). The bar's own open request wins until the document
 * catches up, so the field it just focused is not dropped for a frame.
 */

import { useEffect, useRef, useState } from 'react';
import type { TextInputInstance } from 'react-native';

import type { RustChat } from '../../rust/useRustChat';
import { FindBar } from './FindBar';
import { obj, str } from './json';

export function TranscriptSearchBar({ chat }: { chat: RustChat }) {
  const search = obj(chat.state?.document?.transcriptSearch);
  const open = search?.open === true;
  const coreQuery = str(search, 'query');
  const [query, setQuery] = useState(coreQuery);
  const lastSent = useRef(coreQuery);
  const inputRef = useRef<TextInputInstance>(null);
  useEffect(() => {
    if (!open) {
      lastSent.current = '';
      setQuery('');
    } else {
      inputRef.current?.focus();
    }
  }, [open]);
  // Sync queries seeded by the core (e.g. opening a session from a chat-text search result).
  useEffect(() => {
    if (!open) return;
    if (coreQuery !== lastSent.current) {
      lastSent.current = coreQuery;
      setQuery(coreQuery);
    }
  }, [open, coreQuery]);
  if (!open) return null;
  return (
    <FindBar
      inputRef={inputRef}
      query={query}
      placeholder="Find"
      label={str(search, 'label')}
      onQuery={(text) => {
        lastSent.current = text;
        setQuery(text);
        chat.dispatch({ type: 'searchQuery', query: text });
      }}
      onPrevious={() => chat.dispatch({ type: 'searchPrevious' })}
      onNext={() => chat.dispatch({ type: 'searchNext' })}
      onClose={() => chat.dispatch({ type: 'searchClose' })}
    />
  );
}
