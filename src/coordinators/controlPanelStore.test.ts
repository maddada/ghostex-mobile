import type { Config, CoordinatorDraft, Panel } from './controlPanel';
import { ControlPanelStore, type PanelAnswer } from './controlPanelStore';

// The repo has no types for `bun:test`.
declare const require: (name: string) => any;
const { describe, expect, test } = require('bun:test');

const model = (agent: string, name: string) => ({ agent, model: name, modelLabel: name, effort: 'high' });
const config = {
  profile: '',
  mode: '',
  sections: {},
  workerRules: null,
  customPrompt: null,
  extraRules: null,
  workItems: null,
  inboxAndPages: null,
  autoHeal: null,
  reminders: null,
  replyLengthCheck: null,
  blockSubagents: null,
  stepLines: null,
  work: [],
} as unknown as Config;
const start: CoordinatorDraft = {
  config,
  goal: 'Ship it',
  instructions: '',
  memory: ['Uses pnpm'],
  firstRequest: '',
  standingRules: [{ id: 'r1', when: 'always', text: 'Ask first', confirmed: false }],
  sharedMemory: [],
  sharedStandingRules: [],
};

/** A computer that holds one coordinator's panel, and refuses what was made on an older revision. */
function computer(more: Partial<Panel> = {}) {
  const calls: { op: string; more: Record<string, any> }[] = [];
  let number = 1;
  const panel: Panel = {
    draft: start,
    revision: 'rev1',
    stamp: 'stamp1',
    profiles: {},
    pending: {},
    defaults: { workItems: true, stepLines: false, sections: [{ id: 'start', label: 'Start & context', body: 'Read.' }] },
    agents: [],
    shared: { allKinds: [{ id: 'large', name: 'Large', models: [model('claude', 'opus')] }] },
    history: [],
    ...more,
  };
  const change = (patch: Partial<Panel>) => {
    number += 1;
    Object.assign(panel, { revision: `rev${number}`, stamp: `stamp${number}` }, patch);
  };
  const answer = (result: unknown): PanelAnswer => ({ error: null, result: structuredClone(result) });
  const refuse = (message: string): PanelAnswer => ({ error: { message }, result: null });
  let refusal = '';
  const drafts: (CoordinatorDraft | null)[] = [];
  const kept: (Panel | null)[] = [];
  const store = (isNew = false, initial: CoordinatorDraft | null = null) =>
    new ControlPanelStore(
      {
        call: async (op, asked) => {
          calls.push({ op, more: asked });
          if (op === 'read') return answer(panel);
          if (op === 'stamp') return answer({ stamp: panel.stamp });
          if (refusal !== '') return refuse(refusal);
          if (op === 'validate') return answer({ draft: asked.draft });
          if (op === 'undo') return answer({});
          if (op === 'dismiss') {
            change({ pending: {} });
            return answer({ stamp: panel.stamp });
          }
          if (asked.revision !== panel.revision) return refuse('The coordinator changed.');
          change({ draft: asked.draft as CoordinatorDraft, ...('proposalId' in asked ? { pending: {} } : {}) });
          return answer(panel);
        },
        keep: (next) => kept.push(next),
        readStarts: () => undefined,
        onDraft: (draft) => drafts.push(draft),
      },
      isNew,
      initial,
      null,
    );
  return {
    panel,
    calls,
    drafts,
    kept,
    change,
    store,
    refuseWith: (message: string) => {
      refusal = message;
    },
    saves: () => calls.filter(({ op }) => op === 'save'),
  };
}

const settle = () => new Promise((done) => setTimeout(done, 0));
async function opened(box: ReturnType<typeof computer>, isNew = false, initial: CoordinatorDraft | null = null) {
  const store = box.store(isNew, initial);
  await store.refresh();
  return store;
}

describe('a change in the Control panel', () => {
  test('counts at once, and what Settings says is not kept as its own', async () => {
    const box = computer();
    const store = await opened(box);
    store.putSwitch('stepLines', true);
    await settle();
    expect(box.panel.draft.config.stepLines).toBe(true);
    store.putSwitch('stepLines', false);
    await settle();
    expect(box.panel.draft.config.stepLines).toBe(null);
    expect(box.saves().length).toBe(2);
    expect(store.isUnsaved()).toBe(false);
  });

  test('goes on top of what the coordinator changed meanwhile', async () => {
    const box = computer();
    const store = await opened(box);
    box.change({ draft: { ...start, memory: ['Uses pnpm', 'Deploys on Friday'] } });
    store.type('goal', 'Ship it today');
    store.save();
    await settle();
    expect(box.panel.draft.goal).toBe('Ship it today');
    expect(box.panel.draft.memory).toEqual(['Uses pnpm', 'Deploys on Friday']);
    expect(store.getState().error).toBe('');
  });

  test('that is refused stays to be tried again or put back', async () => {
    const box = computer();
    const store = await opened(box);
    box.refuseWith('Choose an unused profile name.');
    store.type('goal', 'Other');
    store.save();
    await settle();
    expect(store.getState().error).toBe('Choose an unused profile name.');
    expect(store.getState().draft?.goal).toBe('Other');
    store.putBack();
    expect(store.getState().draft?.goal).toBe('Ship it');
    expect(store.getState().error).toBe('');
  });

  test('keeps the panel open until it is saved', async () => {
    const box = computer();
    const store = await opened(box);
    let left = 0;
    store.type('goal', 'Other');
    store.leave(() => (left += 1));
    expect([left, store.getState().leaving]).toEqual([0, true]);
    await settle();
    expect([left, store.getState().leaving, box.panel.draft.goal]).toEqual([1, false, 'Other']);

    box.refuseWith('No');
    store.type('goal', 'Another');
    store.leave(() => (left += 1));
    await settle();
    expect([left, store.getState().leaving, store.getState().error]).toEqual([1, false, 'No']);
  });
});

describe("a coordinator's suggestion", () => {
  const waiting = { id: 'p1', revision: 'rev1', draft: { ...start, goal: 'Suggested' } };

  test('is taken by its id, and only then', async () => {
    const box = computer({ pending: waiting });
    const store = await opened(box);
    store.putSwitch('stepLines', true);
    await settle();
    expect('proposalId' in box.saves()[0]!.more).toBe(false);
    store.useSuggestion();
    await settle();
    expect(box.saves()[1]!.more.proposalId).toBe('p1');
    expect(box.panel.draft.goal).toBe('Suggested');
    expect(store.getState().panel?.pending).toEqual({});
  });

  test('is answered first on a computer with an older Ghostex', async () => {
    const box = computer({ pending: waiting, history: undefined, changes: [] });
    const store = await opened(box);
    store.putSwitch('stepLines', true);
    await settle();
    expect(box.saves().length).toBe(0);
    expect(store.getState().draft?.config.stepLines).toBe(null);
    expect(store.getState().error).toBe("Use or dismiss your coordinator's suggestion first.");
    expect(await store.dismiss()).toBe(true);
    store.putSwitch('stepLines', true);
    await settle();
    expect(box.panel.draft.config.stepLines).toBe(true);
  });
});

describe('rules and notes', () => {
  test('a typed one is added, changed and removed', async () => {
    const box = computer();
    const store = await opened(box);
    store.writeRow('standingRules', null);
    // As the text box calls it: without its store.
    const { typeRow } = store;
    typeRow(' Run the tests ');
    store.setNewWhen('before-done');
    store.finishRow(false);
    await settle();
    expect(box.panel.draft.standingRules?.[1]).toEqual({
      id: '',
      when: 'before-done',
      text: 'Run the tests',
      confirmed: true,
    });
    store.writeRow('memory', 'Uses pnpm');
    store.typeRow('Uses bun');
    store.turn();
    await settle();
    expect(box.panel.draft.memory).toEqual(['Uses bun']);
    store.writeRow('memory', 'Uses bun');
    store.typeRow('  ');
    store.finishRow(true);
    await settle();
    expect(box.panel.draft.memory).toEqual([]);
  });

  test('one it heard is kept, and one moves to all of the project', async () => {
    const box = computer();
    const store = await opened(box);
    store.keepRow('standingRules', start.standingRules![0]!);
    await settle();
    expect(box.panel.draft.standingRules?.[0]?.confirmed).toBe(true);
    store.moveRow('standingRules', box.panel.draft.standingRules![0]!);
    await settle();
    expect(box.panel.draft.standingRules).toEqual([]);
    expect(box.panel.draft.sharedStandingRules?.map(({ id, text }) => [id, text])).toEqual([['', 'Ask first']]);
    expect(box.saves().length).toBe(2);
  });

  test('a new one without a word is dropped when the user goes on', async () => {
    const box = computer();
    const store = await opened(box);
    store.writeRow('memory', null);
    store.finishRow(false);
    expect(store.getState().edit).not.toBe(null);
    store.turn();
    await settle();
    expect(store.getState().edit).toBe(null);
    expect(box.saves().length).toBe(0);
  });
});

describe('many changes at once', () => {
  test('everything follows Settings again, but what it is for stays', async () => {
    const own = { ...config, stepLines: true, extraRules: 'Be kind', cloudSubworkers: true } as Config;
    const box = computer({ draft: { ...start, config: own } });
    const store = await opened(box);
    store.useSettings();
    await settle();
    const saved = box.panel.draft;
    expect([saved.config.stepLines, saved.config.extraRules, saved.goal]).toEqual([null, null, 'Ship it']);
    expect((saved.config as unknown as { cloudSubworkers: boolean }).cloudSubworkers).toBe(true);
    expect(box.saves()[0]!.more.together).toBe('settings');
  });
});

describe("a coordinator that isn't started yet", () => {
  test('hands its draft to the chat on leaving, and nothing when it is as it would start anyway', async () => {
    const box = computer();
    const store = await opened(box, true);
    let left = 0;
    store.type('goal', 'New goal');
    store.save();
    await settle();
    expect(box.saves().length).toBe(0);
    store.leave(() => (left += 1));
    await settle();
    expect([left, box.drafts.length, box.drafts[0]?.goal]).toEqual([1, 1, 'New goal']);

    const again = await opened(box, true, box.drafts[0]);
    expect(again.getState().draft?.goal).toBe('New goal');
    again.type('goal', 'Ship it');
    again.leave(() => (left += 1));
    await settle();
    expect([left, box.drafts[1]]).toEqual([2, null]);
  });
});
