/**
 * How high the Inbox over the chat box may get while a chat opens (`dockHeightCap` in `cards/WorkCards.tsx`).
 *
 * CDXC:SessionChat 2027-01-01 WHY: the cap is a share of the space the chat box leaves, and the box is measured a few
 * times while its parts come. Filmed on an emulator, a long chat's Inbox was drawn 47 points too short first, and it
 * grew half a second later with the text over it. So a chat that opens takes the cap it last rested at, or the last
 * chat's, and its own measure counts once the column has stood still for a moment.
 */

import { useEffect, useState } from 'react';
import { useWindowDimensions } from 'react-native';

import { dockCapOf, type ChatColumnFrame } from './chatColumn';

/** How long the column stands still before its own measure counts. */
const RESTS_MS = 500;

/** By the window's height and the chat, and by the window's height alone for a chat that was not open before. */
const caps = new Map<string, number>();

export function useKeptDockCap({
  cap,
  chatKey,
  opening,
  keeps,
}: {
  /** The cap by this chat's own measure; undefined before there is one. */
  cap: number | undefined;
  chatKey: string;
  /** The column as measured last, or null where only the own measure counts (a pane, the keyboard up, no rows yet). A
   * chat beside the one in front opens like any other. */
  opening: ChatColumnFrame | null;
  /** Whether what is measured now is how the chat rests on screen. */
  keeps: boolean;
}): number | undefined {
  const { height: window } = useWindowDimensions();
  const [rests, setRests] = useState(false);
  useEffect(() => {
    if (rests || opening === null) return undefined;
    const timer = setTimeout(() => setRests(true), RESTS_MS);
    return () => clearTimeout(timer);
  }, [opening, rests]);
  useEffect(() => {
    if (!rests || !keeps || cap === undefined) return;
    caps.set(`${window}`, cap);
    caps.set(`${window} ${chatKey}`, cap);
  }, [cap, chatKey, keeps, rests, window]);
  return dockCapOf(cap, rests || opening === null, window, chatKey, caps);
}
