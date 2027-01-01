/** Run with `bun test src/chat/native/workPanel/store.test.ts`: the Work panel stays open, and one back leads to it. */
type Matchers = { toBe(expected: unknown): void; toEqual(expected: unknown): void };
declare const describe: (name: string, body: () => void) => void;
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => Matchers;
declare const beforeEach: (run: () => void) => void;

import {
  closeWorkPanel,
  forgetWayToWorkPanel,
  leadsIntoChat,
  noteWorkPanelPlace,
  openWorkPanel,
  openedFromWorkPanel,
  putWorkPanelAside,
  runWorkPanelBack,
  useWorkPanels,
  workPanelBack,
  workPanelPlace,
} from './store';

const TABS = ['chief', 'worker', 'other'];
const back = (chat: string, tabs = TABS, chatShown = true) =>
  workPanelBack(useWorkPanels.getState(), chat, tabs, chatShown);
/** One back on `chat`: which chat is in front after it. */
function press(chat: string): string {
  let front = chat;
  const step = back(chat);
  if (step !== null) runWorkPanelBack(step, chat, (key) => (front = key));
  return front;
}

beforeEach(() => useWorkPanels.setState({ panels: {}, openedFrom: {} }));

describe('the panel stays open', () => {
  test('through answers, pages, cards and snoozes', () => {
    for (const type of ['coordinatorBoardAnswer', 'snoozeWorkAsk', 'markAllInboxRead', 'openResource', 'openWorkAsk']) {
      expect(leadsIntoChat({ type })).toBe(false);
    }
    openWorkPanel('chief');
    expect(useWorkPanels.getState().panels.chief).toEqual({ aside: false });
  });

  test('aside, not closed, for what is in the chat under it', () => {
    for (const command of [{ type: 'showInChat' }, { type: 'jumpToQuestion' }, { type: 'beingBuilt', op: 'jump' }]) {
      expect(leadsIntoChat(command)).toBe(true);
    }
    expect(leadsIntoChat({ type: 'beingBuilt', op: 'open' })).toBe(false);
    openWorkPanel('chief');
    putWorkPanelAside('chief');
    expect(back('chief')).toEqual({ kind: 'raise', panel: 'chief' });
    press('chief');
    expect(useWorkPanels.getState().panels.chief).toEqual({ aside: false });
  });

  test('a chat without a panel gets none by a jump', () => {
    putWorkPanelAside('chief');
    expect(useWorkPanels.getState().panels).toEqual({});
  });
});

describe('one back', () => {
  test('on the panel closes it, and the next one is the screen’s', () => {
    openWorkPanel('chief');
    expect(press('chief')).toBe('chief');
    expect(useWorkPanels.getState().panels).toEqual({});
    expect(back('chief')).toBe(null);
  });

  test('in a chat a row opened comes back to the panel at its place', () => {
    openWorkPanel('chief');
    noteWorkPanelPlace('chief', 640);
    openedFromWorkPanel('worker', 'chief');
    expect(back('chief', TABS)?.kind).toBe('close');
    expect(press('worker')).toBe('chief');
    expect(useWorkPanels.getState().panels.chief).toEqual({ aside: false });
    expect(workPanelPlace('chief')).toBe(640);
    // Once: later that chat is a chat like any other.
    expect(back('worker')).toBe(null);
  });

  test('from a thread shown as a terminal comes back too, but closes no panel nobody sees', () => {
    openWorkPanel('chief');
    openedFromWorkPanel('worker', 'chief');
    expect(back('worker', TABS, false)?.kind).toBe('return');
    expect(back('chief', TABS, false)).toBe(null);
  });

  test('has no way to a panel that is closed, or whose tab is', () => {
    openWorkPanel('chief');
    openedFromWorkPanel('worker', 'chief');
    expect(back('worker', ['worker'])).toBe(null);
    closeWorkPanel('chief');
    expect(back('worker')).toBe(null);
    openWorkPanel('chief');
    expect(back('worker')).toBe(null);
  });

  test('leaves other chats alone', () => {
    openWorkPanel('chief');
    openedFromWorkPanel('worker', 'chief');
    expect(back('other')).toBe(null);
    forgetWayToWorkPanel('worker');
    expect(back('worker')).toBe(null);
  });
});

test('a panel opened anew starts at its top', () => {
  openWorkPanel('chief');
  noteWorkPanelPlace('chief', 300);
  closeWorkPanel('chief');
  expect(workPanelPlace('chief')).toBe(0);
  openWorkPanel('chief');
  expect(workPanelPlace('chief')).toBe(0);
});
