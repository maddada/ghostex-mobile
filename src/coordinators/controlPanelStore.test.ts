import { same, type Config, type CoordinatorDraft, type Panel } from './controlPanel';
import { ControlPanelStore, whilePaired, type PanelAnswer } from './controlPanelStore';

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
function computer(more: Partial<Panel> = {}, givesIds = false) {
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
  const began = 1;
  let paired = began;
  const drafts: (CoordinatorDraft | null)[] = [];
  const kept: (Panel | null)[] = [];
  const store = (isNew = false, initial: CoordinatorDraft | null = null) =>
    new ControlPanelStore(
      {
        call: (op, asked) => {
          return whilePaired(
            () => paired === began,
            () => send(op, asked),
          );
        },
        keep: (next) => kept.push(next),
        readStarts: () => undefined,
        onDraft: (draft) => drafts.push(draft),
      },
      isNew,
      initial,
      null,
    );
  const send = async (op: string, asked: Record<string, any>): Promise<PanelAnswer> => {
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
    const { draft: suggested } = panel.pending ?? {};
    const draft = asked.draft as CoordinatorDraft;
    if (givesIds)
      for (const rules of [draft.standingRules ?? [], draft.sharedStandingRules ?? []])
        for (const [at, rule] of rules.entries())
          if (rule.id === '') rules[at] = { ...rule, id: `n${number}-${at}` };
    if ('proposalId' in asked) change({ draft, pending: {} });
    else if (suggested === undefined) change({ draft });
    else {
      // It stays, on top of what is saved now.
      const was = panel.draft as unknown as Record<string, unknown>;
      const asks = Object.entries(suggested).filter(([key, value]) => !same(value, was[key]));
      change({ draft, pending: { ...panel.pending, draft: { ...draft, ...Object.fromEntries(asks) } } });
    }
    return answer(panel);
  };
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
    pairAgain: () => {
      paired += 1;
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

  test('leaves the words alone whose save was refused', async () => {
    const box = computer({ pending: waiting });
    const store = await opened(box);
    box.refuseWith('Too long');
    store.type('instructions', 'Typed');
    store.save();
    await settle();
    store.useSuggestion();
    await settle();
    expect(store.getState().draft?.instructions).toBe('Typed');
    expect(store.getState().draft?.goal).toBe('Ship it');
    expect(store.getState().error).toBe('Too long');
    expect(store.getState().panel?.pending?.id).toBe('p1');
    expect(box.saves().some(({ more }) => 'proposalId' in more)).toBe(false);
  });

  test('comes on top of the words whose save is still on its way', async () => {
    const box = computer({ pending: { ...waiting, draft: { ...start, instructions: 'Suggested' } } });
    const store = await opened(box);
    store.type('goal', 'Typed');
    store.save();
    store.useSuggestion();
    // Typed while both are on their way: kept, and not sent with the suggestion.
    store.type('goal', 'Typed again');
    await settle();
    const [first, second, third] = box.saves().map(({ more }) => more);
    expect([first!.draft.goal, first!.proposalId]).toEqual(['Typed', undefined]);
    expect([second!.draft.goal, second!.proposalId]).toEqual(['Typed again', undefined]);
    expect([third!.draft.goal, third!.draft.instructions, third!.proposalId]).toEqual(['Typed again', 'Suggested', 'p1']);
    expect([box.panel.draft.goal, box.panel.draft.instructions]).toEqual(['Typed again', 'Suggested']);
    expect(store.isUnsaved()).toBe(false);
  });

  test('keeps what is typed while it is taken', async () => {
    const box = computer({ pending: { ...waiting, draft: { ...start, instructions: 'Suggested' } } });
    const store = await opened(box);
    store.useSuggestion();
    store.type('goal', 'Typed');
    await settle();
    expect(box.saves().map(({ more }) => more.draft.goal)).toEqual(['Ship it']);
    expect(store.getState().draft).toMatchObject({ goal: 'Typed', instructions: 'Suggested' });
    expect(store.isUnsaved()).toBe(true);
  });

  test('is answered first on a computer with an older Ghostex', async () => {
    const box = computer({ pending: waiting, history: undefined, changes: [] });
    const store = await opened(box);
    store.putSwitch('stepLines', true);
    await settle();
    expect(box.saves().length).toBe(0);
    expect(store.getState().error).toBe("Use or dismiss your coordinator's suggestion first.");
    // What was changed waits for it, also when the user wants to leave.
    let isLeft = false;
    store.leave(() => {
      isLeft = true;
    });
    await settle();
    expect([isLeft, store.getState().leaving, box.saves().length]).toEqual([false, false, 0]);
    expect(await store.dismiss()).toBe(true);
    await settle();
    expect(box.panel.draft.config.stepLines).toBe(true);
    expect([store.isUnsaved(), store.getState().error]).toEqual([false, '']);
  });

  test('of an older Ghostex is taken before what the user typed, and both count', async () => {
    const pending = { ...waiting, draft: { ...start, instructions: 'Suggested' } };
    const box = computer({ pending, history: undefined, changes: [] });
    const store = await opened(box);
    store.type('goal', 'Typed');
    store.save();
    store.useSuggestion();
    await settle();
    expect(box.saves().map(({ more }) => [more.proposalId, more.draft.goal])).toEqual([
      ['p1', 'Ship it'],
      [undefined, 'Typed'],
    ]);
    expect([box.panel.draft.goal, box.panel.draft.instructions]).toEqual(['Typed', 'Suggested']);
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

  test('what is typed stays when that one is changed or removed elsewhere, until the user says what counts', async () => {
    const box = computer({ draft: { ...start, sharedMemory: ['Deploys on Mondays'] } });
    const store = await opened(box);
    store.writeRow('sharedMemory', 'Deploys on Mondays');
    store.typeRow('Deploys on Tuesdays');
    box.change({ draft: { ...box.panel.draft, sharedMemory: ['Deploys on Fridays'] } });
    await store.refresh();
    expect(store.getState().edit).toEqual({ list: 'sharedMemory', was: null, text: 'Deploys on Tuesdays', isChanged: true });
    // Leaving the box, the page or the panel decides nothing, and neither does another row.
    let isLeft = false;
    store.finishRow(false);
    store.turn();
    store.writeRow('memory', null);
    store.leave(() => {
      isLeft = true;
    });
    store.putBack();
    await settle();
    expect([isLeft, box.saves().length, store.getState().edit?.text]).toEqual([false, 0, 'Deploys on Tuesdays']);
    store.keepMine();
    await settle();
    expect(box.panel.draft.sharedMemory).toEqual(['Deploys on Fridays', 'Deploys on Tuesdays']);

    // A rule that says something else now, and then is gone.
    const [rule] = box.panel.draft.standingRules!;
    store.writeRow('standingRules', rule!);
    store.typeRow('Ask twice');
    box.change({ draft: { ...box.panel.draft, standingRules: [{ ...rule!, text: 'Never ask', when: 'before-done' }] } });
    await store.refresh();
    expect(store.getState().edit).toMatchObject({ was: { text: 'Never ask' }, text: 'Ask twice', isChanged: true });
    store.turn();
    await settle();
    expect(box.panel.draft.standingRules?.[0]?.text).toBe('Never ask');
    box.change({ draft: { ...box.panel.draft, standingRules: [] } });
    await store.refresh();
    expect(store.getState().edit).toMatchObject({ was: null, text: 'Ask twice', isChanged: true });
    store.turn();
    await settle();
    expect(box.panel.draft.standingRules).toEqual([]);
    store.keepMine();
    await settle();
    expect(box.panel.draft.standingRules).toEqual([{ id: '', when: 'before-done', text: 'Ask twice', confirmed: true }]);
  });

  test('one that was changed elsewhere just before it is saved waits too, and the rest is saved', async () => {
    const box = computer({ draft: { ...start, memory: ['Uses pnpm', 'Short words'] } });
    const store = await opened(box);
    const [rule] = start.standingRules!;
    store.type('goal', 'Typed');
    store.writeRow('standingRules', rule!);
    store.typeRow('Ask twice');
    const changed = { ...rule!, text: 'Never ask' };
    box.change({ draft: { ...box.panel.draft, standingRules: [changed] } });
    store.turn();
    await settle();
    expect([box.panel.draft.goal, box.panel.draft.standingRules]).toEqual(['Typed', [changed]]);
    expect(store.getState().draft?.standingRules).toEqual([changed]);
    expect(store.getState().edit).toEqual({ list: 'standingRules', was: changed, text: 'Ask twice', isChanged: true });
    expect(store.getState().error).toBe('Keep or discard what you typed in Memory first.');
    store.keepMine();
    await settle();
    expect(box.panel.draft.standingRules).toEqual([{ ...rule!, text: 'Ask twice' }]);

    // Two at once are asked about one after the other, and the panel stays open for them.
    store.writeRow('memory', 'Uses pnpm');
    store.typeRow('Uses npm');
    box.change({ draft: { ...box.panel.draft, memory: [] } });
    store.writeRow('memory', 'Short words');
    store.typeRow('Long words');
    let isLeft = false;
    store.leave(() => {
      isLeft = true;
    });
    await settle();
    expect([isLeft, store.getState().leaving, box.panel.draft.memory]).toEqual([false, false, []]);
    expect(store.getState().edit).toMatchObject({ was: null, text: 'Uses npm', isChanged: true });
    expect(store.undecided()?.more.length).toBe(1);
    store.dropTyped();
    expect(store.getState().edit).toMatchObject({ was: null, text: 'Long words', isChanged: true });
    store.keepMine();
    await settle();
    expect([box.panel.draft.memory, store.undecided()]).toEqual([['Long words'], null]);
  });

  test('removing or moving one that was changed elsewhere just before leaves the newer one, and says so', async () => {
    const said = 'This changed meanwhile. Look at it again.';
    for (const act of ['removeRow', 'moveRow'] as const) {
      const box = computer();
      const store = await opened(box);
      const [rule] = start.standingRules!;
      const changed = { ...rule!, text: 'Never ask' };
      store.type('goal', 'Typed');
      box.change({ draft: { ...box.panel.draft, standingRules: [changed] } });
      store[act]('standingRules', rule!);
      let isLeft = false;
      store.leave(() => {
        isLeft = true;
      });
      await settle();
      const { goal, standingRules, sharedStandingRules } = box.panel.draft;
      expect([goal, standingRules, sharedStandingRules]).toEqual(['Typed', [changed], []]);
      expect([store.getState().error, store.isUnsaved(), isLeft]).toEqual([said, false, false]);
      // Once more, and it is done.
      store[act]('standingRules', changed);
      store.leave(() => {
        isLeft = true;
      });
      await settle();
      expect([box.panel.draft.standingRules, store.getState().error, isLeft]).toEqual([[], '', true]);
      const texts = box.panel.draft.sharedStandingRules?.map(({ text }) => text);
      expect(texts).toEqual(act === 'moveRow' ? ['Never ask'] : []);
    }
  });

  test('removing or moving one whose time was changed elsewhere just before leaves both lists as they are', async () => {
    for (const act of ['removeRow', 'moveRow'] as const) {
      const box = computer();
      const store = await opened(box);
      const [rule] = start.standingRules!;
      const changed = { ...rule!, when: 'after-approval' as const };
      store.type('goal', 'Typed');
      box.change({ draft: { ...box.panel.draft, standingRules: [changed] } });
      store[act]('standingRules', rule!);
      await settle();
      const { goal, standingRules, sharedStandingRules } = box.panel.draft;
      expect([goal, standingRules, sharedStandingRules]).toEqual(['Typed', [changed], []]);
      expect(store.getState().draft?.standingRules).toEqual([changed]);
      expect(store.getState().error).toBe('This changed meanwhile. Look at it again.');
      // Once more: a move takes the newer time along.
      store[act]('standingRules', changed);
      await settle();
      const there = box.panel.draft.sharedStandingRules?.map(({ when, text }) => [when, text]);
      expect([box.panel.draft.standingRules, there]).toEqual([
        [],
        act === 'moveRow' ? [['after-approval', rule!.text]] : [],
      ]);
      expect(store.getState().error).toBe('');
    }
  });

  test('one that was typed and then moved is asked about when it was changed elsewhere just before', async () => {
    const box = computer();
    const store = await opened(box);
    const [rule] = start.standingRules!;
    store.writeRow('standingRules', rule!);
    store.typeRow('Ask twice');
    const changed = { ...rule!, text: 'Never ask' };
    box.change({ draft: { ...box.panel.draft, standingRules: [changed] } });
    store.finishRow(true);
    store.moveRow('standingRules', { ...rule!, text: 'Ask twice' });
    await settle();
    expect([box.panel.draft.standingRules, box.panel.draft.sharedStandingRules]).toEqual([[changed], []]);
    expect(store.getState().edit).toEqual({ list: 'standingRules', was: changed, text: 'Ask twice', isChanged: true });
    store.keepMine();
    store.moveRow('standingRules', store.getState().draft!.standingRules![0]!);
    await settle();
    expect(box.panel.draft.standingRules).toEqual([]);
    expect(box.panel.draft.sharedStandingRules?.map(({ text }) => text)).toEqual(['Ask twice']);
  });

  test('what was typed and moved waits for a decision also when only the time was changed elsewhere', async () => {
    for (const decide of ['keepMine', 'dropTyped'] as const) {
      const box = computer();
      const store = await opened(box);
      const [rule] = start.standingRules!;
      store.writeRow('standingRules', rule!);
      store.typeRow('Ask twice');
      const changed = { ...rule!, when: 'after-approval' as const };
      box.change({ draft: { ...box.panel.draft, standingRules: [changed] } });
      store.finishRow(true);
      store.moveRow('standingRules', { ...rule!, text: 'Ask twice' });
      // Another one is being written when the answer comes, and the panel is left.
      store.writeRow('memory', start.memory[0]!);
      store.typeRow('Uses npm');
      let isLeft = false;
      store.leave(() => {
        isLeft = true;
      });
      await settle();
      store.turn();
      store.leave(() => {
        isLeft = true;
      });
      await settle();
      const lists = () => [box.panel.draft.standingRules, box.panel.draft.sharedStandingRules];
      expect([isLeft, store.getState().leaving, lists()]).toEqual([false, false, [[changed], []]]);
      expect(box.panel.draft.memory).toEqual(['Uses npm']);
      const asked = { list: 'standingRules', was: changed, text: 'Ask twice', isChanged: true };
      expect(store.getState().edit).toEqual(asked as never);
      expect(store.getState().error).toBe('Keep or discard what you typed in Memory first.');
      store[decide]();
      await settle();
      expect(lists()).toEqual([[decide === 'keepMine' ? { ...changed, text: 'Ask twice' } : changed], []]);
      expect([store.undecided(), store.isUnsaved()]).toEqual([null, false]);
    }
  });

  test('a row that was changed meanwhile keeps the panel open also behind one being written', async () => {
    const box = computer();
    const store = await opened(box);
    const [rule] = start.standingRules!;
    store.writeRow('standingRules', rule!);
    store.typeRow('Ask twice');
    const changed = { ...rule!, text: 'Never ask' };
    box.change({ draft: { ...box.panel.draft, standingRules: [changed] } });
    let isLeft = false;
    store.leave(() => {
      isLeft = true;
    });
    store.writeRow('memory', start.memory[0]!);
    store.typeRow('Uses npm');
    await settle();
    expect([isLeft, box.panel.draft.memory, box.panel.draft.standingRules]).toEqual([false, ['Uses npm'], [changed]]);
    expect(store.getState().edit).toMatchObject({ was: changed, text: 'Ask twice', isChanged: true });
  });

  test('a new rule stays one rule when it is changed while the save that adds it is on its way', async () => {
    for (const act of ['time', 'words', 'move', 'remove']) {
      const box = computer({}, true);
      const store = await opened(box);
      store.writeRow('standingRules', null);
      store.typeRow('Run the tests');
      store.turn();
      const added = store.getState().draft!.standingRules![1]!;
      if (act === 'time') store.setWhen('standingRules', added, 'before-done');
      if (act === 'move') store.moveRow('standingRules', added);
      if (act === 'remove') store.removeRow('standingRules', added);
      if (act === 'words') {
        store.writeRow('standingRules', added);
        store.typeRow('Run them all');
        store.turn();
      }
      await settle();
      const rows = [...box.panel.draft.standingRules!.slice(1), ...box.panel.draft.sharedStandingRules!];
      const wanted = { time: 'before-done Run the tests', words: 'always Run them all', move: 'always Run the tests' };
      expect(rows.map(({ when, text }) => `${when} ${text}`)).toEqual(
        act === 'remove' ? [] : [wanted[act as keyof typeof wanted]],
      );
      expect([store.isUnsaved(), store.getState().error, store.undecided()]).toEqual([false, '', null]);
    }
  });

  test('a time set here goes with a rule whose words changed there, a yes does not', async () => {
    const box = computer();
    const store = await opened(box);
    const [rule] = start.standingRules!;
    box.change({ draft: { ...box.panel.draft, standingRules: [{ ...rule!, text: 'Never ask' }] } });
    store.setWhen('standingRules', rule!, 'before-done');
    await settle();
    expect(box.panel.draft.standingRules).toEqual([{ ...rule!, text: 'Never ask', when: 'before-done' }]);
    const [now] = box.panel.draft.standingRules!;
    box.change({ draft: { ...box.panel.draft, standingRules: [{ ...now!, text: 'Always push' }] } });
    store.keepRow('standingRules', now!);
    await settle();
    expect(store.getState().draft?.standingRules).toEqual([{ ...now!, text: 'Always push' }]);
    expect(box.panel.draft.standingRules?.[0]?.confirmed).toBe(false);
  });

  test('a rule that was removed elsewhere comes back with the words and the time from here, or not at all', async () => {
    const box = computer();
    const store = await opened(box);
    const [rule] = start.standingRules!;
    box.change({ draft: { ...box.panel.draft, standingRules: [] } });
    store.setWhen('standingRules', rule!, 'before-done');
    store.writeRow('standingRules', store.getState().draft!.standingRules![0]!);
    store.typeRow('Ask twice');
    store.turn();
    await settle();
    expect([store.getState().draft?.standingRules, box.panel.draft.standingRules]).toEqual([[], []]);
    expect(store.getState()).toMatchObject({ newWhen: 'before-done', edit: { was: null, text: 'Ask twice' } });
    store.keepMine();
    await settle();
    expect(box.panel.draft.standingRules).toEqual([{ id: '', when: 'before-done', text: 'Ask twice', confirmed: true }]);
  });

  test('what was typed twice while it was being saved is one change', async () => {
    const box = computer();
    const store = await opened(box);
    store.writeRow('memory', 'Uses pnpm');
    store.typeRow('Uses npm');
    store.turn();
    store.writeRow('memory', 'Uses npm');
    store.typeRow('Uses bun');
    store.turn();
    await settle();
    expect([box.panel.draft.memory, store.undecided(), store.isUnsaved()]).toEqual([['Uses bun'], null, false]);
    // The answer of a save that worked was lost.
    store.writeRow('memory', 'Uses bun');
    store.typeRow('Uses deno');
    box.change({ draft: { ...box.panel.draft, memory: ['Uses deno'] } });
    store.turn();
    await settle();
    expect([store.getState().draft?.memory, store.undecided(), store.isUnsaved()]).toEqual([['Uses deno'], null, false]);
  });

  test('another rule with the same words is another rule', async () => {
    const box = computer();
    const store = await opened(box);
    const [rule] = start.standingRules!;
    store.writeRow('standingRules', rule!);
    store.typeRow('Ask twice');
    box.change({ draft: { ...box.panel.draft, standingRules: [{ ...rule!, id: 'r7' }] } });
    await store.refresh();
    expect(store.getState().edit).toMatchObject({ was: null, isChanged: true });
    store.keepMine();
    await settle();
    expect(box.panel.draft.standingRules?.map(({ id, text }) => [id, text])).toEqual([
      ['r7', 'Ask first'],
      ['', 'Ask twice'],
    ]);
  });

  test('what is undecided when the panel goes away is asked again, and the rest is saved', async () => {
    const box = computer();
    const store = await opened(box);
    store.writeRow('memory', 'Uses pnpm');
    store.typeRow('Uses npm');
    box.change({ draft: { ...box.panel.draft, memory: [] } });
    await store.refresh();
    store.type('goal', 'Typed');
    store.leave(() => undefined);
    await settle();
    expect([box.panel.draft.goal, box.panel.draft.memory]).toEqual(['Typed', []]);
    expect(store.getState().error).toBe('Keep or discard what you typed in Memory first.');
    const next = box.store();
    next.resume(store.undecided()!);
    await next.refresh();
    expect(next.getState().edit).toMatchObject({ list: 'memory', was: null, text: 'Uses npm', isChanged: true });
    next.dropTyped();
    expect(next.undecided()).toBe(null);
  });

  test('one that is only open follows what it says now, and what was typed can be dropped', async () => {
    const box = computer();
    const store = await opened(box);
    store.writeRow('memory', 'Uses pnpm');
    box.change({ draft: { ...box.panel.draft, memory: ['Uses bun'] } });
    await store.refresh();
    expect(store.getState().edit).toBe(null);
    store.writeRow('memory', 'Uses bun');
    store.typeRow('Uses npm');
    box.change({ draft: { ...box.panel.draft, memory: [] } });
    await store.refresh();
    store.dropTyped();
    store.turn();
    await settle();
    expect([store.getState().edit, box.panel.draft.memory, box.saves().length]).toEqual([null, [], 0]);
  });

  test('a rule just added is still the one being written once it has its id', async () => {
    const box = computer();
    const store = await opened(box);
    store.writeRow('standingRules', null);
    store.typeRow('Run the tests');
    store.finishRow(true);
    const added = store.getState().draft!.standingRules![1]!;
    store.writeRow('standingRules', added);
    store.typeRow('Run all tests');
    store.setWhen('standingRules', added, 'after-merge');
    const timed = { ...added, when: 'after-merge' as const };
    expect(store.getState().edit).toEqual({ list: 'standingRules', was: timed, text: 'Run all tests' });
    await settle();
    box.change({ draft: { ...box.panel.draft, standingRules: [start.standingRules![0]!, { ...timed, id: 'r2' }] } });
    await store.refresh();
    expect(store.getState().edit).toEqual({ list: 'standingRules', was: { ...timed, id: 'r2' }, text: 'Run all tests' });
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

describe('a computer that was paired again', () => {
  const ok: PanelAnswer = { error: null, result: {} };

  test('is asked nothing, and a late answer of the other one does not count', async () => {
    let [isSame, sent] = [true, 0];
    const ask = () =>
      whilePaired(
        () => isSame,
        async () => {
          sent += 1;
          await settle();
          return ok;
        },
      );
    expect(await ask()).toEqual(ok);
    const late = ask();
    isSame = false;
    expect((await late).error?.message).toContain('paired again');
    expect((await ask()).error?.message).toContain('paired again');
    expect(sent).toBe(2);
  });

  test('gets nothing of what was queued, and the words stay', async () => {
    const box = computer();
    const store = await opened(box);
    store.type('goal', 'Typed');
    store.save();
    store.undo(1);
    box.pairAgain();
    await settle();
    store.leave(() => undefined);
    await settle();
    expect(box.calls.map(({ op }) => op).filter((op) => op !== 'read')).toEqual(['save']);
    expect(store.getState().draft?.goal).toBe('Typed');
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

describe('a profile', () => {
  const profiles = { Shop: { ...config, extraRules: 'Be kind' } as Config };

  test('loaded while something is saved is one change of its own', async () => {
    const box = computer({ profiles });
    const store = await opened(box);
    store.type('goal', 'Typed');
    store.save();
    store.loadProfile('Shop');
    await settle();
    const [first, second] = box.saves().map(({ more }) => more);
    expect([first!.together, first!.draft.config.extraRules]).toEqual([undefined, null]);
    expect([second!.together, second!.draft.config.extraRules, second!.draft.goal]).toEqual(['profile', 'Be kind', 'Typed']);
    expect(store.getState().draft?.config.extraRules).toBe('Be kind');
  });

  test('that is refused leaves nothing behind', async () => {
    const box = computer({ profiles });
    const store = await opened(box);
    box.refuseWith('No');
    store.loadProfile('Shop');
    await settle();
    expect([store.isUnsaved(), store.getState().error]).toEqual([false, 'No']);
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
