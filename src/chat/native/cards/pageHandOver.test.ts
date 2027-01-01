/**
 * What the reader sends from a Live page is never lost between the page and the phone: the page keeps it until the
 * phone says it has it (`handTo` in server/src/visual_pages/theme.rs in the Ghostex repo), and posts it itself
 * otherwise.
 */
import { isHandOffInTime, PAGE_SCRIPT, readPageMessage, tookScript } from './pageSheetScript';

// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types).
declare const describe: (name: string, body: () => void) => void;
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => {
  toBe(expected: unknown): void;
  toBeNull(): void;
  toContain(expected: string): void;
  toEqual(expected: unknown): void;
  toMatchObject(expected: unknown): void;
};

type Take = ((message: string) => boolean) & { confirms?: boolean };

/** A page's window with the sheet's script in it, and what it tells the app. */
function page() {
  const told: string[] = [];
  const window: Record<string, unknown> = {
    addEventListener: () => {},
    dispatchEvent: () => true,
    ReactNativeWebView: { postMessage: (raw: string) => told.push(raw) },
  };
  window.top = window;
  const document = { readyState: 'loading', addEventListener: () => {}, documentElement: {} };
  const Watcher = class {
    observe() {}
  };
  new Function('window', 'document', 'history', 'location', 'ghostex', 'MutationObserver', 'Event', PAGE_SCRIPT)(
    window,
    document,
    {},
    { pathname: '/' },
    { __pending: () => ({ kit: { colour: 'red' } }), __pendingAt: () => 7 },
    Watcher,
    class {},
  );
  return { told, submit: window.__ghostexHostSubmit as Take, change: window.__ghostexHostChange as Take };
}

const sent = { path: `/visual/${'a'.repeat(32)}`, body: '{"answers":{"colour":"red"}}', title: 'Colours' };

describe('a page hands over what the reader sent', () => {
  test('it hears that the phone answers, and its key and time come along', () => {
    const { told, submit, change } = page();
    expect([submit.confirms, change.confirms]).toEqual([true, true]);
    expect(submit(JSON.stringify({ ...sent, reply: 'k1', at: 5 }))).toBe(true);
    const message = readPageMessage(told.at(-1) ?? '');
    expect(message).toEqual({
      type: 'submit',
      ...sent,
      handed: { reply: 'k1', at: 5 },
      draft: { kit: { colour: 'red' } },
      editedAt: 7,
    });
    expect(change(JSON.stringify({ ...sent, changeId: 'c1', note: 'Bigger', reply: 'k2', at: 6 }))).toBe(true);
    expect(readPageMessage(told.at(-1) ?? '')).toMatchObject({ type: 'change', handed: { reply: 'k2', at: 6 } });
  });

  test('the phone leaves to the page what it reads too late', () => {
    expect(isHandOffInTime({ reply: 'k', at: Date.now() })).toBe(true);
    expect(isHandOffInTime({ reply: 'k', at: Date.now() - 3_500 })).toBe(false);
    // A page from an older Ghostex neither says when nor waits.
    expect(isHandOffInTime({ reply: null, at: null })).toBe(true);
  });

  test('its word reaches the page, and only from a key of the page', () => {
    expect(tookScript({ reply: 'k1', at: 5 }, false)).toContain('{"reply":"k1","took":false}');
    expect(tookScript({ reply: null, at: null }, true)).toBeNull();
    const raw = JSON.stringify({ type: 'submit', ...sent, reply: "');alert(1)//", at: 'soon' });
    expect(readPageMessage(raw)).toMatchObject({ handed: { reply: null, at: null } });
  });
});
