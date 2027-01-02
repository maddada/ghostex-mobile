import {
  differences,
  givenRows,
  isOwnText,
  latestChanges,
  memoryRows,
  rebase,
  suggested,
  textAt,
  withText,
  type Config,
  type CoordinatorDraft,
  type Panel,
} from './controlPanel';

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
    expect(suggested(older).map(({ text, page }) => [text, page])).toEqual([
      ['Goal changed', 'overview'],
      ['Notes changed', 'memory'],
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
