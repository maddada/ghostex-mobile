/**
 * Opens and closes parts of the project list in one short movement (`foldRows.ts` picks the rows, `FoldCell.tsx` draws
 * them): the rows below slide, and the part's own rows come or go at their upper edge. A second tap turns it round from
 * where it is. It runs on the UI thread, so a busy script neither holds it up nor shakes it.
 */

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ViewInstance } from 'react-native';
import { runOnJS, runOnUI, useSharedValue, withTiming } from 'react-native-reanimated';

import { useReduceMotion } from '../../common/reduceMotion';
import { FILLERS, LIST_END, type FoldPart, type FoldPlan, type FoldStage } from './FoldCell';
import { FoldRows, type FoldMove, type RoomFor } from './foldRows';
import { FOLD_MOTION } from '../../common/fold/motion';

/** The lowest row of the list (a heading's `minHeight`, ProjectList.tsx). */
const LOWEST_ROW = 40;
/** Long after any move: should its end never be told, the list still gets its news. */
const LATEST_REST_MS = 1_000;
/** Until rows that closed are surely off the screen. */
const LET_GO_MS = 250;

export type ListFolds<Row> = {
  /** The rows to draw now. */
  shown: readonly Row[];
  /** Rows are leaving: the list keeps its height until they have. */
  closing: boolean;
  /** Called right before something is opened or closed by a tap. */
  foldNext: () => void;
  stage: FoldStage;
  /** The view the list is in. */
  frame: (view: ViewInstance | null) => void;
};

export function useListFolds<Row>(rows: readonly Row[], keyOf: (row: Row) => string): ListFolds<Row> {
  const reduceMotion = useReduceMotion();
  const [, redraw] = useState(0);
  const list = useRef<FoldRows<Row> | null>(null);
  list.current ??= new FoldRows(rows, keyOf);
  const folds = list.current;

  const plan = useSharedValue<FoldPlan | null>(null);
  const edge = useSharedValue(0);
  const started = useSharedValue(0);
  const cells = useRef<FoldStage['cells']>(new Map()).current;
  const frame = useRef<ViewInstance | null>(null);
  const stage = useMemo<FoldStage>(
    () => ({
      plan,
      edge,
      started,
      cells,
      arrivesWith: (key) => {
        const move = folds.move;
        return move !== null && move.opens && move.blockKeys.includes(key) ? move.id : 0;
      },
    }),
    [cells, edge, folds, plan, started],
  );

  /** Read at the tap, before anything is drawn anew. */
  const asked = useRef<RoomFor | null>(null);
  const foldNext = useCallback((): void => {
    const bottom = bottomOf(frame.current);
    const roomFor: RoomFor = (step, aboveKey, blockKeys) => {
      if (step.opens) {
        const above = aboveKey === null ? null : bottomOf(cells.get(aboveKey)?.cell);
        const fits = bottom === null || above === null ? FILLERS.length : Math.ceil((bottom - above) / LOWEST_ROW) + 1;
        return Math.min(FILLERS.length, fits);
      }
      let last = 0;
      blockKeys.forEach((key, index) => {
        const top = cells.get(key)?.cell?.getBoundingClientRect().top;
        if (top !== undefined && (bottom === null || top < bottom)) last = index;
      });
      return last + 1;
    };
    asked.current = roomFor;
    // The list is drawn anew at the end of the tap. Anything that changes it later is no fold.
    setTimeout(() => {
      if (asked.current === roomFor) asked.current = null;
    }, 0);
  }, [cells]);

  // Worked out with the rows it belongs to, so they are drawn once.
  const known = useRef(rows);
  if (known.current !== rows) {
    known.current = rows;
    folds.take(rows, reduceMotion ? null : asked.current);
    asked.current = null;
  }

  const rested = useCallback(
    (turn: number) => {
      if (folds.rest(turn)) redraw((count) => count + 1);
    },
    [folds],
  );

  const { move } = folds;
  const turn = move?.turn ?? 0;
  const run = useRef<{ id: number; height: number } | null>(null);
  useLayoutEffect(() => {
    if (move === null) {
      const last = run.current;
      run.current = null;
      if (last === null) return undefined;
      const timer = setTimeout(
        () =>
          runOnUI(() => {
            'worklet';
            if (started.value === last.id) plan.value = null;
          })(),
        LET_GO_MS,
      );
      return () => clearTimeout(timer);
    }
    const { id, opens } = move;
    const fresh = run.current?.id !== id;
    const next = fresh ? planOf(folds.shown, move, keyOf, cells, bottomOf(frame.current)) : null;
    if (fresh && next === null) {
      // A row nobody has measured: there at once, as with Reduce Motion.
      run.current = null;
      runOnUI(() => {
        'worklet';
        started.value = id;
        plan.value = null;
      })();
      rested(turn);
      return undefined;
    }
    if (next !== null) run.current = { id, height: next.height };
    const { height } = run.current!;
    runOnUI(() => {
      'worklet';
      const go = (): void => {
        'worklet';
        if (next !== null) {
          plan.value = next;
          started.value = id;
          edge.value = opens ? 0 : height;
        }
        edge.value = withTiming(opens ? height : 0, FOLD_MOTION, (finished) => {
          'worklet';
          if (finished !== true || started.value !== id) return;
          const last = plan.value;
          plan.value = opens || last === null ? null : { parts: last.parts, height: last.height, gone: true };
          runOnJS(rested)(turn);
        });
      };
      go();
    })();
    const latest = setTimeout(() => rested(turn), LATEST_REST_MS);
    return () => clearTimeout(latest);
    // Each start and each turn runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn]);

  return {
    shown: folds.shown,
    closing: move !== null && !move.opens,
    foldNext,
    stage,
    frame: useCallback((view: ViewInstance | null) => {
      frame.current = view;
    }, []),
  };
}

const bottomOf = (view: ViewInstance | null | undefined): number | null => view?.getBoundingClientRect().bottom ?? null;

/** Who moves, and how far. Only what the screen shows at either end of the move; null when a row has no height yet. */
function planOf<Row>(
  shown: readonly Row[],
  move: FoldMove<Row>,
  keyOf: (row: Row) => string,
  cells: FoldStage['cells'],
  bottom: number | null,
): FoldPlan | null {
  const heightOf = (key: string): number | undefined => cells.get(key)?.content?.getBoundingClientRect().height;
  const parts: Record<string, FoldPart> = { [LIST_END]: { below: true } };
  let height = 0;
  for (const key of move.blockKeys) {
    const own = heightOf(key);
    if (own === undefined) return null;
    parts[key] = { below: false, top: height, height: own };
    height += own;
  }
  const above = move.at === 0 ? null : bottomOf(cells.get(keyOf(shown[move.at - 1]!))?.cell);
  let room = bottom === null || above === null ? Infinity : bottom - above;
  for (let index = move.at + move.block.length; index < shown.length && room > 0; index++) {
    const key = keyOf(shown[index]!);
    const own = heightOf(key);
    if (own === undefined) break;
    parts[key] = { below: true };
    room -= own;
  }
  return { parts, height, gone: false };
}
