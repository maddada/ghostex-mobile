/**
 * Run with `bun test src/contract/sessionTagList.test.ts`. The Session Tags list with its six status entries: how a
 * stored list is read and written back, what Tag As and the tag filter offer, and every move the phone's Settings make
 * (drop, Move Up, Move Down, Move to top) through the one reorder function. Expectations come from the requirements.
 */

// A type-only import, which Bun drops: it loads nothing before the mocks below.
import type { TagListItem, TagListMove } from './sessionTagList';

// A `!` in these cases marks a move the case expects to happen (`moveListedTagItem` and `moveHeldTagItem` give null
// when nothing moves) or an entry the listed list has, and an `as const` keeps literal types; neither checks anything
// at run time. Were such a move null or such an entry missing, the case fails at the latest where it is next read (a
// TypeError), on that line or a later one.

// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types). The
// mocks stand in for React Native's icon components, which the tag catalog reaches and Bun cannot load; the module
// under test is imported after them.
type Matchers = {
  toBe(expected: unknown): void;
  toEqual(expected: unknown): void;
  toBeNull(): void;
  not: Matchers;
};
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => Matchers;
declare const jest: { mock(specifier: string, factory: () => unknown): void };

import { reactNative } from '../../test/setup';

const noop = () => null;
const mockModule = jest.mock;
mockModule('react-native', () => ({
  ...reactNative,
  Platform: { OS: 'ios', select: (options: { ios?: unknown; default?: unknown }) => options.ios ?? options.default },
  StyleSheet: { ...reactNative.StyleSheet, create: (styles: unknown) => styles },
}));

const {
  defaultTagListItems,
  enabledVisibleTagFilters,
  enabledVisibleTagIds,
  listedPosition,
  listedTagItems,
  moveHeldTagItem,
  moveListedTagItem,
  normalizeTagListItems,
  storedTagListItems,
  switchHeldTagItem,
} = await import('./sessionTagList');

const CATALOG = { tags: {}, order: [] };
/** The six status entries' stored ids in their default order, as the shared contract fixes them. */
const STATUSES = [
  'status-needs-you',
  'status-question',
  'status-error',
  'status-finished',
  'status-working',
  'status-idle',
];
const status = (id: string, enabled = true, visible = true) => ({ id, type: 'status', enabled, visible });
const tag = (id: string, enabled = true, visible = true) => ({ id, type: 'tag', tag: id, enabled, visible });
const separator = (id: string) => ({ id, type: 'separator', enabled: true, visible: true });
const ids = (items: ReadonlyArray<{ id: string }>) => items.map((item) => item.id);

test('the first-run list starts with the six status entries in the default order, the old defaults after', () => {
  const items = normalizeTagListItems(null, null);
  expect(ids(items).slice(0, 6)).toEqual([
    'status-needs-you',
    'status-question',
    'status-error',
    'status-finished',
    'status-working',
    'status-idle',
  ]);
  expect(items.slice(0, 6).every((item) => item.kind === 'status' && item.enabled && item.visible)).toBe(true);
  // Bug stays off by default, as before.
  expect(items.find((item) => item.id === 'bug')).toEqual({ id: 'bug', kind: 'tag', enabled: false, visible: false });
});

test('status entries in the middle keep their places and flags through a write-back; Tag As offers none', () => {
  const stored = [
    tag('favorite'),
    status('status-working', false, false),
    tag('bug', true, true),
    status('status-needs-you'),
    separator('separator-priority-progress'),
    status('status-question'),
    status('status-error'),
    status('status-finished', true, false),
    status('status-idle'),
    tag('todo', false, false),
  ];
  const once = normalizeTagListItems(stored, CATALOG);
  const again = normalizeTagListItems(storedTagListItems(once), CATALOG);
  expect(again).toEqual(once);
  expect(ids(once).slice(0, 10)).toEqual(ids(stored));
  expect(once[1]).toEqual({ id: 'status-working', kind: 'status', enabled: false, visible: false });
  expect(once[7]).toEqual({ id: 'status-finished', kind: 'status', enabled: true, visible: false });
  expect(storedTagListItems(once)[1]).toEqual({ id: 'status-working', type: 'status', enabled: false, visible: false });
  const offered = enabledVisibleTagIds(stored, CATALOG, []);
  const all = [...offered.builtins.flat(), ...offered.custom];
  for (const id of STATUSES) expect(all.includes(id)).toBe(false);
  expect(all.includes('bug')).toBe(true);
});

test('the tag filter never offers a status entry', () => {
  const filters = enabledVisibleTagFilters(normalizeTagListItems(null, null), null);
  for (const id of STATUSES) expect(filters.includes(id)).toBe(false);
  expect(filters.includes('untagged')).toBe(true);
});

test('a stored list without status entries keeps every entry, its relative place and its flags', () => {
  const stored = [
    tag('bug', true, true),
    tag('favorite', false, true),
    separator('separator-type-untagged'),
    { id: 'untagged', type: 'untagged', enabled: false, visible: false },
    tag('design'),
  ];
  const items = normalizeTagListItems(stored, CATALOG);
  expect(ids(items).slice(0, 6)).toEqual(STATUSES);
  expect(items.slice(6, 11)).toEqual([
    { id: 'bug', kind: 'tag', enabled: true, visible: true },
    { id: 'favorite', kind: 'tag', enabled: false, visible: true },
    { id: 'separator-type-untagged', kind: 'separator', enabled: true, visible: true },
    { id: 'untagged', kind: 'untagged', enabled: false, visible: false },
    { id: 'design', kind: 'tag', enabled: true, visible: true },
  ]);
  expect(normalizeTagListItems(storedTagListItems(items), CATALOG)).toEqual(items);
});

test('a partial status list keeps the entries it has and gets the missing ones at its top', () => {
  const items = normalizeTagListItems([tag('bug'), status('status-error', false, false)], CATALOG);
  expect(ids(items).slice(0, 7)).toEqual([
    'status-needs-you',
    'status-question',
    'status-finished',
    'status-working',
    'status-idle',
    'bug',
    'status-error',
  ]);
  expect(items[6]).toEqual({ id: 'status-error', kind: 'status', enabled: false, visible: false });
});

test('duplicates and unknown entries are dropped as before', () => {
  const items = normalizeTagListItems(
    [status('status-idle'), status('status-idle', false, false), { id: 'status-unknown', type: 'status' }, 7],
    CATALOG,
  );
  expect(items.filter((item) => item.id === 'status-idle')).toEqual([
    { id: 'status-idle', kind: 'status', enabled: true, visible: true },
  ]);
  expect(items.some((item) => item.id === 'status-unknown')).toBe(false);
});

const LIST = normalizeTagListItems(
  [
    status('status-needs-you'),
    status('status-question', false, false),
    separator('separator-priority-progress'),
    status('status-error'),
    tag('bug', true, false),
    status('status-finished'),
    separator('separator-progress-type'),
    status('status-working'),
    status('status-idle'),
  ],
  CATALOG,
);
const flagsById = (items: ReadonlyArray<{ id: string; enabled: boolean; visible: boolean }>) =>
  Object.fromEntries(items.map((item) => [item.id, [item.enabled, item.visible]]));

test('a drop, Move Up, Move Down and Move to top keep the same entries and flags in the new order', () => {
  const drop = moveListedTagItem(LIST, 'status-working', { before: 'status-finished' }, true)!;
  const up = moveListedTagItem(LIST, 'bug', 'up', true)!;
  const down = moveListedTagItem(LIST, 'status-question', 'down', true)!;
  const top = moveListedTagItem(LIST, 'status-idle', 'top', true)!;
  for (const next of [drop, up, down, top]) {
    expect(ids(next).slice().sort()).toEqual(ids(LIST).slice().sort());
    expect(flagsById(next)).toEqual(flagsById(LIST));
  }
  const listedOf = (items: typeof LIST) => ids(listedTagItems(items, true)).slice(0, 7);
  expect(listedOf(drop)).toEqual([
    'status-needs-you',
    'status-question',
    'status-error',
    'bug',
    'status-working',
    'status-finished',
    'status-idle',
  ]);
  expect(listedOf(up)).toEqual([
    'status-needs-you',
    'status-question',
    'bug',
    'status-error',
    'status-finished',
    'status-working',
    'status-idle',
  ]);
  // Move Down past the separator after Question: Question joins the next section as its first entry, its row stays.
  expect(ids(down).slice(0, 4)).toEqual([
    'status-needs-you',
    'separator-priority-progress',
    'status-question',
    'status-error',
  ]);
  expect(listedOf(down)).toEqual([
    'status-needs-you',
    'status-question',
    'status-error',
    'bug',
    'status-finished',
    'status-working',
    'status-idle',
  ]);
  expect(listedOf(top)[0]).toBe('status-idle');
});

test('every separator keeps its order in the stored list; only the moved entry changes place', () => {
  for (const [id, move, position] of [
    ['status-working', 'top', 0],
    ['status-needs-you', { before: 'status-working' }, 4],
    ['bug', { before: 'status-question' }, 1],
  ] as const) {
    const next = moveListedTagItem(LIST, id, move, true)!;
    expect(next.filter((item) => item.id !== id)).toEqual(LIST.filter((item) => item.id !== id));
    expect(ids(listedTagItems(next, true))[position]).toBe(id);
  }
});

test('with grouping off the hidden status entries keep their places while hand tags move', () => {
  const listed = ids(listedTagItems(LIST, false));
  expect(listed.some((id) => id.startsWith('status-'))).toBe(false);
  const next = moveListedTagItem(LIST, 'design', 'top', false)!;
  expect(next.filter((item) => item.id !== 'design')).toEqual(LIST.filter((item) => item.id !== 'design'));
  expect(ids(listedTagItems(next, false))[0]).toBe('design');
});

test('a move past either end, to its own place or of an unlisted entry writes nothing', () => {
  const listed = listedTagItems(LIST, true);
  expect(moveListedTagItem(LIST, listed[0]!.id, 'up', true)).toBeNull();
  expect(moveListedTagItem(LIST, listed[listed.length - 1]!.id, 'down', true)).toBeNull();
  expect(moveListedTagItem(LIST, 'bug', { before: 'bug' }, true)).toBeNull();
  expect(moveListedTagItem(LIST, 'separator-priority-progress', 'top', true)).toBeNull();
  expect(moveListedTagItem(LIST, 'status-idle', 'top', false)).toBeNull();
});

test('The default list round-trips unchanged', () => {
  expect(normalizeTagListItems(storedTagListItems(defaultTagListItems()), CATALOG)).toEqual(defaultTagListItems());
});

test('a move keeps held entries the selected computer does not know, in place and as held', () => {
  // A custom tag from another computer, held first and switched off, that this computer's (empty) catalog lacks, and a
  // separator this app does not know, after the eighth entry.
  const custom = { id: 'custom-release', type: 'tag', tag: 'custom-release', enabled: false, visible: false };
  const separator = { id: 'separator-from-a-newer-app', type: 'separator', enabled: true, visible: true };
  const known = storedTagListItems(defaultTagListItems());
  const held = [custom, ...known.slice(0, 8), separator, ...known.slice(8)];
  const read = normalizeTagListItems(held, CATALOG);
  expect(ids(read).includes('custom-release')).toBe(false);
  const next = moveHeldTagItem(held, CATALOG, 'status-working', 'top', true)!;
  expect(next.length).toBe(held.length);
  expect(next[0]).toEqual(custom);
  expect(next[9]).toEqual(separator);
  const after = normalizeTagListItems(next, CATALOG);
  expect(ids(listedTagItems(after, true))[0]).toBe('status-working');
  expect(flagsById(after)).toEqual(flagsById(read));
  // Nothing moves: nothing to save. Without a held list, the move saves the list as read.
  expect(moveHeldTagItem(held, CATALOG, 'status-needs-you', 'top', true)).toBeNull();
  expect(moveHeldTagItem(null, CATALOG, 'status-working', 'top', true)).toEqual(
    storedTagListItems(moveListedTagItem(defaultTagListItems(), 'status-working', 'top', true)!),
  );
});

/**
 * A held list with a custom tag this computer's (empty) catalog lacks, first and switched off, and a separator this app
 * does not know after the eighth entry: both are entries another computer may still know.
 */
function heldWithUnknownEntries() {
  const custom = { id: 'custom-release', type: 'tag', tag: 'custom-release', enabled: false, visible: false };
  const separator = { id: 'separator-from-a-newer-app', type: 'separator', enabled: true, visible: true };
  const known = storedTagListItems(defaultTagListItems());
  return [custom, ...known.slice(0, 8), separator, ...known.slice(8)];
}
/** `held` (stored entries) with only entry `id`'s two switches set to `shown`. */
const switched = (held: readonly unknown[], id: string, shown: boolean) =>
  held.map((entry) =>
    typeof entry === 'object' && entry !== null && 'id' in entry && entry.id === id
      ? { ...entry, enabled: shown, visible: shown }
      : entry,
  );

test("a tag's switch saves the held list with only that entry changed, keeping entries the computer does not know", () => {
  const held = heldWithUnknownEntries();
  expect(switchHeldTagItem(held, CATALOG, 'bug', true)).toEqual(switched(held, 'bug', true));
  expect(switchHeldTagItem(held, CATALOG, 'favorite', false)).toEqual(switched(held, 'favorite', false));
});

test("a status entry's switch saves the held list the same way", () => {
  const held = heldWithUnknownEntries();
  expect(switchHeldTagItem(held, CATALOG, 'status-error', false)).toEqual(switched(held, 'status-error', false));
});

test("a custom tag's switch saves the held list the same way when the selected computer knows the tag", () => {
  const review = { id: 'custom-review', type: 'tag', tag: 'custom-review', enabled: false, visible: false };
  const catalog = {
    order: ['custom-review'],
    tags: { 'custom-review': { tagId: 'custom-review', name: 'Review', icon: 'server', color: '#3366cc' } },
  };
  // Held among the hand tags, not last, so that a switch which also moved it would be seen.
  const base = heldWithUnknownEntries();
  const held = [...base.slice(0, 12), review, ...base.slice(12)];
  const next = switchHeldTagItem(held, catalog, 'custom-review', true);
  expect(next.length).toBe(held.length);
  expect(next[12]).toEqual({ ...review, enabled: true, visible: true });
  expect(next).toEqual(switched(held, 'custom-review', true));
});

test("No tag's switch saves the held list the same way", () => {
  const held = heldWithUnknownEntries();
  expect(switchHeldTagItem(held, CATALOG, 'untagged', false)).toEqual(switched(held, 'untagged', false));
});

test('without a held list, a switch saves the list as read with that entry changed', () => {
  expect(switchHeldTagItem(null, CATALOG, 'bug', true)).toEqual(
    switched(storedTagListItems(defaultTagListItems()), 'bug', true),
  );
});

// Only the moved entry changes place. A section is the run of stored entries between two separators; the page draws no
// separator. The cases below write each expected list as the held list with the moved entry taken out and put back
// before a named entry, which is how the requirement states each move.

/** The id of a stored entry, or '' for one without a string id. */
const idOf = (entry: unknown): string =>
  typeof entry === 'object' && entry !== null && 'id' in entry && typeof entry.id === 'string' ? entry.id : '';
/** `list` with the entry `id` taken out and put back just before the entry `before`, or at the end for `null`. */
function movedBefore<T>(list: readonly T[], key: (entry: T) => string, id: string, before: string | null): T[] {
  const entry = list.find((candidate) => key(candidate) === id);
  if (entry === undefined) throw new Error(`the list has no ${id}`);
  const rest = list.filter((candidate) => candidate !== entry);
  const at = before === null ? rest.length : rest.findIndex((candidate) => key(candidate) === before);
  if (at < 0) throw new Error(`the list has no ${before}`);
  return [...rest.slice(0, at), entry, ...rest.slice(at)];
}
const same = (id: string) => id;
const DEFAULT_IDS = ids(defaultTagListItems());
/** The default list's stored entries in the order `order` (ids of the default list). */
function heldOf(order: readonly string[]): unknown[] {
  const byId = new Map(storedTagListItems(defaultTagListItems()).map((entry) => [idOf(entry), entry]));
  return order.map((id) => {
    const entry = byId.get(id);
    if (entry === undefined) throw new Error(`the default list has no ${id}`);
    return entry;
  });
}
/** The stored ids after `move` of `id` in the held list `held`; fails when nothing moves. */
function heldMove(held: unknown[], id: string, move: TagListMove, grouping: boolean): string[] {
  const next = moveHeldTagItem(held, CATALOG, id, move, grouping);
  if (next === null) throw new Error(`moving ${id} moved nothing`);
  return next.map(idOf);
}

test('Move Up and Move Down inside a section step past one listed neighbour; a hidden entry between stays', () => {
  const held = heldOf(DEFAULT_IDS);
  expect(heldMove(held, 'low-priority', 'up', true)).toEqual(
    movedBefore(DEFAULT_IDS, same, 'low-priority', 'high-priority'),
  );
  expect(heldMove(held, 'high-priority', 'down', true)).toEqual(
    movedBefore(DEFAULT_IDS, same, 'high-priority', 'separator-priority-progress'),
  );
  // Grouping off: Idle, not listed, stands between High Priority and Low Priority and keeps its place among the others.
  const order = movedBefore(DEFAULT_IDS, same, 'status-idle', 'low-priority');
  const hidden = heldOf(order);
  expect(heldMove(hidden, 'high-priority', 'down', false)).toEqual(
    movedBefore(order, same, 'high-priority', 'separator-priority-progress'),
  );
  expect(heldMove(hidden, 'low-priority', 'up', false)).toEqual(
    movedBefore(order, same, 'low-priority', 'high-priority'),
  );
});

test("past a section's edge, Move Down and Move Up join the next section, crossing exactly one separator", () => {
  const held = heldOf(DEFAULT_IDS);
  // Low Priority, last of Priority, becomes the first of Progress; Todo, first of Progress, the last of Priority.
  expect(heldMove(held, 'low-priority', 'down', true)).toEqual(movedBefore(DEFAULT_IDS, same, 'low-priority', 'todo'));
  expect(heldMove(held, 'todo', 'up', true)).toEqual(
    movedBefore(DEFAULT_IDS, same, 'todo', 'separator-priority-progress'),
  );
  // The Type section emptied (its tags held after No tag): two separators stand between Done and No tag.
  const order = [
    ...DEFAULT_IDS.slice(0, DEFAULT_IDS.indexOf('research')),
    'separator-type-untagged',
    'untagged',
    'research',
    'bug',
    'feature',
    'design',
  ];
  const twoEdges = heldOf(order);
  expect(heldMove(twoEdges, 'done', 'down', true)).toEqual(movedBefore(order, same, 'done', 'separator-type-untagged'));
  expect(heldMove(twoEdges, 'untagged', 'up', true)).toEqual(
    movedBefore(order, same, 'untagged', 'separator-type-untagged'),
  );
  // Grouping off, Idle hidden between Low Priority and the separator: Low Priority crosses it and the separator only.
  const hiddenOrder = movedBefore(DEFAULT_IDS, same, 'status-idle', 'separator-priority-progress');
  expect(heldMove(heldOf(hiddenOrder), 'low-priority', 'down', false)).toEqual(
    movedBefore(hiddenOrder, same, 'low-priority', 'todo'),
  );
});

// At the list's ends a section edge counts too when the section beyond it lists nothing: the entry crosses that one
// separator into the empty section, so the opposite move brings it back to its row and its section (among entries the
// page does not list, its stored place can differ).

test('with the default list, No tag Move Up and then Move Down give the default list again (grouping on and off)', () => {
  for (const grouping of [true, false]) {
    // No tag, alone in the last section, joins Type as its last entry; the last section is left empty.
    const up = heldMove(heldOf(DEFAULT_IDS), 'untagged', 'up', grouping);
    expect(up).toEqual(movedBefore(DEFAULT_IDS, same, 'untagged', 'separator-type-untagged'));
    expect(heldMove(heldOf(up), 'untagged', 'down', grouping)).toEqual(DEFAULT_IDS);
  }
});

test('at the top with grouping off, Favorite alone in the first section: Move Down and then Move Up give the list again', () => {
  // High Priority and Low Priority held after the first separator: Favorite is the first section's only listed entry,
  // after the status entries, which grouping off does not list.
  const order = movedBefore(movedBefore(DEFAULT_IDS, same, 'high-priority', 'todo'), same, 'low-priority', 'todo');
  expect(order.slice(6, 10)).toEqual(['favorite', 'separator-priority-progress', 'high-priority', 'low-priority']);
  const down = heldMove(heldOf(order), 'favorite', 'down', false);
  expect(down).toEqual(movedBefore(order, same, 'favorite', 'high-priority'));
  expect(heldMove(heldOf(down), 'favorite', 'up', false)).toEqual(order);
});

test('a section left empty at either end is entered again: by Move Down at the bottom, by Move Up at the top', () => {
  // Bottom, grouping on: No tag leaves the last section by Move Up and goes to the top; Design is then the last row
  // and Move Down puts it after the separator, into the empty section.
  const emptied = heldMove(heldOf(DEFAULT_IDS), 'untagged', 'up', true);
  const atTop = heldMove(heldOf(emptied), 'untagged', 'top', true);
  expect(heldMove(heldOf(atTop), 'design', 'down', true)).toEqual(movedBefore(atTop, same, 'design', null));
  // Top, grouping off: Low Priority, High Priority and Favorite each leave the first section by Move Down, which
  // leaves it with only the status entries, which grouping off does not list; Move Up of Favorite enters it again.
  let list = DEFAULT_IDS;
  for (const id of ['low-priority', 'high-priority', 'favorite']) list = heldMove(heldOf(list), id, 'down', false);
  expect(list.slice(6, 10)).toEqual(['separator-priority-progress', 'favorite', 'high-priority', 'low-priority']);
  expect(heldMove(heldOf(list), 'favorite', 'up', false)).toEqual(
    movedBefore(list, same, 'favorite', 'separator-priority-progress'),
  );
});

test("at the end of the list, Move Down and `'end'` of the last row's own entry cross only the nearest of two separators", () => {
  // Type's separator and No tag's both after No tag: the last two sections are empty.
  const order = [
    ...DEFAULT_IDS.filter((id) => id !== 'separator-progress-type' && id !== 'separator-type-untagged'),
    'separator-progress-type',
    'separator-type-untagged',
  ];
  const expected = movedBefore(order, same, 'untagged', 'separator-type-untagged');
  expect(heldMove(heldOf(order), 'untagged', 'down', true)).toEqual(expected);
  expect(heldMove(heldOf(order), 'untagged', 'end', true)).toEqual(expected);
  // At the top the same, grouping off: both separators of Priority and Progress before Favorite, after the status
  // entries; Move Up crosses the nearer one only.
  const topOrder = [
    ...DEFAULT_IDS.slice(0, 6),
    'separator-progress-type',
    'separator-priority-progress',
    ...DEFAULT_IDS.slice(6).filter((id) => id !== 'separator-progress-type' && id !== 'separator-priority-progress'),
  ];
  expect(heldMove(heldOf(topOrder), 'favorite', 'up', false)).toEqual(
    movedBefore(topOrder, same, 'favorite', 'separator-priority-progress'),
  );
});

test("`'end'` of the last row's own entry, with only a separator below, enters that section as Move Down does", () => {
  const up = heldMove(heldOf(DEFAULT_IDS), 'untagged', 'up', true);
  expect(heldMove(heldOf(up), 'untagged', 'end', true)).toEqual(DEFAULT_IDS);
  // With nothing below the last row, it stays: nothing to write.
  expect(moveHeldTagItem(heldOf(DEFAULT_IDS), CATALOG, 'untagged', 'end', true)).toBeNull();
});

test('Move to top puts the entry just before the first listed entry', () => {
  const held = heldOf(DEFAULT_IDS);
  expect(heldMove(held, 'testing', 'top', true)).toEqual(movedBefore(DEFAULT_IDS, same, 'testing', 'status-needs-you'));
  // Grouping off: the status entries are not listed and stay above it.
  expect(heldMove(held, 'testing', 'top', false)).toEqual(movedBefore(DEFAULT_IDS, same, 'testing', 'favorite'));
});

test("a drop puts the entry just before the row it lands on, in that row's section; below the last row, last", () => {
  const held = heldOf(DEFAULT_IDS);
  expect(heldMove(held, 'status-needs-you', { before: 'todo' }, true)).toEqual(
    movedBefore(DEFAULT_IDS, same, 'status-needs-you', 'todo'),
  );
  expect(heldMove(held, 'design', { before: 'favorite' }, true)).toEqual(
    movedBefore(DEFAULT_IDS, same, 'design', 'favorite'),
  );
  expect(heldMove(held, 'favorite', 'end', true)).toEqual(movedBefore(DEFAULT_IDS, same, 'favorite', null));
  // On the row just below its own, the entry already stands before that row: nothing moves.
  expect(moveHeldTagItem(held, CATALOG, 'favorite', { before: 'high-priority' }, true)).toBeNull();
  expect(moveHeldTagItem(held, CATALOG, 'untagged', 'end', true)).toBeNull();
});

test("the default list's example: Testing to top leaves Low Priority in Priority and every other entry in its section", () => {
  const sections = (order: readonly string[]) => {
    let section = 0;
    return new Map(order.map((id) => [id, id.startsWith('separator-') ? section++ : section]));
  };
  const before = sections(DEFAULT_IDS);
  for (const grouping of [true, false]) {
    const after = sections(heldMove(heldOf(DEFAULT_IDS), 'testing', 'top', grouping));
    expect(after.get('low-priority')).toBe(0);
    for (const id of DEFAULT_IDS) if (id !== 'testing') expect([id, after.get(id)]).toEqual([id, before.get(id)]);
  }
});

test('a move keeps held entries the catalog lacks in their order among the others and drops repeats as before', () => {
  const custom = { id: 'custom-release', type: 'tag', tag: 'custom-release', enabled: false, visible: false };
  const newer = { id: 'separator-from-a-newer-app', type: 'separator', enabled: true, visible: true };
  const base = heldOf(DEFAULT_IDS);
  const at = (id: string) => DEFAULT_IDS.indexOf(id);
  // The custom tag between High Priority and Low Priority, the newer separator after Bug, a repeat of Todo at the end.
  const repeat = { id: 'todo', type: 'tag', tag: 'todo', enabled: true, visible: true };
  const held = [
    ...base.slice(0, at('low-priority')),
    custom,
    ...base.slice(at('low-priority'), at('bug') + 1),
    newer,
    ...base.slice(at('bug') + 1),
    repeat,
  ];
  const kept = held.slice(0, -1);
  expect(moveHeldTagItem(held, CATALOG, 'high-priority', 'down', true)).toEqual(
    movedBefore(kept, idOf, 'high-priority', 'separator-priority-progress'),
  );
  expect(moveHeldTagItem(held, CATALOG, 'low-priority', 'up', true)).toEqual(
    movedBefore(kept, idOf, 'low-priority', 'high-priority'),
  );
  expect(moveHeldTagItem(held, CATALOG, 'feature', 'up', true)).toEqual(movedBefore(kept, idOf, 'feature', 'bug'));
});

test('after a move across a separator, the announced place is where the row now stands among the listed rows', () => {
  const held = heldOf(DEFAULT_IDS);
  const listedBefore = ids(listedTagItems(normalizeTagListItems(held, CATALOG), true));
  const next = moveHeldTagItem(held, CATALOG, 'low-priority', 'down', true);
  if (next === null) throw new Error('Move Down moved nothing');
  const listedAfter = ids(listedTagItems(normalizeTagListItems(next, CATALOG), true));
  // Low Priority joined Progress as its first entry: still the ninth row, right above Todo.
  expect(listedPosition(next, CATALOG, 'low-priority', true)).toBe(listedBefore.indexOf('low-priority'));
  expect(listedPosition(next, CATALOG, 'low-priority', true)).toBe(listedAfter.indexOf('low-priority'));
  expect(listedAfter[listedPosition(next, CATALOG, 'low-priority', true) + 1]).toBe('todo');
});

// Random lists. A small seeded generator (mulberry32) makes every run check the same lists, in any file order.
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PROPERTY_CATALOG = {
  order: ['custom-review', 'custom-ship'],
  tags: {
    'custom-review': { tagId: 'custom-review', name: 'Review', icon: 'server', color: '#3366cc' },
    'custom-ship': { tagId: 'custom-ship', name: 'Ship', icon: 'server', color: '#33cc66' },
  },
};

/**
 * One random case: every default entry and both known custom tags in a shuffled order with random switches, plus up
 * to three entries the catalog lacks (a custom tag or a separator of a newer app) and up to two repeats (a later copy
 * of an entry, with other switches) at random places; grouping on or off; a listed entry and a random move of it. In a
 * third of the cases a known separator is put first, in another third last, so that the section at that end lists
 * nothing; in half of those the moved entry is the listed entry next to that empty section.
 */
function randomCase(next: () => number) {
  const pick = <T>(list: readonly T[]): T => {
    const value = list[Math.floor(next() * list.length)];
    if (value === undefined) throw new Error('pick from an empty list');
    return value;
  };
  const insert = (list: unknown[], entry: unknown, from = 0) =>
    list.splice(from + Math.floor(next() * (list.length - from + 1)), 0, entry);
  const known: unknown[] = [...storedTagListItems(defaultTagListItems()), tag('custom-review'), tag('custom-ship')].map(
    (entry) => ({ ...(typeof entry === 'object' ? entry : {}), enabled: next() < 0.7, visible: next() < 0.7 }),
  );
  for (let i = known.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [known[i], known[j]] = [known[j], known[i]];
  }
  const ends = next();
  const end = ends < 1 / 3 ? 'first' : ends < 2 / 3 ? 'last' : null;
  if (end !== null) {
    const edge = pick(known.filter((entry) => idOf(entry).startsWith('separator-')));
    known.splice(known.indexOf(edge), 1);
    if (end === 'first') known.unshift(edge);
    else known.push(edge);
  }
  const held = [...known];
  const unread = new Set<unknown>();
  for (let n = Math.floor(next() * 4); n > 0; n--) {
    const entry = next() < 0.5 ? tag(`custom-gone-${n}`, false, true) : separator(`separator-newer-${n}`);
    unread.add(entry);
    insert(held, entry);
  }
  for (let n = Math.floor(next() * 3); n > 0; n--) {
    const at = Math.floor(next() * held.length);
    const original = held[at];
    const copy = { ...(typeof original === 'object' ? original : {}), enabled: true, visible: false };
    unread.add(copy);
    insert(held, copy, at + 1);
  }
  const grouping = next() < 0.5;
  const listed = ids(listedTagItems(normalizeTagListItems(held, PROPERTY_CATALOG), grouping));
  const nextToEmpty = end === null || next() < 0.5 ? undefined : end === 'first' ? listed[0] : listed.at(-1);
  const id = nextToEmpty ?? pick(listed);
  const kind = pick(['up', 'down', 'top', 'end', 'before'] as const);
  const move: TagListMove = kind === 'before' ? { before: pick(listed) } : kind;
  // The held list as written back: each repeat dropped, every other entry as held.
  return { held, unread, grouping, id, move, kind, kept: dropRepeats(held) };
}
/** `held` with every later entry of an id already held taken out. */
function dropRepeats(held: readonly unknown[]): unknown[] {
  const seen = new Set<string>();
  return held.filter((entry) => {
    const id = idOf(entry);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

const CASES = 2000;
const randomCases = () => {
  const next = seeded(0x5e9);
  return Array.from({ length: CASES }, () => randomCase(next));
};

test('only the moved entry changes place: every other held entry keeps its order (random lists, grouping on and off)', () => {
  let moved = 0;
  let crossedUnlisted = 0;
  for (const c of randomCases()) {
    const next = moveHeldTagItem(c.held, PROPERTY_CATALOG, c.id, c.move, c.grouping);
    if (next === null) continue;
    moved++;
    const without = (list: readonly unknown[]) => list.filter((entry) => idOf(entry) !== c.id);
    expect(without(next)).toEqual(without(c.kept));
    expect(next.filter((entry) => idOf(entry) === c.id)).toEqual(c.kept.filter((entry) => idOf(entry) === c.id));
    const from = c.kept.findIndex((entry) => idOf(entry) === c.id);
    const to = next.findIndex((entry) => idOf(entry) === c.id);
    const passed = to > from ? c.kept.slice(from + 1, to + 1) : c.kept.slice(to, from);
    const listed = new Set(ids(listedTagItems(normalizeTagListItems(c.held, PROPERTY_CATALOG), c.grouping)));
    if (passed.some((entry) => c.unread.has(entry) || !listed.has(idOf(entry)))) crossedUnlisted++;
  }
  // Each run checks well over a thousand moves, several hundred of them past an entry the page does not list.
  expect(moved > 1000).toBe(true);
  expect(crossedUnlisted > 300).toBe(true);
});

test('each move lands where the requirement puts it, and a move that would not change the list writes nothing (random lists)', () => {
  const landed = { up: 0, down: 0, top: 0, end: 0, before: 0, edge: 0, enter: 0, none: 0 };
  let emptyEnds = 0;
  for (const c of randomCases()) {
    const listed = new Set(ids(listedTagItems(normalizeTagListItems(c.held, PROPERTY_CATALOG), c.grouping)));
    const kept = c.kept;
    const isListed = (index: number) => listed.has(idOf(kept[index]));
    const isEdge = (index: number) => idOf(kept[index]).startsWith('separator-') && !c.unread.has(kept[index]);
    const indexes = kept.map((_, index) => index);
    const from = kept.findIndex((entry) => idOf(entry) === c.id);
    const after = (index: number) => (index + 1 < kept.length ? idOf(kept[index + 1]) : null);
    const first = indexes.find((index) => isListed(index));
    const last = indexes.filter((index) => isListed(index)).pop();
    // A section at either end that lists nothing: a separator before the first listed entry or after the last.
    if (indexes.some((index) => isEdge(index) && (index < (first ?? 0) || index > (last ?? kept.length)))) emptyEnds++;
    // Move Down: just after the listed entry below, or, when separators stand between (or only separators and unlisted
    // entries follow), just after the nearest of them; `undefined` when neither follows.
    const down = (): string | null | undefined => {
      const below = indexes.find((index) => index > from && isListed(index));
      const edge = indexes.find((index) => index > from && index < (below ?? kept.length) && isEdge(index));
      if (edge !== undefined) landed.edge++;
      if (edge !== undefined && below === undefined) landed.enter++;
      const to = edge ?? below;
      return to === undefined ? undefined : after(to);
    };
    // The entry the moved one is put back before (`null`: at the end), or `undefined` when there is nowhere to go.
    let before: string | null | undefined;
    if (c.kind === 'up') {
      const above = indexes.filter((index) => index < from && isListed(index)).pop();
      const edge = indexes.filter((index) => index < from && index > (above ?? -1) && isEdge(index)).pop();
      const to = edge ?? above;
      before = to === undefined ? undefined : idOf(kept[to]);
      if (edge !== undefined) landed.edge++;
      if (edge !== undefined && above === undefined) landed.enter++;
    } else if (c.kind === 'down') {
      before = down();
    } else if (c.kind === 'top') {
      before = first === undefined || first === from ? undefined : idOf(kept[first]);
    } else if (c.kind === 'end') {
      // After the last listed entry; the last listed entry itself moves as Move Down does.
      before = last === undefined ? undefined : last === from ? down() : after(last);
    } else if (typeof c.move === 'object') {
      before = c.move.before === c.id ? undefined : c.move.before;
    }
    const expected = before === undefined ? kept : movedBefore(kept, idOf, c.id, before);
    const unchanged = expected.every((entry, index) => entry === kept[index]);
    const next = moveHeldTagItem(c.held, PROPERTY_CATALOG, c.id, c.move, c.grouping);
    expect(next).toEqual(unchanged ? null : expected);
    if (unchanged) landed.none++;
    else landed[c.kind]++;
  }
  // Every kind of move lands many times, Move Up or Down across a section's edge, into an empty section at either end,
  // and moves of nothing included; many lists have an empty section at either end.
  for (const count of Object.values(landed)) expect(count > 50).toBe(true);
  expect(emptyEnds > 1000).toBe(true);
});

/**
 * `moveListedTagItem` before only the moved entry changed place, verbatim: the listed entries changed places among the
 * listed indexes, every other entry keeping its index. The reference the counter-case property compares with.
 */
function oldMoveListedTagItem(
  items: readonly TagListItem[],
  id: string,
  position: number,
  grouping: boolean,
): TagListItem[] | null {
  const listed = listedTagItems(items, grouping);
  const from = listed.findIndex((item) => item.id === id);
  if (from < 0 || position < 0 || position >= listed.length || position === from) return null;
  const reordered = [...listed];
  reordered.splice(position, 0, ...reordered.splice(from, 1));
  let next = 0;
  return items.map((item) => (listed.includes(item) ? (reordered[next++] ?? item) : item));
}

test('a move past no entry the page does not list saves exactly the list it saved before (random lists)', () => {
  let read = 0;
  let held = 0;
  let passedUnlisted = 0;
  for (const c of randomCases()) {
    const next = moveHeldTagItem(c.held, PROPERTY_CATALOG, c.id, c.move, c.grouping);
    if (next === null) continue;
    const items = normalizeTagListItems(c.held, PROPERTY_CATALOG);
    const moved = moveListedTagItem(items, c.id, c.move, c.grouping);
    const fromHeld = c.kept.findIndex((entry) => idOf(entry) === c.id);
    const toHeld = next.findIndex((entry) => idOf(entry) === c.id);
    const passedHeld = toHeld > fromHeld ? c.kept.slice(fromHeld + 1, toHeld + 1) : c.kept.slice(toHeld, fromHeld);
    if (moved === null) {
      // The list as read does not change: in the held list the entry passed only entries the reading leaves out (a
      // drop on the row just below its own, with such entries between the two).
      expect(passedHeld.length > 0 && passedHeld.every((entry) => c.unread.has(entry))).toBe(true);
      passedUnlisted++;
      continue;
    }
    const isListed = (item: TagListItem | undefined) =>
      item !== undefined && item.kind !== 'separator' && (c.grouping || item.kind !== 'status');
    // In the list as read: the entries the moved one passed are all listed.
    const from = items.findIndex((item) => item.id === c.id);
    const to = moved.findIndex((item) => item.id === c.id);
    const passed = to > from ? items.slice(from + 1, to + 1) : items.slice(to, from);
    if (!passed.every(isListed)) {
      passedUnlisted++;
      continue;
    }
    // The old function, given the listed place the old menu gave for Move Up (the place above), Move Down (the place
    // below) and Move to top (the first); for a drop, which now names the row it lands before, the place it lands at.
    const listed = ids(listedTagItems(items, c.grouping));
    const at = listed.indexOf(c.id);
    const landing = ids(listedTagItems(moved, c.grouping)).indexOf(c.id);
    const position = c.kind === 'up' ? at - 1 : c.kind === 'down' ? at + 1 : c.kind === 'top' ? 0 : landing;
    expect(landing).toBe(position);
    expect(moved).toEqual(oldMoveListedTagItem(items, c.id, position, c.grouping));
    read++;
    // In the held list: no entry the catalog lacks and no repeat between the old and the new place either. The old
    // save kept every such entry at its index and filled the others' indexes in order with the old move, which equals
    // `moved` here.
    const span = [c.kept[fromHeld], ...passedHeld].map((entry) => c.held.indexOf(entry));
    const between = c.held.slice(Math.min(...span), Math.max(...span) + 1);
    if (between.some((entry) => c.unread.has(entry))) continue;
    const oldStored = storedTagListItems(moved);
    let slot = 0;
    expect(next).toEqual(c.kept.map((entry) => (c.unread.has(entry) ? entry : oldStored[slot++])));
    held++;
  }
  // Many moves are compared on the list as read and on the held list, and many others pass a hidden entry.
  expect(read > 300).toBe(true);
  expect(held > 200).toBe(true);
  expect(passedUnlisted > 300).toBe(true);
});
