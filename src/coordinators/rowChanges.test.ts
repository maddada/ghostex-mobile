import { rebase, type CoordinatorDraft, type MemoryRow, type StandingRule } from './controlPanel';
import { afterSave, withChange, withoutOvertaken, type Place, type RowChange } from './rowChanges';

// The repo has no types for `bun:test`.
declare const require: (name: string) => any;
const { describe, expect, test } = require('bun:test');

const rule = (id: string, text: string): StandingRule => ({ id, when: 'always', text, confirmed: true });
const own = (row: MemoryRow): Place => ({ list: typeof row === 'string' ? 'memory' : 'standingRules', row });
const shared = (row: MemoryRow): Place => ({
  list: typeof row === 'string' ? 'sharedMemory' : 'sharedStandingRules',
  row,
});
const draft = (...places: Place[]) => {
  const of = (list: Place['list']) => places.filter((place) => place.list === list).map(({ row }) => row);
  return {
    standingRules: of('standingRules'),
    sharedStandingRules: of('sharedStandingRules'),
    memory: of('memory'),
    sharedMemory: of('sharedMemory'),
  } as unknown as CoordinatorDraft;
};
/** What comes out when the user did `to` with `from` while another device put `there` in its place. */
const meet = (from: Place, to: Place | null, there: Place | null) => {
  const beside = own('Beside');
  const latest = draft(...(there === null ? [] : [there]), beside);
  const mine = withoutOvertaken(
    withChange([], from, to),
    draft(from, beside),
    draft(...(to === null ? [] : [to]), beside),
    latest,
  );
  return { ...mine, isTheirs: JSON.stringify(rebase(mine.base, mine.draft, latest)) === JSON.stringify(latest) };
};

describe('a rule or a note both sides changed', () => {
  const old = rule('r1', 'Ask first');
  const newer = rule('r1', 'Never ask');
  const cases: [string, Place, Place | null, Place | null, string | null][] = [
    ['typed, and changed there', own(old), own(rule('r1', 'Ask twice')), own(newer), 'Ask twice'],
    ['typed, and removed there', own(old), own(rule('r1', 'Ask twice')), null, 'Ask twice'],
    ['removed, and changed there', own(old), null, own(newer), null],
    ['moved, and changed there', own(old), shared(rule('', 'Ask first')), own(newer), null],
    ['moved, and removed there', own(old), shared(rule('', 'Ask first')), null, null],
    ['typed and moved, and changed there', own(old), shared(rule('', 'Ask twice')), own(newer), 'Ask twice'],
    ['moved back, and changed there', shared(old), own(rule('', 'Ask first')), shared(newer), null],
    ['a note typed, and changed there', own('Mondays'), own('Tuesdays'), own('Fridays'), 'Tuesdays'],
    ['a note moved, and changed there', own('Mondays'), shared('Mondays'), own('Fridays'), null],
    ['a note typed and moved, and changed there', own('Mondays'), shared('Tuesdays'), own('Fridays'), 'Tuesdays'],
  ];
  for (const [name, from, to, there, typed] of cases)
    test(`${name}: what is there stays, and the user is asked`, () => {
      const met = meet(from, to, there);
      expect([met.isTheirs, met.changes]).toEqual([true, []]);
      expect(met.overtaken.map(({ list, text }) => [list, text])).toEqual(typed === null ? [] : [[from.list, typed]]);
      expect(met.isWithheld).toBe(typed === null);
    });

  test('one that is gone on both sides, or was saved though no answer came, is nobody’s question', () => {
    for (const [from, to, there] of [
      [own(old), null, null],
      [own('Mondays'), null, own('Fridays')],
      [own(old), own(rule('r1', 'Ask twice')), own(rule('r1', 'Ask twice'))],
      [own(old), shared(rule('', 'Ask first')), shared(rule('p4', 'Ask first'))],
      [own('Mondays'), shared('Mondays'), shared('Mondays')],
    ] as [Place, Place | null, Place | null][]) {
      const met = meet(from, to, there);
      expect([met.isTheirs, met.overtaken, met.isWithheld, met.changes]).toEqual([true, [], false, []]);
    }
  });

  test('what nobody else touched is still to be saved', () => {
    for (const to of [null, own(rule('r1', 'Ask twice')), shared(rule('', 'Ask first'))]) {
      const met = meet(own(old), to, own({ ...old, when: 'before-done' }));
      expect([met.isTheirs, met.overtaken, met.isWithheld, met.changes.length]).toEqual([false, [], false, 1]);
    }
  });
});

test('what is done to one again while its save is on its way goes from what was sent', () => {
  const [a, b, c] = [own('A'), own('B'), shared('B')];
  let changes: RowChange[] = withChange([], a, b);
  changes = changes.map((change) => ({ ...change, sent: change.to }));
  expect(afterSave(changes)).toEqual([]);
  changes = withChange(changes, b, c);
  expect(changes).toEqual([{ from: a, to: c, sent: b }]);
  expect(afterSave(changes)).toEqual([{ from: b, to: c }]);
  expect(withChange(afterSave(changes), c, null)).toEqual([{ from: b, to: null }]);
});
