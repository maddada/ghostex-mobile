import {
  differences,
  givenRows,
  isOwnText,
  latestChanges,
  memoryRows,
  rebase,
  textAt,
  withText,
  type Config,
  type CoordinatorDraft,
  type Panel,
} from './controlPanel';
import { suggested } from './suggestion';

// The repo has no types for `bun:test`.
declare const require: (name: string) => any;
const { describe, expect, test } = require('bun:test');

const rule = (id: string, text: string, confirmed = true) => ({ id, when: 'always' as const, text, confirmed });
const draft: CoordinatorDraft = {
  config: { mode: '', profile: '', sections: {}, workerRules: null, customPrompt: null, extraRules: null } as unknown as Config,
  goal: '',
  instructions: '',
  memory: ['a'],
  firstRequest: '',
  standingRules: [rule('1', 'Mine'), rule('2', 'Heard', false)],
  sharedMemory: ['b'],
  sharedStandingRules: [rule('3', 'Everyone')],
};
const panel: Panel = {
  draft,
  revision: 'r',
  profiles: {},
  pending: {},
  defaults: { workItems: true, extraRules: 'Be brief', sections: [{ id: 'start', label: 'Start & context', body: 'Read.' }] },
  agents: [],
  shared: { allKinds: [] },
  history: [],
};

describe('what a page of the Control panel shows', () => {
  test('what it heard comes first, then what all coordinators have, then its own', () => {
    expect(memoryRows(draft, 'standingRules').map(({ row }) => (typeof row === 'string' ? row : row.text))).toEqual([
      'Heard',
      'Everyone',
      'Mine',
    ]);
    expect(memoryRows(draft, 'memory').map(({ row }) => row)).toEqual(['b', 'a']);
  });

  test('its dot counts what is not as in Settings or waits for the user', () => {
    const changed: CoordinatorDraft = {
      ...draft,
      config: { ...draft.config, workItems: false, sections: { start: 'Read twice.' } },
    };
    expect(['overview', 'models', 'memory', 'playbook'].map((page) => differences(panel, changed, page as 'models'))).toEqual(
      [0, 0, 1, 2],
    );
    expect(differences({ ...panel, pending: { id: 'p' } }, changed, 'overview')).toBe(1);
  });
});

describe('a text of the playbook', () => {
  test('that says what Settings says, or nothing, follows it again', () => {
    const own = withText(panel, draft, 'sections/start', 'Mine.');
    expect([textAt(panel, own, 'sections/start'), isOwnText(panel, own, 'sections/start')]).toEqual(['Mine.', true]);
    expect(withText(panel, own, 'sections/start', 'Read.').config.sections).toEqual({});
    expect(withText(panel, own, 'sections/start', ' ').config.sections).toEqual({});
    expect(withText(panel, draft, 'extraRules', 'Be brief ').config.extraRules).toBe(null);
  });
});

describe('two changes of the same list', () => {
  test('both stay, and one that was taken out stays out', () => {
    const latest = { ...draft, standingRules: [rule('1', 'Mine'), rule('4', 'New there')] };
    const mine = { ...draft, standingRules: [{ ...rule('1', 'Mine, typed') }, rule('2', 'Heard', false)] };
    expect(rebase(draft, mine, latest).standingRules?.map(({ text }) => text)).toEqual(['Mine, typed', 'New there']);
  });

  test('the models of a kind of work are one choice, the rest of the kind goes together', () => {
    const models = ['a', 'b', 'c', 'd', 'e', 'f'].map((model) => ({ agent: 'claude', model, effort: '' }));
    const of = (first: string, more = {}): CoordinatorDraft => ({
      ...draft,
      config: {
        ...draft.config,
        work: [{ id: 'hard', name: '', models: [{ ...models[0]!, model: first }, ...models.slice(1)], ...more }],
      },
    });
    const both = rebase(of('a'), of('mine'), of('theirs', { mostLeft: true }));
    expect(both).toEqual(of('mine', { mostLeft: true }));
    expect(rebase(of('a'), of('a', { mostLeft: true }), of('theirs'))).toEqual(of('theirs', { mostLeft: true }));
  });
});

describe('an older Ghostex', () => {
  const older: Panel = {
    ...panel,
    history: undefined,
    changes: [{ number: 1, at: '', by: 'user', label: 'Work items', isOn: false }],
    pending: { id: 'p', draft: { ...draft, goal: 'x', memory: [] } },
  };

  test('lists the switches it knows and the parts a suggestion changes', () => {
    expect(latestChanges(older).map(({ text }) => text)).toEqual(['Work items turned off']);
    expect(suggested(older)).toEqual([
      { text: 'Goal changed', page: 'overview', words: 'x' },
      { text: 'Note removed: a', page: 'memory', words: '' },
    ]);
  });

  test('says of every change what was there and what comes', () => {
    const model = (name: string) => ({ agent: 'claude', model: name, modelLabel: name, effort: 'high' });
    const large = { id: 'large', name: 'Large', models: [model('opus')] };
    const config = { ...draft.config, work: [], lowUsage: { carryOn: null, choice: null, otherAgent: null } } as Config;
    const next = {
      ...config,
      work: [{ ...large, models: [model('sol'), model('opus')] }],
      lowUsage: { carryOn: null, choice: 'ask', otherAgent: null },
      computerRules: { S2: { name: 'Studio', rule: 'never' } },
      extraRules: 'Be kind',
      mode: 'custom',
      sections: { start: 'Read first.' },
      workItems: false,
      newerThing: { depth: 2 },
    } as unknown as Config;
    const waiting: Panel = {
      ...older,
      shared: { allKinds: [large] },
      draft: { ...draft, config },
      pending: {
        id: 'p',
        draft: {
          ...draft,
          config: next,
          standingRules: [{ ...rule('1', 'Ours'), when: 'before-done' }, rule('2', 'Heard', false)],
          sharedMemory: ['b', 'c'],
        },
      },
    };
    expect(suggested(waiting).map(({ text, words }) => [text, words])).toEqual([
      ['Playbook: Start & context changed', 'Read first.'],
      ['Extra rules changed', 'Be kind'],
      ['Rule changed: Ours', 'Always: Mine → Before marking done: Ours'],
      ['Note added: c', 'All coordinators in this project'],
      ['Kind of work changed: Large and complex work', 'As in Settings → claude · sol · high, claude · opus · high'],
      ['When usage runs low changed', 'When an agent runs low: As in Settings → Ask me'],
      ['Threads on Studio changed', 'As in Settings → Never'],
      ['Work items turned off', ''],
      ['Your own playbook is used', ''],
      ['Control panel changed', 'newerThing depth: – → 2'],
    ]);
    // No row says that only the order is another one.
    const [first, second] = draft.standingRules!;
    const turned = { ...older, pending: { id: 'p', draft: { ...draft, standingRules: [second!, first!] } } };
    expect(suggested(turned).map(({ text, words }) => [text, words.split('\n')[0]])).toEqual([
      ['Control panel changed', 'Mine · Heard → Heard · Mine'],
    ]);
    // What an agent wrote down has ids and no names.
    const bare = { agent: 'codex', agentLabel: '', model: 'gpt-5.6-sol', modelLabel: '', effort: 'xhigh', effortLabel: '' };
    const fixed = { ...config, profile: 'Shop', work: [{ id: 'hard', name: '', models: [bare] }] } as Config;
    const unnamed = { ...waiting, pending: { id: 'p', draft: { ...draft, config: fixed } } };
    expect(suggested(unnamed).map(({ text, words }) => [text, words])).toEqual([
      ['Kind of work changed: Hard, focused work', 'As in Settings → codex · gpt-5.6-sol · xhigh'],
      ['Control panel changed', 'profile: – → Shop'],
    ]);
    // A newer one says which rows it changes, with the row before and after.
    const photos = (when: string) => ({
      config: { work: [{ id: 'k', name: 'Photos', only: true, when, models: [model('opus')] }] } as Partial<Config>,
    });
    const long = 'Ask before you publish anything. '.repeat(6);
    const changes = [
      { text: 'Goal changed', page: 'overview', words: 'Ship it' },
      { text: 'Kind of work changed: Photos', page: 'models', from: photos('Pictures'), to: photos('Pictures and videos') },
      { text: 'Rule added: Ask before…', page: 'memory', from: { standingRules: [] }, to: { standingRules: [rule('9', long)] } },
    ];
    expect(suggested({ ...waiting, pending: { ...waiting.pending, changes } })).toEqual([
      { text: 'Goal changed', page: 'overview', words: 'Ship it' },
      { text: 'Kind of work changed: Photos', page: 'models', words: 'Photos, claude · opus · high, Pictures → Photos, claude · opus · high, Pictures and videos' },
      { text: `Rule added: ${long}`, page: 'memory', words: 'Always' },
    ]);
    // From before Settings' rows were here: all there is, in its own names.
    const old = { ...waiting, shared: undefined, pending: { id: 'p', draft: { ...draft, config: { ...config, rules: [{ agent: 'codex' }], fallback: { agent: 'claude' } } } } };
    expect(suggested(old as unknown as Panel)).toEqual([
      { text: 'Control panel changed', page: 'playbook', words: 'rules 0 agent: – → codex' },
      { text: 'Control panel changed', page: 'playbook', words: 'fallback agent: – → claude' },
    ]);
  });
});

describe('a coordinator that is not started yet', () => {
  test('shows what its project gives it, beside its own draft', () => {
    const fresh: Panel = {
      ...panel,
      projectShared: { sharedStandingRules: [rule('P1', 'Check phone width')], sharedMemory: ['Deploys on Tuesdays'] },
    };
    expect(givenRows(fresh, 'standingRules').map((row) => (typeof row === 'string' ? row : row.text))).toEqual([
      'Check phone width',
    ]);
    expect(givenRows(fresh, 'memory')).toEqual(['Deploys on Tuesdays']);
    // An older Ghostex doesn't say it.
    expect(givenRows(panel, 'memory')).toEqual([]);
  });
});
