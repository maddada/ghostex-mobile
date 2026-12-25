/**
 * The ⋯ button of a Ghostex form card, a page card and the page sheet's bar, and the menu it opens
 * (`MenuSheet`): Snooze first (User: "put snooze as top option here"), with its lengths (`contract/unified/snooze.ts`, gx-chat-core
 * `questions/later.rs` `snooze_at`) and, for a page, Export page and Import answers (`pageExport.ts`),
 * as the desktop page window's ⋯ menu holds them.
 *
 * CDXC:SessionChat 2026-11-16 DECISION:
 * The user picked the ⋯ menus for starring a page on the phone (Q3546 on the star-resources page):
 * a page card's and the page sheet's ⋯ get Star (Unstar once starred) after Snooze, which stays
 * first, and a starred page's row in Chat Resources shows a yellow star. The rest of the decision
 * is on gx-chat-core questions/later.rs `starred_page_ids`.
 *
 * CDXC:SessionChat 2026-12-24 DECISION:
 * User, of the desktop page window's ⋯ menu ("please lets simplify this now"), picked "B. Like the Inbox menu" on the page "A shorter Live page menu" (apps/desktop/src/app/window/visual_page_modal/more_menu_panel.rs), which said the phone gets the same rows: "Off my list" (Snooze, Dismiss), "Use elsewhere" (Copy reference, Share link), then More with Star, Export page, Import answers and a Light theme switch. Ask for changes stays, under "Tell the agent": the page sheet has no button for it. Reference in chat stays on the card in the chat only (the user asked for it there, 2026-12-13 in native_chat/page_card.rs). Supersedes the "This page" and "Share" headings of 2026-11-25. No glass here.
 *
 * CDXC:SessionChat 2026-11-13 DECISION:
 * User, asked whether the phone gets Snooze for forms and pages (Q2940): "on phone just a clock icon under the 3 dots". So no Snooze button on the card: a ⋯ on the form card, the page card and the page sheet's bar holds Snooze (a clock), which opens its lengths; the page sheet closes once the page is snoozed. Export page and Import answers moved into the page's ⋯ too, as on the desktop (apps/desktop/src/app/window/visual_page_modal/more_menu.rs). A snoozed form or page leaves the dock and the unanswered counts until it comes back, and the agent is told nothing.
 */

import { useRef, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Platform, Pressable, StyleSheet } from 'react-native';

import { CUSTOM_SNOOZE_LABEL, SNOOZE_CHOICES, withSnoozeLength } from '../../../contract/unified/snooze';
import type { UserAction } from '../../rust/actions';
import { MenuSheet, type MenuRow } from '../composer/MenuSheet';
import { Glyph } from '../composer/icons';
import { pageIdOfUrl, pageLink } from '../referenceLabel';
import { pickExportedAnswers } from './pageExport';

/** The menu's Snooze row: opens the app's Snooze lengths, with Custom… after a line. */
export function snoozeRow(id: string): MenuRow {
  const command = { type: 'snoozeQuestion', id };
  return {
    label: 'Snooze',
    iconPath: 'titlebar/moon.svg',
    children: [
      ...SNOOZE_CHOICES.map(({ length, label }) => ({ label, command: withSnoozeLength(command, length) })),
      { separator: true },
      { label: CUSTOM_SNOOZE_LABEL, custom: true, command },
    ],
  };
}

/** A page's Star row, Unstar once it is starred (gx-chat-core `pageStar`). */
export function starRow(pageId: string, starred: boolean): MenuRow {
  return {
    label: starred ? 'Unstar' : 'Star',
    iconPath: starred ? 'titlebar/star-filled.svg' : 'titlebar/star.svg',
    command: { type: 'pageStar', id: pageId, starred: !starred },
  };
}

/** A page's Share link row (shown only when the connected computer advertises `shareLinks`). */
export function shareLinkRow(shared = false): MenuRow {
  return {
    label: shared ? 'Shared · Manage link…' : 'Share link…',
    iconPath: shared ? 'titlebar/world.svg' : 'titlebar/link.svg',
    command: { local: 'shareLink' },
  };
}

/** A page's Export page and Import answers rows. */
export function pageRows(pageId: string): MenuRow[] {
  return [
    { label: 'Export page', iconPath: 'titlebar/file-down.svg', command: { type: 'exportPage', pageId } },
    { label: 'Import answers', iconPath: 'titlebar/file-up.svg', command: { local: 'importAnswers' } },
  ];
}

/**
 * Copy reference (copies `copied`) and Reference in chat (puts `pill` at the end of the chat box, as
 * a message's row does in `MessageActions.tsx`), the pair every question, work item, Live page and
 * message offers (gx-chat-core `transcript/item_references.rs`, CDXC:SessionChat 2026-11-25 there).
 */
export function referenceRows(copied: string, pill: string): MenuRow[] {
  return [
    { label: 'Copy reference', iconPath: 'titlebar/hash.svg', command: { local: 'copyText', text: copied } },
    { label: 'Reference in chat', iconPath: 'titlebar/quote.svg', command: { local: 'appendToDraft', text: pill } },
  ];
}

/**
 * A page's ⋯ rows, in the order of the desktop's page window menu (`more_menu_panel.rs`
 * `menu_lines` and `more_lines`): "Off my list" (Snooze while the page waits, Dismiss), "Tell the agent"
 * (Ask for changes), "Use elsewhere" (Copy reference, Share link when the computer offers links),
 * then More with Star, Export page, Import answers and Light theme. `shared` is whether the page
 * already has a link, `null` when Share link is not offered. The reference
 * (`[<label of its title>](page:<id>)`) names the page by the 32-hex id of its address
 * (`/visual/<id>`): `pageId` when it is one, else the one in `url`; the row is left out without one.
 */
export function pageMenuRows(
  pageId: string,
  {
    snooze,
    starred,
    shared,
    title = '',
    url = '',
    theme = null,
    askForChanges = false,
    dismiss = false,
    referenceInChat = false,
  }: {
    snooze: boolean;
    starred: boolean;
    shared: boolean | null;
    title?: string;
    url?: string;
    /** The page's theme while the reader may switch it; `null` leaves Light theme out. */
    theme?: 'dark' | 'light' | null;
    /** Show "Ask for changes…" under "Tell the agent". */
    askForChanges?: boolean;
    /** Show "Dismiss", the Inbox row's own, after Snooze. */
    dismiss?: boolean;
    /** Show Reference in chat after Copy reference: the page's card in its own chat. */
    referenceInChat?: boolean;
  },
): MenuRow[] {
  const id = /^[0-9a-f]{32}$/iu.test(pageId) ? pageId : pageIdOfUrl(url);
  const link = id.length > 0 ? pageLink(title, id) : '';
  const section = (label: string, rows: MenuRow[]): MenuRow[] =>
    rows.length > 0 ? [{ heading: true, label }, ...rows] : [];
  return [
    ...section('Off my list', [
      ...(snooze ? [snoozeRow(pageId)] : []),
      ...(dismiss
        ? [{ label: 'Dismiss', iconPath: 'titlebar/x.svg', command: { type: 'cancelQuestion', id: pageId } }]
        : []),
    ]),
    ...section(
      'Tell the agent',
      askForChanges
        ? [{ label: 'Ask for changes\u2026', iconPath: 'titlebar/edit.svg', command: { local: 'askForChanges' } }]
        : [],
    ),
    ...section('Use elsewhere', [
      ...(link.length > 0 ? referenceRows(link, link).slice(0, referenceInChat ? 2 : 1) : []),
      ...(shared !== null ? [shareLinkRow(shared)] : []),
    ]),
    { separator: true },
    {
      label: 'More',
      iconPath: 'titlebar/dots.svg',
      children: [
        starRow(pageId, starred),
        ...pageRows(pageId),
        // The page's theme is switched here, not on the page (CDXC:SessionChat 2026-12-06 DECISION in
        // server/src/visual_pages/kit.rs; the desktop's page window menu has the same row).
        ...(theme !== null ? [lightThemeRow(theme)] : []),
      ],
    },
  ];
}

/**
 * Two menus as one: the rows `more` has under a heading `own` has too go under that one, so no heading
 * shows twice; the rest follows `own`'s.
 */
export function joinMenus(own: MenuRow[], more: MenuRow[]): MenuRow[] {
  const sections: { heading: string | null; rows: MenuRow[] }[] = [];
  for (const row of [...own, ...more]) {
    const heading = row.heading === true ? String(row.label) : null;
    if (heading !== null) {
      const known = sections.some((section) => section.heading === heading);
      sections.push({ heading, rows: known ? [] : [row] });
    } else if (row.separator === true || sections.length === 0) {
      sections.push({ heading: null, rows: [row] });
    } else {
      sections[sections.length - 1]?.rows.push(row);
    }
  }
  const joined: typeof sections = [];
  for (const section of sections) {
    const same = section.heading === null ? undefined : joined.find((one) => one.heading === section.heading);
    if (same !== undefined) same.rows.push(...section.rows);
    else joined.push(section);
  }
  return joined.flatMap((section) => section.rows);
}

/** A page's Light theme switch, on while the page is light. It stays on screen when pressed. */
export function lightThemeRow(theme: 'dark' | 'light'): MenuRow {
  return {
    label: 'Light theme',
    iconPath: 'modals/settings/sun.svg',
    switch: theme === 'light',
    keepOpen: true,
    command: { local: 'pageTheme', theme: theme === 'light' ? 'dark' : 'light' },
  };
}

/**
 * `rows` are the menu's; a row's core action goes to `dispatch`, and `onSnoozed` runs after a
 * Snooze (the page sheet closes).
 */
export function CardMoreMenu({
  rows,
  dispatch,
  color,
  onSnoozed,
  onShare,
  onTheme,
  onAskForChanges,
  onDismissed,
  size = 18,
}: {
  rows: MenuRow[];
  dispatch: (action: UserAction) => void;
  color: string;
  onSnoozed?: () => void;
  onShare?: () => void;
  /** Light theme was turned on or off (`lightThemeRow`). */
  onTheme?: (theme: 'dark' | 'light') => void;
  /** Ask for changes… was picked (opens the page's inline drawer). */
  onAskForChanges?: () => void;
  /** Dismiss was picked (closes the page sheet). */
  onDismissed?: () => void;
  size?: number;
}) {
  const [open, setOpen] = useState(false);
  // The answers picker waits for the menu to finish going away: iOS presents it from the top view
  // controller, which the closing sheet still is (CDXC in screens/terminal-screen/use-agent-actions.ts).
  const pending = useRef<(() => void) | null>(null);
  const importAnswers = () => {
    void pickExportedAnswers().then(
      (text) => {
        if (text !== null) dispatch({ type: 'importPageAnswers', text });
      },
      () => undefined,
    );
  };
  if (rows.length === 0) return null;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="More"
        onPress={() => setOpen(true)}
        hitSlop={6}
        style={({ pressed }) => [styles.button, pressed && { opacity: 0.6 }]}
      >
        <Glyph name="dots" size={size} color={color} />
      </Pressable>
      <MenuSheet
        rows={open ? rows : null}
        onClose={() => setOpen(false)}
        onDismissed={() => {
          const run = pending.current;
          pending.current = null;
          run?.();
        }}
        onCommand={(command) => {
          if (command.local === 'shareLink') {
            if (onShare) {
              if (Platform.OS === 'ios') pending.current = onShare;
              else onShare();
            }
            return;
          }
          if (command.local === 'copyText') {
            if (typeof command.text === 'string') void Clipboard.setStringAsync(command.text);
            return;
          }
          if (command.local === 'appendToDraft') {
            if (typeof command.text === 'string') dispatch({ type: 'appendToDraft', text: command.text, inline: true });
            return;
          }
          if (command.local === 'pageTheme') {
            onTheme?.(command.theme === 'light' ? 'light' : 'dark');
            return;
          }
          if (command.local === 'askForChanges') {
            if (onAskForChanges) {
              if (Platform.OS === 'ios') pending.current = onAskForChanges;
              else onAskForChanges();
            }
            return;
          }
          if (command.local === 'importAnswers') {
            if (Platform.OS === 'ios') pending.current = importAnswers;
            else importAnswers();
            return;
          }
          dispatch(command as UserAction);
          if (command.type === 'snoozeQuestion') onSnoozed?.();
          if (command.type === 'cancelQuestion') onDismissed?.();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  button: { width: 30, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
});
