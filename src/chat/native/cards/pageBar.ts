/**
 * The button of a Live page that is drawn inside Catch up (`InboxCatchUp.tsx`, `screens/inbox/`). There the page's own
 * bar would stand right above Catch up's, so the page leaves it out, says what is in it, and Catch up's bar has its
 * Send. A press goes through the page's own button, so what is sent, and when it may be, stays the page's.
 *
 * The page keeps its bar while something is typed on it, where Catch up's is gone under the keyboard, and when it has an
 * error to say. A page from a Ghostex without `barPress` keeps it always and says nothing.
 * SEE-ALSO: the main repo's server/src/visual_pages/kit/send_bar.js, and CDXC:Inbox 2026-12-31 on `CatchUpLine.tsx`.
 */

import type { RefObject } from 'react';

export type PageBar = {
  /** Its main button; null once there is nothing to send. */
  send: { label: string; disabled: boolean } | null;
  /** Its button only marks the page seen, which Catch up's bar does itself. */
  seen: boolean;
  /** What else stands in it: how many are answered, Ask for changes, Write notes. */
  rows: { id: PageBarRow; label: string }[];
};

export type PageBarRow = 'count' | 'ask' | 'notes';

/** Who draws it. */
export type PageBarHost = {
  /** Null: the page draws its own. */
  onBar: (bar: PageBar | null) => void;
  /** Presses one of the page's buttons, set while the page is open. */
  press: RefObject<((id: PageBarRow | 'send') => void) | null>;
};

export const pageBarPressScript = (id: PageBarRow | 'send'): string =>
  `window.__ghostexKit&&window.__ghostexKit.barPress&&window.__ghostexKit.barPress(${JSON.stringify(id)});true;`;

/** Run again it only says once more what is in the bar. */
export const PAGE_BAR_SCRIPT = `(() => {
  const post = (bar) => window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'pageBar', bar }));
  if (window.__gxTellBar) { window.__gxTellBar(); return; }
  const kit = window.__ghostexKit, bar = document.querySelector('body>.gx-send');
  if (!kit || typeof kit.barPress !== 'function' || !bar) { post(null); return; }
  const html = document.documentElement, ROW = 'data-gx-app-row';
  const style = document.createElement('style');
  style.textContent = 'html[' + ROW + '][data-gx-bar=bottom] body>.gx-send:not(:has(.gx-error)){display:none!important}';
  document.head.append(style);
  const types = (e) => !!(e && e.matches && e.matches('textarea,[contenteditable]:not([contenteditable=false]),input:not([type=checkbox],[type=radio],[type=button],[type=submit],[type=range],[type=color],[type=file])'));
  const place = () => {
    const on = !types(document.activeElement);
    if (html.hasAttribute(ROW) === on) return;
    if (on) html.setAttribute(ROW, ''); else html.removeAttribute(ROW);
    // The page measures its bar anew.
    window.dispatchEvent(new Event('resize'));
  };
  const words = (e) => (e.__gxLong || e.textContent || '').trim();
  const there = (e) => !!e && !e.hidden && !e.disabled && words(e).length > 0;
  let told = '';
  const tell = (again) => {
    const find = (name) => document.querySelector('body>.gx-send .' + name + ',body>.gx-float .' + name);
    const send = find('gx-send-button'), label = send && send.querySelector('span'), count = find('gx-send-count');
    const ask = find('gx-ask-changes'), notes = find('gx-write-notes');
    const rows = [];
    if (count && count.classList.contains('gx-opens') && there(count)) rows.push({ id: 'count', label: words(count) });
    if (there(ask) && !(html.hasAttribute('data-gx-ask-menu') && !html.hasAttribute('data-gx-ask-bar'))) rows.push({ id: 'ask', label: words(ask) });
    if (there(notes)) rows.push({ id: 'notes', label: words(notes) });
    const says = label ? words(label) : '';
    const root = document.querySelector('[data-gx-seen]');
    const next = { send: send && !send.hidden && says ? { label: says, disabled: !!send.disabled } : null, seen: !!root && says === 'Seen', rows };
    const text = JSON.stringify(next);
    if (!again && text === told) return;
    told = text;
    post(next);
  };
  let asked = false;
  const soon = () => { if (asked) return; asked = true; setTimeout(() => { asked = false; tell(false); }, 0); };
  new MutationObserver(soon).observe(bar, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'disabled'] });
  document.addEventListener('focusin', place);
  // Between two boxes the focus is nowhere for a moment.
  document.addEventListener('focusout', () => setTimeout(place, 250));
  window.__gxTellBar = () => { place(); tell(true); };
  window.__gxTellBar();
})();true;`;

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const ROWS: readonly PageBarRow[] = ['count', 'ask', 'notes'];

/** What the page said, or null for a page that keeps its bar. */
export function readPageBar(value: unknown): PageBar | null {
  const bar = record(value);
  if (bar === null) return null;
  const send = record(bar.send);
  const rows = (Array.isArray(bar.rows) ? bar.rows : []).flatMap((entry) => {
    const row = record(entry);
    const id = ROWS.find((one) => one === row?.id);
    return id !== undefined && typeof row?.label === 'string' ? [{ id, label: row.label.slice(0, 80) }] : [];
  });
  return {
    send:
      send !== null && typeof send.label === 'string'
        ? { label: send.label.slice(0, 40), disabled: send.disabled === true }
        : null,
    seen: bar.seen === true,
    rows,
  };
}
