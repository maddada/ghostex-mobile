/**
 * When the queue's list stands in the keyboard's place (`useQueuePanel.ts`), without React:
 * - `closed`: folded to its line in the chat box.
 * - `open`: the list stands where the keyboard is, or was.
 * - `leaving`: folded again with the keyboard on its way back; the room stays until it is there, so the box holds still.
 */
export type QueuePanelPhase = 'closed' | 'open' | 'leaving';

/** The list's height with no keyboard seen yet in this window. */
const GUESS = 0.38;
/** The most of the chat it takes: a turned phone's keyboard would leave the chat box nothing. */
const MOST = 0.5;

/** The height the list takes: the keyboard's own, so opening and folding moves nothing. `chat` is the chat's height, less than the window's in a pane. */
export function queuePanelHeight(keyboard: number | undefined, windowHeight: number, chat: number): number {
  return Math.round(Math.min(keyboard ?? windowHeight * GUESS, Math.min(windowHeight, chat) * MOST));
}

export type QueuePanelEvent =
  /** The line was tapped. `typed`: the keyboard was up when the list opened. */
  | { type: 'toggle'; typed: boolean }
  /** The text field took the focus, so the keyboard is coming. */
  | { type: 'focused' }
  /** The keyboard came up. */
  | { type: 'keyboard' }
  /** Nothing to show any more, Back was pressed, or no keyboard came. */
  | { type: 'close' };

export function nextPhase(phase: QueuePanelPhase, event: QueuePanelEvent): QueuePanelPhase {
  switch (event.type) {
    case 'toggle':
      if (phase !== 'open') return 'open';
      return event.typed ? 'leaving' : 'closed';
    case 'focused':
      return phase === 'open' ? 'leaving' : phase;
    case 'keyboard':
    case 'close':
      return 'closed';
  }
}
