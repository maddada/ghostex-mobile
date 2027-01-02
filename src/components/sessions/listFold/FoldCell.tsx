/**
 * The cell around every row of the project list, which `useListFolds.ts` moves on the UI thread.
 *
 * Only transforms and opacity change from frame to frame. The one change of layout, the block's rows taking their room
 * or giving it up, comes in the same frame as the jump of the rows below that hides it, as both are set by one
 * function on the UI thread. A new drawing of the list and a value of Reanimated's don't reach the screen together, so
 * rows that arrive come without a height, and rows that leave have none left when the list lets go of them.
 */

import { createContext, memo, useContext, useLayoutEffect, useRef, type ReactNode } from 'react';
import { View, type StyleProp, type ViewInstance, type ViewProps, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

/** A row that takes part: one of the block's with its place in it, or one of those below. */
export type FoldPart = { below: true } | { below: false; top: number; height: number };

export type FoldPlan = {
  parts: Record<string, FoldPart>;
  /** The block's own height. */
  height: number;
  /** The block has closed, and the list will let go of its rows. */
  gone: boolean;
};

export type FoldStage = {
  plan: SharedValue<FoldPlan | null>;
  /** How much of the block shows, from its top. */
  edge: SharedValue<number>;
  /** The last move that started: a row of a later one waits without a height. */
  started: SharedValue<number>;
  /** The move a row arrives with as it is first drawn; 0 for any other. */
  arrivesWith: (key: string) => number;
  cells: Map<string, FoldCellRefs>;
};

export type FoldCellRefs = { cell: ViewInstance | null; content: ViewInstance | null };

export const FoldStageContext = createContext<FoldStage | null>(null);

/** More than any row: no limit. */
const WHOLE = 100_000;

/** What moves the list's end, which is no row. */
export const LIST_END = '\0end';
const FILLER = '\0filler';

/**
 * Rows of no height that always follow the last one. React Native's list keeps the rows up to the same number drawn
 * when others come in above, so without these an opening in a short list took the last rows off the screen at once.
 */
export const FILLERS = Array.from({ length: 24 }, (_, index) => `${FILLER}${index}`);
export const isFiller = (key: string): boolean => key.startsWith(FILLER);

type FoldCellProps = ViewProps & {
  cellKey: string;
  item?: unknown;
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
};

/** The list's `CellRendererComponent`. A row's own drawing follows a context (ProjectList.tsx), not this. */
export const FoldCell = memo(function FoldCell(props: FoldCellProps) {
  const stage = useContext(FoldStageContext);
  if (stage === null || isFiller(props.cellKey)) return <View style={props.style} onLayout={props.onLayout} />;
  return <MovingCell {...props} stage={stage} />;
}, sameCell);

/** A row's element is made anew with every drawing of the list; only another row, or the list's end, is a change. */
function sameCell(before: FoldCellProps, after: FoldCellProps): boolean {
  return (
    after.item !== undefined &&
    before.item === after.item &&
    before.cellKey === after.cellKey &&
    before.onLayout === after.onLayout
  );
}

function MovingCell({
  cellKey,
  stage,
  children,
  style,
  onLayout,
  onFocusCapture,
}: FoldCellProps & { stage: FoldStage }) {
  const { plan, edge, started, cells } = stage;
  const arrives = useRef<number | null>(null);
  arrives.current ??= stage.arrivesWith(cellKey);
  const move = arrives.current;
  const refs = useRef<FoldCellRefs>({ cell: null, content: null }).current;
  useLayoutEffect(() => {
    cells.set(cellKey, refs);
    return () => {
      if (cells.get(cellKey) === refs) cells.delete(cellKey);
    };
  }, [cellKey, cells, refs]);

  const room = useAnimatedStyle(() => {
    const part = plan.value?.parts[cellKey];
    const none = part === undefined ? move > started.value : !part.below && plan.value?.gone === true;
    return { maxHeight: none ? 0 : WHOLE };
  });
  const moved = useAnimatedStyle(() => {
    const part = plan.value?.parts[cellKey];
    if (plan.value === null || part === undefined)
      return { opacity: move > started.value ? 0 : 1, transform: [{ translateY: 0 }] };
    if (part.below)
      return { opacity: 1, transform: [{ translateY: plan.value.gone ? 0 : edge.value - plan.value.height }] };
    // It comes in as the rows below leave its place, a little later, so their words never stand on its own.
    const free = plan.value.gone ? 0 : (edge.value - part.top) / Math.max(1, part.height);
    return { opacity: Math.min(1, Math.max(0, free * 1.5 - 0.5)), transform: [{ translateY: 0 }] };
  });
  return (
    <Animated.View
      ref={(view: ViewInstance | null) => {
        refs.cell = view;
      }}
      style={[style, room, moved]}
      onLayout={onLayout}
      onFocusCapture={onFocusCapture}
    >
      <View
        ref={(view: ViewInstance | null) => {
          refs.content = view;
        }}
      >
        {children}
      </View>
    </Animated.View>
  );
}
