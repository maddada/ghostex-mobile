/**
 * A table's Copy as picture (`Markdown.tsx`): the table drawn off screen as an SVG in the transcript's
 * own table look (semibold header, a full-strength rule under it, a lighter rule under every row, no
 * frame or column rules), turned into a PNG by react-native-svg and put on the clipboard. The
 * desktop draws the same picture with resvg (apps/desktop/src/app/native_chat/table_picture.rs).
 *
 * CDXC:SessionChat 2026-12-03 DECISION:
 * The user picked the table copy menu on the phone too (Q5876, "both"), with the picture "As it looks in the chat" (Q5871, "as on screen"): the chat's background, text and rule colours, dark in a dark theme. Each cell is one line, its column as wide as the cell measured on screen (`widths`, the table's unwrapped column widths) plus some room, because the SVG's text face can differ a little from the one the cells were measured in.
 */

import * as Clipboard from 'expo-clipboard';
import { useEffect, useRef, type ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Rect, Text as SvgText } from 'react-native-svg';

import { tableRightAligned, tableTextRows } from '../../cards';
import { PROSE_SIZE, type TranscriptTheme } from '../theme';

const LINE = 21;
const CELL_X = 12;
const CELL_Y = 7.5;
/** The air around the table, so it does not touch the picture's edge. */
const MARGIN = 16;
/** Device pixels per point in the PNG. */
const SCALE = 2;

export function TablePicture({
  source,
  widths,
  theme,
  onDone,
}: {
  source: string;
  /** Each column's unwrapped text width as measured on screen, in points. */
  widths: number[];
  theme: TranscriptTheme;
  /** The picture is on the clipboard (`true`) or could not be made (`false`). */
  onDone(copied: boolean): void;
}) {
  const svg = useRef<Svg>(null);
  const rows = tableTextRows(source);
  const right = tableRightAligned(source);
  const columns = Math.max(0, ...rows.map((row) => row.length));
  const columnWidths = Array.from({ length: columns }, (_, column) => Math.ceil((widths[column] ?? 0) * 1.08) + 4);
  const tableWidth = columnWidths.reduce((sum, width) => sum + width + CELL_X * 2, 0);
  const rowHeight = LINE + CELL_Y * 2;
  const width = Math.ceil(tableWidth + MARGIN * 2);
  const height = Math.ceil(rows.length * rowHeight + MARGIN * 2);

  useEffect(() => {
    let cancelled = false;
    // One frame after mounting, so the native view exists before it is drawn to a bitmap.
    const frame = requestAnimationFrame(() => {
      const view = svg.current;
      if (view === null) {
        onDone(false);
        return;
      }
      view.toDataURL(
        (base64: string) => {
          if (cancelled) return;
          Clipboard.setImageAsync(base64).then(
            () => onDone(true),
            () => onDone(false),
          );
        },
        { width: width * SCALE, height: height * SCALE },
      );
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
    // Drawn once per request: the parent unmounts this when `onDone` runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cells: ReactElement[] = [];
  const rules: ReactElement[] = [];
  rows.forEach((row, rowIndex) => {
    const top = MARGIN + rowIndex * rowHeight;
    let x = MARGIN;
    columnWidths.forEach((columnWidth, column) => {
      const alignRight = right[column] === true;
      cells.push(
        <SvgText
          key={`${rowIndex}.${column}`}
          x={alignRight ? x + CELL_X + columnWidth : x + CELL_X}
          y={top + CELL_Y + LINE * 0.72}
          textAnchor={alignRight ? 'end' : 'start'}
          fontSize={PROSE_SIZE}
          fontWeight={rowIndex === 0 ? '600' : '400'}
          fill={rowIndex === 0 ? theme.foreground : theme.prose}
        >
          {row[column] ?? ''}
        </SvgText>,
      );
      x += columnWidth + CELL_X * 2;
    });
    // A full-strength rule under the header, a lighter one under every body row but the last.
    if (rowIndex === 0 || rowIndex + 1 < rows.length) {
      rules.push(
        <Rect
          key={`rule${rowIndex}`}
          x={MARGIN}
          y={top + rowHeight - 1}
          width={tableWidth}
          height={1}
          fill={theme.border}
          opacity={rowIndex === 0 ? 1 : 0.6}
        />,
      );
    }
  });

  return (
    <View
      style={styles.offscreen}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg ref={svg} width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        <Rect x={0} y={0} width={width} height={height} rx={10} fill={theme.background} />
        {rules}
        {cells}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  offscreen: { position: 'absolute', left: -100000, top: 0 },
});
