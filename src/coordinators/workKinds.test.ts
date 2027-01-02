import { kindsOf, ownRowChanges, panelRows, putKind, withOwnRows, type WorkKind } from './workKinds';

// The repo has no types for `bun:test`.
declare const require: (name: string) => any;
const { describe, expect, test } = require('bun:test');

const model = (agent: string, name: string) => ({ agent, model: name, modelLabel: name, effort: 'high' });
const settings: WorkKind[] = [
  { id: 'large', name: 'Large and complex work', models: [model('claude', 'opus'), model('codex', 'sol')] },
  { id: 'own', name: 'Review', when: 'Checking work', models: [model('codex', 'sol')], otherProvider: true },
];

describe("a coordinator's kinds of work", () => {
  test('a row that says the same as Settings again follows it', () => {
    const changed = { ...settings[0]!, mostLeft: true };
    const own = putKind(settings, [], changed);
    expect(panelRows(settings, own).map((row) => row.changed)).toEqual([true, false]);
    expect(putKind(settings, own, { ...changed, mostLeft: false })).toEqual([]);
  });

  test('a kind only there comes last, one left out stays a row', () => {
    const only: WorkKind = { id: 'kind-1', name: 'Photos', models: [], only: true };
    const own = putKind(settings, [only], { ...settings[1]!, unused: true });
    const rows = panelRows(settings, own);
    expect(rows.map((row) => [row.kind.name, row.only, row.changed])).toEqual([
      ['Large and complex work', false, false],
      ['Review', false, true],
      ['Photos', true, false],
    ]);
  });

  test('a computer from before own kinds has the fixed ones with their further models', () => {
    const [opus, sol] = settings[0]!.models;
    const kinds = kindsOf({ work: { large: opus, hard: opus, simple: sol }, then: { large: [sol!] } });
    expect(kinds.map((kind) => [kind.id, kind.models.length])).toEqual([
      ['large', 2],
      ['hard', 1],
      ['simple', 1],
    ]);
  });

  test('the review says each changed row in its own words', () => {
    const before = withOwnRows({});
    const after = withOwnRows({
      work: [{ ...settings[1]!, unused: true }],
      lowUsage: { carryOn: null, choice: 'ask', otherAgent: null },
      computerRules: { S2: { name: 'Studio', rule: 'never' } },
    });
    expect(ownRowChanges(before, after, [], [])).toEqual([
      ['Review', 'As in Settings', 'Not used here'],
      ['When an agent runs low', 'As in Settings', 'Ask me'],
      ['Studio', 'As in Settings', 'Never'],
    ]);
    expect(ownRowChanges(after, after, [], [])).toEqual([]);
  });
});
