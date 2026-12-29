/**
 * Collapse All / Expand Previous, for the sections of the Inbox: the rule, words and icons of the desktop's sidebar and
 * Inbox (packages/gx-core/src/fold_all.rs in the main repo). With any section open it folds them all, else it opens the
 * ones that were open before, or every one when none of those is left.
 *
 * CDXC:Inbox 2026-12-28 DECISION:
 * User, of the desktop's Inbox: "i wanna see expand/collapse all button (just icon). Should work like the one for the projects in the sidebar". The phone's top row has no room for a fifth button, so here it is a row of the menus, as Collapse All is in the sessions list.
 */
import { InboxCopy } from '../copy';

export type FoldSection = { key: string; open: boolean };

export function foldAllLook(sections: readonly FoldSection[]): {
  label: string;
  icon: 'arrows-diagonal-minimize-2' | 'arrows-diagonal';
} {
  return sections.some((section) => section.open)
    ? { label: InboxCopy.collapseAll, icon: 'arrows-diagonal-minimize-2' }
    : { label: InboxCopy.expandPrevious, icon: 'arrows-diagonal' };
}

/** The sections to fold or open now, and the ones to open again next time. */
export function foldAll(
  sections: readonly FoldSection[],
  previous: readonly string[],
): { flip: string[]; previous: readonly string[] } {
  const open = sections.filter((section) => section.open).map((section) => section.key);
  if (open.length > 0) return { flip: open, previous: open };
  const all = sections.map((section) => section.key);
  const before = all.filter((key) => previous.includes(key));
  return { flip: before.length > 0 ? before : all, previous };
}
