/**
 * How the chat box shares out the room over the keyboard, so that all of it always stands in view.
 *
 * CDXC:SessionChat 2027-01-02 DECISION: User, with the + list and with Dictate's words over the box: "it pushes the chat
 * box out of view, so I cannot see anymore what I'm typing please let's make this never happen so the chat box should
 * stay in view and this should appear as above it". What opens over the box only gets the room that is left and scrolls
 * in it. Where room is short the chat's text gives way first, to nothing, then what stands over the box, then the text
 * field scrolls. Only where the box alone is too tall (a phone on its side, large text) its own parts go: the rows on top
 * of it, the status line, the pills, the pictures. The line with the caret and Send stay.
 *
 * The heights that go in are the parts' own, as they are with all the room they want: none of them changes with what
 * comes out here, so the sizes settle at once and never chase each other (`../chatColumn.ts`).
 */

import { FIELD_PADDING, LINE_HEIGHT } from './composerRows';

/** What a list or a card over the box keeps before the text field gives lines up: a list's head and a row, Dictate's bar and a few words. */
export const KEPT_OVER_BOX = 104;
/** Less than this of a scrolling part shows nothing to read: it goes. */
const LEAST_PART = 32;
/** The gap over the list and its border. */
const LIST_EDGES = 10;
/** The box with its pills, two lines and its buttons: with less than this left for it the Inbox's bar over it goes. */
const WHOLE_BOX = 150;

/**
 * The room in the chat's column (`space`, from the top of the text down) as the box gets it: `most` is all it may take
 * and `room` what its text field may grow into, which leaves what stands over it its least. `dockFits`: whether the
 * Inbox's bar is drawn.
 */
export function roomOverKeyboard({
  space,
  keyboardHeight = 0,
  over,
  dockBar,
}: {
  space: number;
  /** In a full-height column the box includes this lift. Only the Inbox fit check needs it separately. */
  keyboardHeight?: number;
  /** The lines and lists over the Inbox at their own height (`PassingLines.tsx`), 0 without any. */
  over: number;
  /** The Inbox folded to its bar, 0 without an Inbox. */
  dockBar: number;
}): { room: number; most: number; dockFits: boolean } {
  const kept = Math.min(Math.max(0, over), KEPT_OVER_BOX);
  const dockFits = dockBar === 0 || space - keyboardHeight - dockBar - kept >= WHOLE_BOX;
  const most = Math.max(0, space - (dockFits ? dockBar : 0));
  return { room: Math.max(0, most - kept), most, dockFits };
}

/** What the suggestions list may take as tall as it is drawn (`wanted`) in the room over the box: it scrolls inside itself, so its edge and its last row stay whole. */
export function listHeight(wanted: number, room: number | null): number {
  return room === null ? wanted : Math.min(wanted, Math.max(KEPT_OVER_BOX - LIST_EDGES, room - LIST_EDGES));
}

export type BoxParts = {
  /** What never goes: the paddings, the row with the model and Send, the notes under the text, the room under the box. */
  fixed: number;
  /** The rows on top of the box (a new chat's project and worktree, a Live page's lists), which scroll. */
  above: number;
  status: number;
  strip: number;
  /** The pictures, the first message and the queue's line, which scroll. */
  head: number;
};

export type BoxPlan = { above: number; status: boolean; strip: boolean; head: number; field: number };

/** What each part of the box gets. `cap`: the most the text field takes; `fills`: the box is expanded, so it takes the room there is. */
export function boxPlan(
  parts: BoxParts,
  { room, most, cap, fills, fontScale }: { room: number; most: number; cap: number; fills: boolean; fontScale: number },
): BoxPlan {
  const line = Math.ceil(LINE_HEIGHT * Math.max(1, fontScale)) + FIELD_PADDING;
  const plan: BoxPlan = { above: parts.above, status: true, strip: true, head: parts.head, field: 0 };
  const others = (): number =>
    parts.fixed + plan.above + (plan.status ? parts.status : 0) + (plan.strip ? parts.strip : 0) + plan.head;
  const wanted = fills ? Math.max(0, room - others()) : cap;
  // The rows on top shrink before the text gives up lines.
  plan.above = Math.max(Math.min(parts.above, KEPT_OVER_BOX), Math.min(parts.above, most - (others() - plan.above) - wanted));
  const two = line + LINE_HEIGHT;
  plan.field = Math.max(Math.min(two, Math.max(line, wanted)), Math.min(wanted, room - others()));
  const short = (): number => others() + plan.field - most;
  const left = (has: number): number => {
    const rest = has - Math.max(0, short());
    return rest === has || rest >= LEAST_PART ? rest : 0;
  };
  plan.field = Math.max(line, plan.field - Math.max(0, short()));
  plan.above = left(plan.above);
  if (short() > 0) plan.status = false;
  if (short() > 0) plan.strip = false;
  plan.head = left(plan.head);
  // A part that went whole leaves more than was needed: the text takes it.
  plan.field = Math.max(plan.field, Math.min(wanted, two, plan.field - short()));
  return plan;
}
