/**
 * Find in page over a Live page: the chat's own find bar (`transcript/FindBar.tsx`) above the page, and what it asks the
 * page (`pageFindScript.ts`).
 *
 * CDXC:LivePages 2026-12-29 DECISION:
 * User, of the open page's menu: "pls add find in page here in live page on phone (and in pc also should have it under more basically". So More starts with Find in page. The bar is a row of the sheet, so it covers nothing, and the page ends above the keyboard while it is open. The desktop's is apps/desktop/src/app/page_find_bar.rs in the Ghostex repo.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Keyboard, Platform, StyleSheet, View, type TextInputInstance } from 'react-native';
import type { WebView } from 'react-native-webview';

import { FindBar } from '../transcript/FindBar';
import { FIND_CLOSE_SCRIPT, findScript, findStepScript } from './pageFindScript';

export type PageFound = { query: string; count: number; at: number };

export type PageFind = {
  open: boolean;
  start: () => void;
  close: () => void;
  /** The page loaded anew: it is asked again. */
  loaded: () => void;
  found: (found: PageFound) => void;
  query: string;
  label: string;
  look: (query: string) => void;
  step: (by: 1 | -1) => void;
  /** Goes up each time the field should take the keyboard. */
  focus: number;
};

export function usePageFind(webview: RefObject<WebView<object> | null>): PageFind {
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState(0);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<PageFound | null>(null);
  const asked = useRef('');
  const run = useCallback((script: string) => webview.current?.injectJavaScript(script), [webview]);
  const start = useCallback(() => {
    setOpen(true);
    setFocus((count) => count + 1);
  }, []);
  const look = useCallback(
    (words: string) => {
      asked.current = words;
      setQuery(words);
      run(findScript(words));
    },
    [run],
  );
  const step = useCallback((by: 1 | -1) => run(findStepScript(by)), [run]);
  const close = useCallback(() => {
    run(FIND_CLOSE_SCRIPT);
    asked.current = '';
    setOpen(false);
    setQuery('');
    setFound(null);
  }, [run]);
  const loaded = useCallback(() => {
    if (asked.current.length > 0) run(findScript(asked.current));
  }, [run]);
  const take = useCallback((next: PageFound) => {
    if (next.query === asked.current) setFound(next);
  }, []);
  // The chat's own words for its count (gx-chat-core `search_count_label`).
  const label =
    found === null || query.trim().length === 0 ? '' : found.count === 0 ? 'N/A' : `${found.at}/${found.count}`;
  return useMemo(
    () => ({ open, start, close, loaded, found: take, query, label, look, step, focus }),
    [open, start, close, loaded, take, query, label, look, step, focus],
  );
}

const KEYBOARD_TRIES_MS = [60, 400, 900];

export function PageFindBar({ find }: { find: PageFind }) {
  const inputRef = useRef<TextInputInstance>(null);
  useEffect(() => {
    if (Platform.OS !== 'android') {
      inputRef.current?.focus();
      return;
    }
    // Android shows no keyboard while the menu that opened the bar still has the window, and a field that has
    // the focus already doesn't ask for it again: so it asks until the keyboard is there.
    // Once the reader went elsewhere it stops.
    const timers = KEYBOARD_TRIES_MS.map((after, index) =>
      setTimeout(() => {
        if (Keyboard.isVisible() || (index > 0 && inputRef.current?.isFocused() !== true)) return;
        inputRef.current?.blur();
        inputRef.current?.focus();
      }, after),
    );
    return () => timers.forEach(clearTimeout);
  }, [find.focus]);
  return (
    <View style={styles.bar}>
      <FindBar
        inputRef={inputRef}
        query={find.query}
        placeholder="Find in page"
        label={find.label}
        onQuery={find.look}
        onPrevious={() => find.step(-1)}
        onNext={() => find.step(1)}
        onClose={find.close}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // The page has its own color, so the bar keeps clear of it.
  bar: { paddingBottom: 8 },
});
