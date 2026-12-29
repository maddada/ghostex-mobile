/**
 * Keeping a reader who scrolled up where they are while the rows below or around them are replaced.
 *
 * CDXC:SessionChat 2026-12-17 WHY:
 * Issue #1163 (reopened): on the iPhone the chat jumped back to the prompt while a reply streamed, though the reader
 * had scrolled up to read. The inverted list holds the rows on screen still with `maintainVisibleContentPosition`,
 * which keeps one row (the first that starts on screen) in place; when that row is replaced rather than changed (a
 * turn folding into its summary, Quiet View regrouping a running stretch, a new turn starting right after), nothing
 * is kept and the list keeps its distance from the bottom instead, which lands on older rows such as the prompt.
 * Desktop had the same jump and fixed it in `SplicedHeight` (`native_chat/scroll_bottom.rs`, issue #781). Here, while
 * the reader is away from the bottom, the rows on screen and where they sat are noted whenever the list settles, and
 * after rows were added, removed or replaced the one nearest the middle of the screen that is still there is put
 * back where it was. Nothing moves while the reader drags or the list coasts, while a long reply is held at its top
 * (`replyArrival.ts`), or at the bottom, where new rows are followed as before; Scroll to bottom, or scrolling back
 * down, follows the newest rows again.
 *
 * CDXC:SessionChat 2026-12-28 WHY:
 * Rows can also keep their keys and change their height all at once: the Summary view folds every older reply in its
 * own row, and a working section folds when its agent stops. On the phone, switching to Summary then showed a reader who
 * had scrolled up messages from far earlier. So a change of what is folded (`foldsKey`) counts like a replaced row. The
 * row put back is then one that began on screen; in the middle of a long reply that folds there is none, and its line
 * goes to the top of the screen instead of out of view above it. The chat gets so much shorter that the list can touch
 * its end for a moment, where it follows new rows; `foldHeld` tells the list not to, until the fold is laid out.
 * The offset comes from the row's place in the content and the list's frame, not from where the row is on screen now: the
 * list moves by itself to keep another row still, and a place read off the screen before that lands was corrected twice,
 * back and forth. The frame counts because the working bar under the list leaves when the agent stops.
 */

import { useCallback, useEffect, useMemo, useReducer, useRef, type RefObject } from 'react';
import type { FlatList, ViewInstance } from 'react-native';

/** How long after rows changed the list may still lay them out, putting the row back on each change of its size. */
const SETTLE_MS = 700;
/**
 * A fold changes the height of many rows, which the list lays out in several rounds (tables and code last): the place
 * is kept until the list's size has not changed for the first of these, and for no longer than the second.
 */
const FOLD_QUIET_MS = 1500;
const FOLD_MAX_MS = 8000;
/** How soon after the list moved by itself the rows on screen are noted again. */
const NOTE_AFTER_MS = 200;

/** A row on screen: where its top was, and how far under the list's own top that is (under 0: it began above the screen). */
type Mark = { key: string; top: number; below: number };

export function useReaderPlace({
  enabled,
  rowKeys,
  foldsKey,
  listRef,
  listOffset,
  rootRef,
  edge,
  replyHeld,
  onAnchorNoted,
}: {
  enabled: boolean;
  /** The rows' keys in transcript order. */
  rowKeys: readonly string[];
  /** Names what the core has folded, so rows that fold or open together count as a change of rows. */
  foldsKey: string;
  listRef: RefObject<FlatList<never> | FlatList<any> | null>; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** The list's offset from the bottom (inverted), kept by its scroll handler. */
  listOffset: RefObject<number>;
  rootRef: RefObject<ViewInstance | null>;
  /** How close to the bottom still counts as the bottom. */
  edge: number;
  /** A long reply is held at its top: that hold moves the list, not this. */
  replyHeld: () => boolean;
  /** Called when the middle visible row is measured relative to the list viewport top. */
  onAnchorNoted?: (anchor: { key: string; topFromList: number } | null) => void;
}) {
  const views = useRef(new Map<string, ViewInstance>()).current;
  const refs = useRef(new Map<string, (view: ViewInstance | null) => void>()).current;
  const visible = useRef<string[]>([]);
  const marks = useRef<Mark[]>([]);
  const touching = useRef(false);
  const coasting = useRef(false);
  const settlingUntil = useRef(0);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** When the fold's own window ends at the latest. */
  const foldEnds = useRef(0);
  /** The rows on screen are changing height by a fold, not being replaced. */
  const folding = useRef(false);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Streaming changes the rows on every frame but rarely their keys: only a change of keys is a replacement.
  const keysRef = useRef(rowKeys);
  if (!sameKeys(keysRef.current, rowKeys)) keysRef.current = rowKeys;
  const stableKeys = keysRef.current;

  const away = (): boolean => enabled && listOffset.current > edge && !replyHeld();
  // Mid-fold the list can stand at its end for a moment: the reader is still away from it.
  const reading = (): boolean => foldHeld.current || away();

  // Set while rendering, so the list has it in the same commit as the folded rows.
  const foldHeld = useRef(false);
  const renderedFolds = useRef(foldsKey);
  const [, renderAgain] = useReducer((count: number) => count + 1, 0);
  if (renderedFolds.current !== foldsKey) {
    renderedFolds.current = foldsKey;
    foldHeld.current = away();
  }
  const releaseFold = useCallback(() => {
    if (!foldHeld.current) return;
    foldHeld.current = false;
    renderAgain();
  }, []);

  const onAnchorNotedRef = useRef(onAnchorNoted);
  onAnchorNotedRef.current = onAnchorNoted;

  /** Notes the rows on screen and where they sit, nearest the screen's middle first. */
  const note = useCallback(() => {
    if (!away() || Date.now() < settlingUntil.current) {
      if (!away()) onAnchorNotedRef.current?.(null);
      return;
    }
    const root = rootRef.current;
    const keys = visible.current.filter((key) => views.has(key));
    if (root === null || keys.length === 0) {
      marks.current = [];
      onAnchorNotedRef.current?.(null);
      return;
    }
    root.measureInWindow((_x, listTop, _width, listHeight) => {
      const middle = listTop + listHeight / 2;
      const found: (Mark & { distance: number })[] = [];
      let left = keys.length;
      const done = (): void => {
        left -= 1;
        if (left > 0) return;
        const sorted = found.sort((a, b) => a.distance - b.distance);
        marks.current = sorted.map(({ key, top, below }) => ({ key, top, below }));
        const first = sorted[0];
        onAnchorNotedRef.current?.(first ? { key: first.key, topFromList: first.below } : null);
      };
      for (const key of keys) {
        const view = views.get(key);
        if (view === undefined) {
          done();
          continue;
        }
        view.measureInWindow((_rx, top, _rw, height) => {
          if (height > 0 && top < listTop + listHeight && top + height > listTop) {
            found.push({ key, top, below: top - listTop, distance: Math.abs(top + height / 2 - middle) });
          }
          done();
        });
      }
    });
  }, [enabled, edge]); // eslint-disable-line react-hooks/exhaustive-deps

  const noteSoon = useCallback(() => {
    if (noteTimer.current !== null) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => {
      noteTimer.current = null;
      note();
    }, NOTE_AFTER_MS);
  }, [note]);

  /** Keeps the place for `ms` from now, then notes the rows again. */
  const settleFor = useCallback(
    (ms: number) => {
      settlingUntil.current = Date.now() + ms;
      if (settleTimer.current !== null) clearTimeout(settleTimer.current);
      settleTimer.current = setTimeout(() => {
        settleTimer.current = null;
        settlingUntil.current = 0;
        releaseFold();
        note();
      }, ms + 16);
    },
    [note, releaseFold],
  );

  /** Puts the noted row that is still there back where it sat. */
  const putBack = useCallback(() => {
    if (!reading() || touching.current || coasting.current || Date.now() > settlingUntil.current) return;
    const there = marks.current.filter((entry) => views.has(entry.key));
    const mark = (folding.current ? there.find((entry) => entry.below >= 0) : undefined) ?? there[0];
    const view = mark === undefined ? undefined : views.get(mark.key);
    const content = listRef.current?.getScrollResponder()?.getInnerViewRef();
    const frame = listRef.current?.getNativeScrollRef();
    if (mark === undefined || view === undefined || !content || !frame) return;
    // A row that began above the screen and folds comes down to the list's top.
    const goal = mark.top - (folding.current ? Math.min(mark.below, 0) : 0);
    frame.measureInWindow((_x, frameTop, _width, frameHeight) => {
      view.measureLayout(content, (_rx, y, _rw, height) => {
        if (height <= 0 || !reading()) return;
        // Inverted: the content starts at the frame's bottom, and a row's top on screen is its far end there.
        const offset = Math.max(0, y + height - (frameTop + frameHeight - goal));
        listOffset.current = offset;
        listRef.current?.scrollToOffset({ offset, animated: false });
      });
    });
  }, [enabled, edge]); // eslint-disable-line react-hooks/exhaustive-deps

  // Rows added, removed or replaced: put the reader's row back as the list lays them out, then note again.
  const previousKeys = useRef<readonly string[]>(stableKeys);
  const previousFolds = useRef(foldsKey);
  useEffect(() => {
    const before = previousKeys.current;
    const folded = previousFolds.current !== foldsKey;
    previousKeys.current = stableKeys;
    previousFolds.current = foldsKey;
    if (!enabled || (before === stableKeys && !folded) || !reading() || marks.current.length === 0) {
      releaseFold();
      return;
    }
    folding.current = folded;
    foldEnds.current = folded ? Date.now() + FOLD_MAX_MS : 0;
    settleFor(folded ? FOLD_QUIET_MS : SETTLE_MS);
    const frame = requestAnimationFrame(putBack);
    return () => cancelAnimationFrame(frame);
  }, [stableKeys, foldsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () => () => {
      if (noteTimer.current !== null) clearTimeout(noteTimer.current);
      if (settleTimer.current !== null) clearTimeout(settleTimer.current);
    },
    [],
  );

  const onSizeChange = useCallback(() => {
    const left = Math.min(FOLD_QUIET_MS, foldEnds.current - Date.now());
    if (folding.current && Date.now() <= settlingUntil.current && left > 0) settleFor(left);
    putBack();
  }, [putBack, settleFor]);

  /** A stable ref callback per row key, so a memoized row does not render again for it. */
  const rowRef = useCallback(
    (key: string) => {
      let ref = refs.get(key);
      if (ref === undefined) {
        ref = (view: ViewInstance | null) => {
          if (view === null) views.delete(key);
          else views.set(key, view);
        };
        refs.set(key, ref);
      }
      return ref;
    },
    [refs, views],
  );

  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: readonly { key: string }[] }) => {
    visible.current = viewableItems.map((token) => token.key);
  }).current;

  const onDragStart = useCallback(() => {
    touching.current = true;
    settlingUntil.current = 0;
    releaseFold();
  }, [releaseFold]);
  const onDragEnd = useCallback(() => {
    touching.current = false;
    noteSoon();
  }, [noteSoon]);
  const onCoastStart = useCallback(() => {
    coasting.current = true;
  }, []);
  const onCoastEnd = useCallback(() => {
    coasting.current = false;
    noteSoon();
  }, [noteSoon]);

  const viewForKey = useCallback((key: string): ViewInstance | undefined => views.get(key), [views]);

  const held = foldHeld.current;
  return useMemo(
    () => ({
      /** Rows are folding under a reader who scrolled up: the list must not follow its end now. */
      foldHeld: held,
      rowRef,
      viewForKey,
      onViewableItemsChanged,
      /** The list moved (by the reader, a jump or the list keeping its rows still): note the rows again soon. */
      onScroll: noteSoon,
      onDragStart,
      onDragEnd,
      onCoastStart,
      onCoastEnd,
      /** The list's content or its frame changed size: while rows that just changed are laid out, put the reader's row back. */
      onSizeChange,
    }),
    [held, noteSoon, onCoastEnd, onCoastStart, onDragEnd, onDragStart, onSizeChange, onViewableItemsChanged, rowRef, viewForKey],
  );
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false;
  return true;
}
