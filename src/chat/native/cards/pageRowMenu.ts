/**
 * The rows of a Live page's own menu where the page is a row of the chat's Inbox or Recent and not open: gx-chat-core
 * `extras/page_menu.rs` lists them (`menu`, with what they are about in `pageMenu`), as the desktop's
 * `work_cards/row_parts.rs` `page_action` draws them. Open in browser stays on the computer, as the open page has none here.
 */

import { useContext } from 'react';
import { Platform } from 'react-native';

import { openPageShare } from '../../../sharing/pageShare';
import type { GlyphName } from './icons';
import { obj, str, type JsonRecord } from './json';
import { PageHostContext } from './PageSheet';

/** Two sheets at once can't be up on an iPhone: the second waits for the menu to be gone. */
const MENU_GONE_MS = 450;

/** What a row runs in the app instead of the chat core. */
export type PageRowLocal = { run: 'shareLink'; pageId: string; title: string };

export type PageRow = { icon: GlyphName; command?: JsonRecord; copy?: string; local?: PageRowLocal };

/** What `action` draws and runs for `page` (`pageMenu`); null for one that isn't the page's, or not on the phone. */
export function pageRow(action: string, page: JsonRecord): PageRow | null {
  const command = (icon: GlyphName, value: unknown): PageRow | null => {
    const runs = obj(value);
    return runs === null ? null : { icon, command: runs };
  };
  const local = { pageId: str(page, 'id'), title: str(page, 'title') };
  switch (action) {
    case 'takeBack':
      return command('arrow-back-up', page.answer);
    case 'putBack':
      return command('circle-check', page.answer);
    case 'copyReference':
      return { icon: 'hash', copy: str(page, 'reference') };
    case 'shareLink':
      return { icon: 'share', local: { run: 'shareLink', ...local } };
    case 'star':
      return command(page.starred === true ? 'star' : 'star-outline', page.star);
    default:
      return null;
  }
}

/** Runs a row's `local`. */
export function usePageRows(): { run: (local: PageRowLocal) => void } {
  const host = useContext(PageHostContext);
  const run = (local: PageRowLocal): void => {
    if (host === null) return;
    const start = (): void => openPageShare({ machineId: host.machine.id, pageId: local.pageId, title: local.title });
    if (Platform.OS === 'ios') setTimeout(start, MENU_GONE_MS);
    else start();
  };
  return { run };
}
