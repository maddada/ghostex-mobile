/**
 * Run with `bun test src/screens/settings/sessionTagDrag.test.ts`. A Session Tags row's drag in Settings, through the
 * callbacks the screen's gesture calls (lift, drop, cancel) and the real reorder function, with the writer and the
 * stores' list stood in for: a drop inside the list writes the whole list once, before the row it lands on or, on the
 * lower half of the last row, last; a drop on the dragged row itself (either half), a drop outside the list on either
 * axis, a cancelled drag, a drop without a lift and a drag whose list changed meanwhile write nothing. The list's
 * frame is as high as its rows together, as the page lays it out. Expectations come from the requirements (the shared
 * contract's drag rules), not from the code.
 */

// The two `as` in `screen` only type its stand-ins: the drag state's first value (`null`, later the lifted entry's id
// and the list its drag started on) and each list the writer receives, read by its entries' ids. Neither checks
// anything at run time; the cases' expectations check the written lists.

// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types). The
// mocks stand in for React Native's icon components, which the tag catalog reaches and Bun cannot load; the modules
// under test are imported after them.
type Matchers = { toBe(expected: unknown): void; toEqual(expected: unknown): void };
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => Matchers;
declare const jest: { mock(specifier: string, factory: () => unknown): void };

import { reactNative } from '../../../test/setup';

const noop = () => null;
const mockModule = jest.mock;
mockModule('react-native', () => ({
  ...reactNative,
  Platform: { OS: 'ios', select: (options: { ios?: unknown; default?: unknown }) => options.ios ?? options.default },
  StyleSheet: { ...reactNative.StyleSheet, create: (styles: unknown) => styles },
}));

import type { GhostexCustomSessionTags } from '../../contract/mobileSummary/model';

const { defaultTagListItems, listedTagItems, normalizeTagListItems, storedTagListItems } =
  await import('../../contract/sessionTagList');
const { cancelTagDrag, dropTag, liftTag } = await import('./sessionTagDrag');

type Item = ReturnType<typeof defaultTagListItems>[number];
/** An entry of a written list, as the stored list holds it (`storedTagListItems`), read by its id. */
type Stored = { id: string };
type Catalog = GhostexCustomSessionTags | null;

const ROW = 44;

/**
 * A screen holding the stored list `held` (the default one unless given), read with `catalog`, grouping on unless
 * `grouping` is false: rows 44 pt high, the list at `top` in the window.
 */
function screen(
  top = 100,
  held: unknown[] = storedTagListItems(defaultTagListItems()),
  catalog: Catalog = null,
  grouping = true,
) {
  let stored = held;
  const writes: Stored[][] = [];
  const announced: Array<[string, number]> = [];
  const state = { lifted: null as { id: string; from: string } | null };
  const deps = {
    readHeld: () => stored,
    catalog,
    grouping,
    write: (next: unknown[]) => {
      writes.push(next as Stored[]);
    },
    announce: (item: Item, position: number) => announced.push([item.id, position]),
  };
  const listed = listedTagItems(normalizeTagListItems(stored, catalog), grouping);
  const rows = new Map(listed.map((item, index) => [item.id, { y: index * ROW, height: ROW }]));
  const list = { x: 16, y: top, width: 300, height: listed.length * ROW };
  /** The finger over listed row `index`, `dx` points right of the list's left edge. */
  const over = (index: number, dx = 100) => ({ x: list.x + dx, y: list.y + index * ROW + ROW / 2 });
  /** The finger at `fraction` of the height of listed row `index`, from its top (1: the row's lower edge). */
  const at = (index: number, fraction: number) => ({ x: list.x + 100, y: list.y + (index + fraction) * ROW });
  return {
    state,
    deps,
    listed,
    rows,
    list,
    over,
    at,
    writes,
    announced,
    replaceStored: (next: unknown[]) => {
      stored = next;
    },
  };
}

const ids = (items: readonly Stored[]) => items.map((item) => item.id);

test('a drop on a row inside the list writes the whole list once, the entry at that place', () => {
  const s = screen();
  liftTag(s.state, s.deps, 'status-working');
  expect(dropTag(s.state, s.deps, 'status-working', s.over(0), s.list, s.rows)).toBe(true);
  expect(s.writes.length).toBe(1);
  expect(ids(s.writes[0]).slice(0, 2)).toEqual(['status-working', 'status-needs-you']);
  expect(s.writes[0].length).toBe(defaultTagListItems().length);
  expect(s.announced).toEqual([['status-working', 0]]);
});

test('a drop beside the list (left or right of it) writes nothing', () => {
  const s = screen();
  liftTag(s.state, s.deps, 'status-working');
  expect(dropTag(s.state, s.deps, 'status-working', s.over(0, 1000), s.list, s.rows)).toBe(false);
  liftTag(s.state, s.deps, 'status-working');
  expect(dropTag(s.state, s.deps, 'status-working', s.over(0, -5), s.list, s.rows)).toBe(false);
  expect(s.writes.length).toBe(0);
});

test('a drop above or below the list writes nothing', () => {
  const s = screen();
  liftTag(s.state, s.deps, 'status-working');
  expect(dropTag(s.state, s.deps, 'status-working', { x: 100, y: s.list.y - 10 }, s.list, s.rows)).toBe(false);
  liftTag(s.state, s.deps, 'status-working');
  expect(dropTag(s.state, s.deps, 'status-working', { x: 100, y: s.list.y + s.list.height + 10 }, s.list, s.rows)).toBe(
    false,
  );
  expect(s.writes.length).toBe(0);
});

test('with the page scrolled, the list measured at the drop still places the finger on its row', () => {
  const s = screen(-200);
  liftTag(s.state, s.deps, 'status-idle');
  expect(dropTag(s.state, s.deps, 'status-idle', s.over(1), s.list, s.rows)).toBe(true);
  expect(ids(s.writes[0]).slice(0, 3)).toEqual(['status-needs-you', 'status-idle', 'status-question']);
});

test('a cancelled drag, or a drop without a lift, writes nothing', () => {
  const s = screen();
  liftTag(s.state, s.deps, 'status-working');
  cancelTagDrag(s.state);
  expect(dropTag(s.state, s.deps, 'status-working', s.over(0), s.list, s.rows)).toBe(false);
  expect(dropTag(s.state, s.deps, 'status-idle', s.over(0), s.list, s.rows)).toBe(false);
  expect(s.writes.length).toBe(0);
});

test('a list that changed during the drag (an edit synced in) is not overwritten', () => {
  const s = screen();
  liftTag(s.state, s.deps, 'status-working');
  s.replaceStored(
    storedTagListItems(
      defaultTagListItems().map((item) => (item.id === 'bug' ? { ...item, enabled: true, visible: true } : item)),
    ),
  );
  expect(dropTag(s.state, s.deps, 'status-working', s.over(0), s.list, s.rows)).toBe(false);
  expect(s.writes.length).toBe(0);
});

test('a drop keeps a held custom tag the selected computer does not know, with its switches', () => {
  // Held first, switched off, and missing from this computer's (empty) catalog: another computer still knows it.
  const custom = { id: 'custom-release', type: 'tag', tag: 'custom-release', enabled: false, visible: false };
  const s = screen(100, [custom, ...storedTagListItems(defaultTagListItems())], { tags: {}, order: [] });
  liftTag(s.state, s.deps, 'status-working');
  expect(dropTag(s.state, s.deps, 'status-working', s.over(0), s.list, s.rows)).toBe(true);
  expect(s.writes[0][0]).toEqual(custom);
  expect(ids(s.writes[0]).slice(0, 3)).toEqual(['custom-release', 'status-working', 'status-needs-you']);
  expect(s.writes[0].length).toBe(defaultTagListItems().length + 1);
});

/** `order` with `id` taken out and put back just before `before`, or at the end for `null`. */
function idsWith(order: readonly string[], id: string, before: string | null): string[] {
  const rest = order.filter((other) => other !== id);
  const at = before === null ? rest.length : rest.indexOf(before);
  if (at < 0) throw new Error(`the list has no ${before}`);
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}
/** The default list's ids with `id` taken out and put back just before `before`, or at the end for `null`. */
const defaultIdsWith = (id: string, before: string | null): string[] =>
  idsWith(
    defaultTagListItems().map((item) => item.id),
    id,
    before,
  );
/** The 0-based place of `id` among the default list's listed rows (grouping on). */
const rowOf = (id: string) => listedTagItems(defaultTagListItems(), true).findIndex((item) => item.id === id);

test("a drop on a row below its own puts the entry just before that row, in that row's section, and says where", () => {
  const s = screen();
  liftTag(s.state, s.deps, 'status-needs-you');
  // Todo is the first row of the Progress section, after the separator the page does not draw.
  expect(dropTag(s.state, s.deps, 'status-needs-you', s.over(rowOf('todo')), s.list, s.rows)).toBe(true);
  expect(s.writes.length).toBe(1);
  expect(ids(s.writes[0])).toEqual(defaultIdsWith('status-needs-you', 'todo'));
  expect(s.announced).toEqual([['status-needs-you', rowOf('todo') - 1]]);
});

test('a drop on the row just below its own writes nothing: the entry already stands before that row', () => {
  const s = screen();
  liftTag(s.state, s.deps, 'status-needs-you');
  expect(dropTag(s.state, s.deps, 'status-needs-you', s.over(1), s.list, s.rows)).toBe(false);
  expect(s.writes.length).toBe(0);
  expect(s.announced).toEqual([]);
});

test('a drop inside the list below the last row puts the entry after the last listed entry', () => {
  const s = screen();
  const rows = listedTagItems(defaultTagListItems(), true).length;
  // The list's frame is its rows and nothing else, so below the last row inside it is only the frame's bottom edge.
  expect(s.list.height).toBe(rows * ROW);
  liftTag(s.state, s.deps, 'favorite');
  expect(dropTag(s.state, s.deps, 'favorite', { x: s.list.x + 100, y: s.list.y + s.list.height }, s.list, s.rows)).toBe(
    true,
  );
  expect(ids(s.writes[0])).toEqual(defaultIdsWith('favorite', null));
  expect(s.announced).toEqual([['favorite', rows - 1]]);
});

/**
 * The default list's listed rows laid out as the page lays them out: one after another from the list's top, in a list
 * frame exactly as high as its rows together (no padding). The rows are of unequal heights (60 pt for the status rows,
 * 44 pt for the others), since the page measures each row's own frame.
 */
function laidOut() {
  const listed = listedTagItems(defaultTagListItems(), true);
  const rows = new Map<string, { y: number; height: number }>();
  let y = 0;
  for (const item of listed) {
    const height = item.kind === 'status' ? 60 : ROW;
    rows.set(item.id, { y, height });
    y += height;
  }
  return { listed, rows, list: { x: 16, y: 100, width: 300, height: y } };
}
/** A drag of `id` in the default list let go at `fraction` of the height of the listed row `row`, from its top. */
function dropOnRow(id: string, row: string, fraction: number) {
  const s = screen();
  const { rows, list } = laidOut();
  const frame = rows.get(row);
  if (frame === undefined) throw new Error(`the default list has no row ${row}`);
  liftTag(s.state, s.deps, id);
  const finger = { x: list.x + 100, y: list.y + frame.y + fraction * frame.height };
  const wrote = dropTag(s.state, s.deps, id, finger, list, rows);
  return { wrote, writes: s.writes, announced: s.announced };
}

test('a drop on the lower half of the last row puts the entry last, after that row: nothing else reaches the end', () => {
  const { listed, rows, list } = laidOut();
  expect(list.height).toBe([...rows.values()].reduce((sum, row) => sum + row.height, 0));
  const last = listed[listed.length - 1];
  if (last === undefined) throw new Error('the default list lists no row');
  const d = dropOnRow('favorite', last.id, 0.75);
  expect(d.wrote).toBe(true);
  expect(ids(d.writes[0])).toEqual(defaultIdsWith('favorite', null));
  expect(d.announced).toEqual([['favorite', listed.length - 1]]);
});

test('a drop on the upper half of the last row puts the entry just before that row', () => {
  const { listed } = laidOut();
  const last = listed[listed.length - 1];
  if (last === undefined) throw new Error('the default list lists no row');
  const d = dropOnRow('favorite', last.id, 0.25);
  expect(d.wrote).toBe(true);
  expect(ids(d.writes[0])).toEqual(defaultIdsWith('favorite', last.id));
  expect(d.announced).toEqual([['favorite', listed.length - 2]]);
});

test('a drop on either half of a row other than the last puts the entry just before that row', () => {
  for (const fraction of [0.25, 0.75]) {
    const d = dropOnRow('favorite', 'testing', fraction);
    expect(d.wrote).toBe(true);
    expect(ids(d.writes[0])).toEqual(defaultIdsWith('favorite', 'testing'));
  }
});

/** The default list's entries, stored, in the order `order` (ids of the default list). */
function heldOf(order: readonly string[]): unknown[] {
  const items = defaultTagListItems();
  return storedTagListItems(
    order.map((id) => {
      const item = items.find((candidate) => candidate.id === id);
      if (item === undefined) throw new Error(`the default list has no ${id}`);
      return item;
    }),
  );
}
/**
 * The default list after Move Up on No tag: No tag joins Type as its last entry, so it is the last row and only its
 * separator follows it, before a section that lists nothing.
 */
const NO_TAG_UP = defaultIdsWith('untagged', 'separator-type-untagged');

/** Lifts the last row of `held` and lets it go on that row at each of `fractions` of its height, from its top. */
function holdLastRow(held: unknown[], grouping: boolean, fractions: readonly number[]) {
  const s = screen(100, held, null, grouping);
  const last = s.listed.length - 1;
  const id = s.listed[last]?.id;
  if (id === undefined) throw new Error('the list lists no row');
  const wrote = fractions.map((fraction) => {
    liftTag(s.state, s.deps, id);
    return dropTag(s.state, s.deps, id, s.at(last, fraction), s.list, s.rows);
  });
  return { id, wrote, writes: s.writes, announced: s.announced };
}

test('a hold on the last row let go on its own lower half, with an empty section below it, writes nothing', () => {
  for (const grouping of [true, false]) {
    // Three quarters down the row, and its lower edge, which is the list's.
    const h = holdLastRow(heldOf(NO_TAG_UP), grouping, [0.75, 1]);
    expect(h.id).toBe('untagged');
    expect(h.wrote).toEqual([false, false]);
    expect(h.writes.length).toBe(0);
    expect(h.announced).toEqual([]);
  }
});

test('a hold on the last row let go on its own upper half or its middle, with an empty section below it, writes nothing', () => {
  for (const grouping of [true, false]) {
    const h = holdLastRow(heldOf(NO_TAG_UP), grouping, [0.25, 0.5]);
    expect(h.id).toBe('untagged');
    expect(h.wrote).toEqual([false, false]);
    expect(h.writes.length).toBe(0);
    expect(h.announced).toEqual([]);
  }
});

test('a hold on the last row let go on either half of it, with nothing below it, writes nothing', () => {
  for (const grouping of [true, false]) {
    const h = holdLastRow(storedTagListItems(defaultTagListItems()), grouping, [0.25, 0.75, 1]);
    expect(h.id).toBe('untagged');
    expect(h.wrote).toEqual([false, false, false]);
    expect(h.writes.length).toBe(0);
    expect(h.announced).toEqual([]);
  }
});

test('another row dropped on the lower half of the last row, with an empty section below it, still goes last', () => {
  for (const grouping of [true, false]) {
    const s = screen(100, heldOf(NO_TAG_UP), null, grouping);
    const last = s.listed.length - 1;
    liftTag(s.state, s.deps, 'favorite');
    expect(dropTag(s.state, s.deps, 'favorite', s.at(last, 0.75), s.list, s.rows)).toBe(true);
    // After the last row, before the separator of the section that lists nothing.
    expect(ids(s.writes[0])).toEqual(idsWith(NO_TAG_UP, 'favorite', 'separator-type-untagged'));
    expect(s.announced).toEqual([['favorite', last]]);
  }
});
