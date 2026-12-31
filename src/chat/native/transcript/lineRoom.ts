/**
 * What the one line of a run of tool calls leaves out on a narrow screen, so that the words of the running call stay
 * readable. The computer's line has room for all of it (desktop `native_chat/tool_card.rs`); on a phone the same parts
 * left "Check…" of "Check every page for old opening hours".
 */

/** From this width on (a tablet, an unfolded phone) the line is the computer's. */
const WIDE = 560;
/** Below this width, counted in letters of the usual size, the failures are a mark instead of words. */
const TIGHT = 270;
/** How many tools' icons stand before the count while calls run on a narrow screen. */
const FEW_ICONS = 2;

export type LineRoom = 'wide' | 'narrow' | 'tight';

/** The room on a screen `width` wide with text drawn `textScale` times its usual size. */
export function lineRoom(width: number, textScale: number): LineRoom {
  const room = width / Math.max(1, textScale);
  return room >= WIDE ? 'wide' : room >= TIGHT ? 'narrow' : 'tight';
}

/** How many of the icons to draw, and the count in the last tile: together they are always all of the tools. */
export function lineTiles(icons: number, more: number, room: LineRoom, live: boolean): { icons: number; more: number } {
  const all = icons + more;
  // One tile more is as wide as the count it would replace.
  if (room === 'wide' || !live || icons <= FEW_ICONS || all <= FEW_ICONS + 1) return { icons, more };
  return { icons: FEW_ICONS, more: all - FEW_ICONS };
}
