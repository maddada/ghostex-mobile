import { foundIn, placeOf, rowsOf, same, wordsOf, type CoordinatorDraft, type MemoryList, type MemoryRow } from './controlPanel';

/** A rule or a note and the list it is in. */
export type Place = { list: MemoryList; row: MemoryRow };

/**
 * What the user did to a rule or note and isn't saved yet: `from` as the computer has it, `to` as the draft has it now
 * (in the other list once it was moved, null once it was removed), and `sent` as the save on its way has it.
 */
export type RowChange = { from: Place; to: Place | null; sent?: Place | null };

/** What was typed in a row that says something else by now, for the user to decide about; `was` as it was before. */
export type Overtaken = { list: MemoryList; was: MemoryRow; text: string };

const samePlace = (one: Place, two: Place) => one.list === two.list && same(one.row, two.row);

/**
 * Whether `there` is still what the user did that with. A time set elsewhere goes well with words typed here, but
 * removing or moving the rule would undo it.
 */
const isAsItWas = (old: MemoryRow, there: MemoryRow, isEdit: boolean) =>
  isEdit ||
  typeof old === 'string' ||
  typeof there === 'string' ||
  (there.when === old.when && there.confirmed === old.confirmed);

/** `changes` once the row at `from` in the draft is at `to`, or is gone. */
export function withChange(changes: readonly RowChange[], from: Place, to: Place | null): RowChange[] {
  // By its id: another device's change of its time may have come in since.
  const isIt = ({ to: now }: RowChange) => now?.list === from.list && placeOf([now.row], from.row) === 0;
  if (changes.some(isIt)) return changes.map((change) => (isIt(change) ? { ...change, to } : change));
  const isSame = to !== null && to.list === from.list && wordsOf(to.row) === wordsOf(from.row);
  return isSame ? [...changes] : [...changes, { from, to }];
}

/** `changes` once the save on its way worked. */
export const afterSave = (changes: readonly RowChange[]): RowChange[] =>
  changes.flatMap(({ from, to, sent }) => {
    if (sent === undefined) return [{ from, to }];
    const isSaved = sent === null || (to !== null && samePlace(sent, to));
    return isSaved ? [] : [{ from: sent, to }];
  });

/** The rules of `draft` that were just added, with the ids they have in `latest`. */
function withNewIds(draft: CoordinatorDraft, latest: CoordinatorDraft): CoordinatorDraft {
  const out = { ...draft };
  for (const list of ['standingRules', 'sharedStandingRules'] as const) {
    const rules = out[list];
    if (!Array.isArray(rules)) continue;
    const taken = new Set(rules.map(({ id }) => id.trim()));
    out[list] = rules.map((rule) => {
      const added =
        rule.id.trim() === ''
          ? latest[list]?.find(({ id, text }) => text === rule.text && !taken.has(id.trim()))
          : undefined;
      if (added === undefined) return rule;
      taken.add(added.id.trim());
      return { ...rule, id: added.id };
    });
  }
  return out;
}

/**
 * CDXC:CoordinatorControl 2027-01-02 WHY:
 * `base` and `draft`, ready to be put on top of `latest`, without what the user did to a rule or note that `latest` has changed or removed since. Put on top as everything else is, an edit took the place of what another device had written there a moment before, a removal took that away, and a move put the old words in the other list, all without a trace.
 * What was typed in one comes back as `overtaken`; `isWithheld` says that a removal or a move wasn't done and is the user's to repeat.
 * SEE-ALSO: apps/desktop/src/app/window/coordinator_control/row_changes.rs (main repo; the same).
 */
export function withoutOvertaken(
  changes: readonly RowChange[],
  base: CoordinatorDraft,
  draft: CoordinatorDraft,
  latest: CoordinatorDraft,
): {
  changes: RowChange[];
  base: CoordinatorDraft;
  draft: CoordinatorDraft;
  overtaken: Overtaken[];
  isWithheld: boolean;
} {
  let mine = draft;
  const kept: RowChange[] = [];
  const overtaken: Overtaken[] = [];
  let isWithheld = false;
  const put = (list: MemoryList, rows: MemoryRow[]) => {
    mine = { ...mine, [list]: rows };
  };
  for (const { from, to } of changes) {
    const { list } = from;
    const at = to === null ? -1 : placeOf(rowsOf(mine, to.list), to.row);
    if (to !== null && at < 0) continue;
    const before = rowsOf(base, list);
    const old = foundIn(before, from.row);
    if (old === null) {
      // One that was added a moment ago and isn't there yet.
      if (to !== null) kept.push({ from, to });
      continue;
    }
    const there = foundIn(rowsOf(latest, list), from.row);
    if (there !== null && wordsOf(there) === wordsOf(from.row) && isAsItWas(old, there, to?.list === list)) {
      const now = to !== null && to.list === list ? to.row : null;
      if (now === null || typeof now === 'string' || typeof there === 'string' || now.id === there.id) {
        kept.push({ from: { list, row: there }, to });
        continue;
      }
      const row = { ...now, id: there.id };
      put(list, rowsOf(mine, list).map((other, place) => (place === at ? row : other)));
      kept.push({ from: { list, row: there }, to: { list, row } });
      continue;
    }
    // As it was before, so that what is there now comes in its place.
    if (to !== null) put(to.list, rowsOf(mine, to.list).filter((_, place) => place !== at));
    // A time set here still counts, for the rule as it is there or for the words once they are added again.
    const time = to === null || typeof to.row === 'string' ? {} : { when: to.row.when };
    const was = typeof old === 'string' ? old : { ...old, ...time };
    const rows = [...rowsOf(mine, list)];
    rows.splice(to?.list === list ? at : before.indexOf(old), 0, there === null ? old : was);
    put(list, rows);
    // Gone on both sides, or saved after all though no answer came.
    const saved = to === null ? null : foundIn(rowsOf(latest, to.list), to.row);
    const isSaved =
      to === null
        ? there === null
        : saved !== null && wordsOf(saved) === wordsOf(to.row) && (to.list === list || there === null);
    if (isSaved) continue;
    if (to !== null && wordsOf(to.row) !== wordsOf(old)) overtaken.push({ list, was, text: wordsOf(to.row) });
    else isWithheld = true;
  }
  return {
    changes: kept,
    base: withNewIds(base, latest),
    draft: withNewIds(mine, latest),
    overtaken,
    isWithheld,
  };
}
