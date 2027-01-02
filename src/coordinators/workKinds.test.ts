import { kindsOf, panelRows, putKind, type WorkKind } from './workKinds';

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

  test("a kind only there without models shows the focused work's until its own are picked", () => {
    const [opus, sol] = settings[0]!.models;
    const all: WorkKind[] = [...settings, { id: 'hard', name: '', models: [sol!, opus!] }];
    const own: WorkKind[] = [{ id: 'case-1', name: 'Shop texts', models: [], only: true }];
    const shown = (rows: WorkKind[]) => panelRows(all, rows).at(-1)!.kind;
    expect(shown(own).models).toEqual([sol, opus]);
    // As this coordinator has them, not as Settings does.
    expect(shown(putKind(all, own, { ...all[2]!, models: [opus!] })).models).toEqual([opus]);
    const renamed = putKind(all, own, { ...shown(own), name: 'Texts' });
    expect(renamed).toEqual([{ ...own[0]!, name: 'Texts' }]);
    const picked = putKind(all, renamed, { ...shown(renamed), models: [opus!] });
    expect(picked).toEqual([{ ...own[0]!, name: 'Texts', models: [opus] }]);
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

  test('a row with other models says what Settings has', () => {
    const [opus, sol] = settings[0]!.models;
    const own = putKind(settings, [], { ...settings[0]!, models: [sol!] });
    expect(panelRows(settings, own).map((row) => row.settings)).toEqual(['opus, sol', undefined]);
    // The same models with another rule have nothing to compare.
    const rule = putKind(settings, [], { ...settings[0]!, models: [opus!, sol!], mostLeft: true });
    const [row] = panelRows(settings, rule);
    expect([row?.changed, row?.settings]).toEqual([true, undefined]);
  });
});
