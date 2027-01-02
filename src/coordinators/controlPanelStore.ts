/**
 * One open Control panel (controlPanel.ts): reads it from the coordinator's computer, keeps what the user changes on top
 * of what the computer has, and saves every change at once. Nothing here knows React; useControlPanel.ts opens one.
 *
 * A change goes to the computer with the whole draft and the revision it was made on. When the coordinator or another
 * device changed something meanwhile, the computer refuses it: the panel is read again, the user's change put on top,
 * and sent once more. Everything that asks the computer waits for what was asked before it.
 *
 * A coordinator that isn't started yet has nothing to save to: its panel keeps the draft and hands it over on leaving.
 * SEE-ALSO: apps/desktop/src/app/window/coordinator_control.rs (main repo), which works the same way.
 */

import {
  baseText,
  foundIn,
  hasSuggestion,
  isHeard,
  isOlder,
  isRules,
  lowUsage,
  otherList,
  placeOf,
  playbookMode,
  rebase,
  rowsOf,
  same,
  withAllOwnRows,
  withText,
  wordsOf,
  type Config,
  type CoordinatorDraft,
  type MemoryList,
  type MemoryRow,
  type Panel,
  type RowSwitch,
  type StandingRule,
  type StandingRuleTrigger,
  type Switch,
  type TextPath,
} from './controlPanel';
import { dropKind, kindsOf, putKind, type OwnRows, type WorkKind } from './workKinds';

const SAVE_TRIES = 3;

export type PanelAnswer = { error: { message: string } | null; result: unknown };

/**
 * Asks the computer as it was paired when the panel opened, and no other: what waited in the queue, is tried again or is
 * saved on leaving isn't sent after that changed, and an answer that comes later doesn't count.
 */
export async function whilePaired(isSame: () => boolean, send: () => Promise<PanelAnswer>): Promise<PanelAnswer> {
  const answer = isSame() ? await send() : null;
  if (answer !== null && isSame()) return answer;
  return { error: { message: 'This computer was paired again. Open the Control panel again.' }, result: null };
}

/** What the panel needs around it: its computer, and the cache the next opening starts from. */
export type PanelHost = {
  call: (op: string, more: Record<string, unknown>) => Promise<PanelAnswer>;
  /** Keeps `panel` for the next opening; `null` forgets it. `read` is what `readStarts` said when the read began. */
  keep: (panel: Panel | null, from: { save: true } | { save: false; read?: unknown }) => void;
  readStarts: () => unknown;
  /** Hands the draft of a coordinator that isn't started yet to the chat; null when it starts as it would anyway. */
  onDraft: (draft: CoordinatorDraft | null) => void;
};

/** What is taken as a whole, on top of what is saved. `settings`: everything as in Settings again. */
type Take = { type: 'suggestion'; id: string } | { type: 'profile'; name: string } | { type: 'settings' };

type Ask =
  | { type: 'take'; what: Take }
  | { type: 'save' | 'dismiss' | 'preview' | 'handOver' }
  | { type: 'undo'; number: number }
  | { type: 'saveProfile'; name: string };

/**
 * The rule or note that is being written: `was` as it stands in `list`, null for a new one. `isChanged`: the coordinator
 * or another device changed or removed it meanwhile. Then only the user says which words count (`keepMine`, `dropTyped`);
 * until they do it stays, whatever page they go to.
 */
export type RowEdit = { list: MemoryList; was: MemoryRow | null; text: string; isChanged?: boolean };

/** What a panel that goes away has left for the user to decide. */
export type Undecided = { edit: RowEdit; newWhen: StandingRuleTrigger; more: RowEdit[] };

/**
 * A rule or note whose new words aren't saved yet: `was` as the computer has it, `now` as the draft has it, and `sent`
 * as the save on its way has it. When another device has changed or removed it by then, the words go back to the user.
 */
type Typed = { list: MemoryList; was: MemoryRow; now: MemoryRow; sent?: MemoryRow };

export type PanelState = {
  panel: Panel | null;
  /** `panel.draft` with what the user changed since. */
  draft: CoordinatorDraft | null;
  /** Why something couldn't be read or saved. */
  error: string;
  /** Leaves once everything is saved. */
  leaving: boolean;
  edit: RowEdit | null;
  /** When the rule that is being added counts. */
  newWhen: StandingRuleTrigger;
  /** The playbook as the coordinator reads it, and as its threads do. */
  preview: { guide: string; worker: string } | null;
};

const NO_LOW_USAGE: OwnRows['lowUsage'] = { carryOn: null, choice: null, otherAgent: null };
const filled = (text: unknown): text is string => typeof text === 'string' && text.length > 0;
const DECIDE_FIRST = 'Keep or discard what you typed in Memory first.';
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class ControlPanelStore {
  private state: PanelState = {
    panel: null,
    draft: null,
    error: '',
    leaving: false,
    edit: null,
    newWhen: 'always',
    preview: null,
  };
  private readonly listeners = new Set<() => void>();
  private asks: { ask: Ask; done: ((worked: boolean) => void)[] }[] = [];
  /** An answer to something the user asked is on its way. */
  private busy = false;
  private reading = false;
  private refreshDue = false;
  private left: (() => void) | null = null;
  private typed: Typed[] = [];
  /** Rows that were changed meanwhile, `was` as it was before; each is shown once no other is being written. */
  private changedRows: RowEdit[] = [];
  /** What a coordinator that isn't started yet starts with when nothing is changed. */
  private plain: CoordinatorDraft | null = null;

  constructor(
    private readonly host: PanelHost,
    /** For a coordinator that isn't started yet. */
    private readonly fresh: boolean,
    private readonly initial: CoordinatorDraft | null,
    cached: Panel | null,
  ) {
    if (cached !== null) this.takeLatest(cached);
  }

  readonly getState = (): PanelState => this.state;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private set(patch: Partial<PanelState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  // ---- Reading ----

  /** Reads the panel again and keeps what the user has changed. */
  async refresh(): Promise<void> {
    if (this.reading) return;
    this.reading = true;
    if (this.state.panel === null && this.state.error !== '') this.set({ error: '' });
    const seen = this.state.panel?.stamp;
    const read = this.host.readStarts();
    const answer = await this.call('read', { room: true });
    this.reading = false;
    if (answer.error !== null) {
      // What is shown is still the last that was known; a change says so itself when it can't be saved.
      if (this.state.panel === null) this.set({ error: answer.error.message });
      return;
    }
    const latest = answer.result as Panel | null;
    if (!latest?.draft) {
      if (this.state.panel === null) this.set({ error: 'Update Ghostex on this computer to use the control panel.' });
      return;
    }
    if (this.busy) {
      this.refreshDue = true;
      return;
    }
    if (this.state.panel?.stamp !== seen) return;
    this.host.keep(latest, { save: false, read });
    this.takeLatest(latest);
  }

  /** Reads the panel again when the coordinator or another device changed something. */
  async watch(): Promise<void> {
    const seen = this.state.panel?.stamp;
    if (this.fresh || this.busy || this.reading || !filled(seen)) return;
    const answer = await this.call('stamp', {});
    const now = (answer.result as { stamp?: string } | null)?.stamp;
    if (answer.error === null && filled(now) && now !== seen && !this.busy) await this.refresh();
  }

  private async call(op: string, more: Record<string, unknown>): Promise<PanelAnswer> {
    try {
      return await this.host.call(op, more);
    } catch (error) {
      return { error: { message: messageOf(error) }, result: null };
    }
  }

  private takeLatest(answer: Panel): void {
    let latest = withAllOwnRows(answer);
    if (this.fresh) {
      this.plain = latest.draft;
      if (this.initial !== null) latest = withAllOwnRows({ ...latest, draft: this.initial });
    }
    const { panel, draft } = this.state;
    const next =
      panel === null || draft === null
        ? latest.draft
        : rebase(panel.draft, this.withoutChangedRows(panel.draft, draft, latest.draft), latest.draft);
    this.set({
      panel: latest,
      draft: next,
      error: panel === null ? '' : this.state.error,
      ...this.keepTyped(next),
    });
    this.showChangedRow();
  }

  /**
   * CDXC:CoordinatorControl 2027-01-02 WHY:
   * `draft` without the words typed in a rule or note that `latest` has changed or removed since `base`. Put on top of `latest`, as everything else is, they took the place of what another device had written there a moment before, without a trace.
   * SEE-ALSO: apps/desktop/src/app/window/coordinator_control.rs (main repo; the same).
   */
  private withoutChangedRows(base: CoordinatorDraft, draft: CoordinatorDraft, latest: CoordinatorDraft): CoordinatorDraft {
    let mine = draft;
    this.typed = this.typed.flatMap((row) => {
      const { list, was, now } = row;
      const all = rowsOf(mine, list);
      const at = placeOf(all, now);
      if (at < 0) return [];
      const put = (next: MemoryRow) => {
        mine = { ...mine, [list]: all.map((other, place) => (place === at ? next : other)) };
      };
      const old = foundIn(rowsOf(base, list), was);
      // One that was added a moment ago and isn't there yet.
      if (old === null) return [row];
      const there = foundIn(rowsOf(latest, list), was);
      if (there !== null && wordsOf(there) === wordsOf(was)) {
        if (typeof now === 'string' || typeof there === 'string' || now.id === there.id)
          return [{ ...row, was: there }];
        const withId = { ...now, id: there.id };
        put(withId);
        return [{ list, was: there, now: withId }];
      }
      // Saved after all, though no answer came.
      const same = rowsOf(latest, list)[placeOf(rowsOf(latest, list), now)];
      if (same !== undefined && wordsOf(same) === wordsOf(now)) return [];
      // A time set here still counts, for the rule as it is there or for the words once they are added again.
      const before = typeof now === 'string' || typeof old === 'string' ? old : { ...old, when: now.when };
      put(there === null ? old : before);
      this.changedRows.push({ list, was: before, text: wordsOf(now) });
      return [];
    });
    return mine;
  }
  /** Gives the user the next row that was changed meanwhile to decide about. */
  private showChangedRow(): void {
    const { edit, draft } = this.state;
    if (edit !== null || draft === null) return;
    const next = this.changedRows.shift();
    if (next === undefined) return;
    this.set({ edit: next });
    this.set(this.keepTyped(draft));
    if (this.undecided() !== null) this.set({ error: DECIDE_FIRST });
    this.showChangedRow();
  }

  /** The row being written once `draft` comes in under it: what was typed stays, also when that row isn't there any more. */
  private keepTyped(draft: CoordinatorDraft): Partial<PanelState> {
    const { edit } = this.state;
    if (edit === null || edit.was === null) return {};
    const { list, was, text } = edit;
    const now = foundIn(rowsOf(draft, list), was);
    if (now !== null && wordsOf(now) === wordsOf(was)) return { edit: { ...edit, was: now } };
    if (text.trim() === wordsOf(was).trim()) return { edit: null };
    return {
      edit: { ...edit, was: now, isChanged: true },
      ...(now === null && typeof was !== 'string' ? { newWhen: was.when } : {}),
    };
  }

  // ---- Saving ----

  isUnsaved(): boolean {
    const { panel, draft } = this.state;
    return panel !== null && !same(draft, panel.draft);
  }

  /** Saves what the user changed. A coordinator that isn't started yet keeps it until the panel closes. */
  save(): void {
    const { panel } = this.state;
    if (panel === null) return;
    if (this.fresh) {
      if (this.state.error !== '') this.set({ error: '' });
      return;
    }
    if (!this.isUnsaved()) return;
    if (this.suggestionWaits()) return this.suggestionFirst();
    void this.ask({ type: 'save' });
  }
  /** An older Ghostex saves nothing else while a suggestion waits. */
  private suggestionWaits(): boolean {
    const { panel } = this.state;
    return panel !== null && isOlder(panel) && hasSuggestion(panel);
  }
  /** What the user changed stays, and is saved once they used or dismissed it (`settle`). */
  private suggestionFirst(): void {
    this.set({ error: "Use or dismiss your coordinator's suggestion first." });
  }

  /** Drops what isn't saved. */
  putBack(): void {
    const draft = this.state.panel?.draft ?? null;
    const isUndecided = this.undecided() !== null;
    this.typed = [];
    this.set({ draft, error: '', ...(isUndecided ? {} : { edit: null, newWhen: 'always' }) });
    if (isUndecided && draft !== null) this.set(this.keepTyped(draft));
    this.showChangedRow();
  }

  /** What was typed in a row that was changed meanwhile, until the user says which words count. */
  undecided(): Undecided | null {
    const { edit, newWhen } = this.state;
    return edit?.isChanged === true ? { edit, newWhen, more: this.changedRows } : null;
  }
  /** Goes on with what the last panel of this coordinator had undecided when it went away. */
  resume({ edit, newWhen, more }: Undecided): void {
    this.changedRows = [...more];
    this.set({ edit, newWhen });
    if (this.state.draft !== null) this.set(this.keepTyped(this.state.draft));
  }
  private decideFirst(): void {
    this.set({ error: DECIDE_FIRST });
  }

  /** Whether it worked. */
  private ask(ask: Ask): Promise<boolean> {
    return new Promise((done) => {
      if (this.state.error !== '') this.set({ error: '' });
      const waiting = this.asks.find((other) => same(other.ask, ask));
      if (waiting === undefined) this.asks.push({ ask, done: [done] });
      else waiting.done.push(done);
      this.next();
    });
  }

  private next(): void {
    if (this.busy) return;
    let next = this.asks.shift();
    if (next?.ask.type === 'take' && this.isUnsaved() && !this.suggestionWaits()) {
      // What the user changed goes first, so the suggestion comes on top of their words. When that is refused, they
      // stay and nothing is taken (`refused`).
      this.asks.unshift(next);
      next = { ask: { type: 'save' }, done: [] };
    }
    if (next !== undefined) {
      const { ask, done: waiting } = next;
      this.busy = true;
      const finish = (worked: boolean) => {
        this.busy = false;
        for (const done of waiting) done(worked);
        this.next();
      };
      const sent =
        ask.type === 'save' ? this.sendSave(null) : ask.type === 'take' ? this.sendSave(ask.what) : this.send(ask);
      void sent.then(finish, () => finish(false));
    } else if (this.left !== null) {
      const left = this.left;
      this.left = null;
      this.set({ leaving: false });
      // The save before it found a row that was changed meanwhile.
      if (this.undecided() === null) left();
      else this.decideFirst();
    } else if (this.refreshDue) {
      this.refreshDue = false;
      void this.refresh();
    }
  }

  /** The draft with `what` in it; null when that isn't there any more. */
  private withTaken(what: Take, draft: CoordinatorDraft): CoordinatorDraft | null {
    const { panel } = this.state;
    if (what.type === 'suggestion') return panel?.pending?.id === what.id ? (panel.pending.draft ?? null) : null;
    if (what.type === 'profile') {
      const config = panel?.profiles[what.name];
      return config === undefined ? null : { ...draft, config };
    }
    const config: Record<string, unknown> = { ...draft.config };
    for (const [key, own] of Object.entries(config)) {
      // How an older Ghostex reads the kinds of work, and what only the chat turns on.
      if (['rules', 'fallback', 'cloudSubworkers'].includes(key)) continue;
      if (key === 'mode' || key === 'profile') config[key] = '';
      else if (key === 'lowUsage') config[key] = NO_LOW_USAGE;
      else if (Array.isArray(own)) config[key] = [];
      else config[key] = typeof own === 'object' && own !== null ? {} : null;
    }
    return { ...draft, config: config as Config };
  }
  /** What a save sends: everything the user changed, or `what` and nothing of what they type meanwhile. */
  private draftToSave(what: Take | null): CoordinatorDraft | null {
    const { panel, draft } = this.state;
    return what === null ? draft : panel === null ? null : this.withTaken(what, panel.draft);
  }

  /** Sends the save, and again on top of what the coordinator or another device changed meanwhile. */
  private async sendSave(what: Take | null): Promise<boolean> {
    const first = this.draftToSave(what);
    if (first === null) {
      const isAnother = what?.type === 'suggestion' && this.state.panel !== null && hasSuggestion(this.state.panel);
      if (isAnother) this.set({ error: 'The suggestion changed. Look at it again.' });
      return false;
    }
    if (same(first, this.state.panel?.draft)) return true;
    const beside =
      what === null ? {} : what.type === 'suggestion' ? { proposalId: what.id } : { together: what.type };
    let refusal = '';
    for (let tries = 0; tries < SAVE_TRIES; tries++) {
      const { panel } = this.state;
      const draft = this.draftToSave(what);
      if (panel === null || draft === null) break;
      // Without a revision there is nothing to save against: the panel is read first.
      const { revision } = panel;
      if (filled(revision)) {
        if (what === null) this.typed = this.typed.map((row) => ({ ...row, sent: row.now }));
        const answer = await this.call('save', { revision, draft, ...beside });
        if (answer.error === null) {
          this.saved(draft, what, answer.result);
          return true;
        }
        refusal = answer.error.message;
      }
      const answer = await this.call('read', { room: true });
      const latest = answer.result as Panel | null;
      if (answer.error !== null) {
        if (refusal === '') refusal = answer.error.message;
        break;
      }
      if (!latest?.draft || latest.revision === revision) break;
      this.takeLatest(latest);
      // What is left is the user's to decide, or was saved after all.
      if (what === null && !this.isUnsaved()) return true;
    }
    this.refused(refusal);
    return false;
  }

  private saved(sent: CoordinatorDraft, what: Take | null, result: unknown): void {
    const { panel, draft } = this.state;
    if (panel === null || draft === null) return;
    const answer = (result ?? {}) as Partial<Panel>;
    // What the user changed since goes on top of what was saved. What is taken was never in their own draft, so there
    // that is everything that isn't saved.
    const base = what === null ? sent : panel.draft;
    if (what === null)
      this.typed = this.typed.flatMap(({ list, was, now, sent: saved }) =>
        saved !== undefined && same(saved, now) ? [] : [{ list, was: saved ?? was, now }],
      );
    const error = this.undecided() === null ? '' : DECIDE_FIRST;
    if (typeof answer.draft !== 'object' || !filled(answer.revision)) {
      // Without the rules' ids, which only its next answer brings.
      this.host.keep(null, { save: true });
      this.refreshDue = true;
      const next = rebase(base, this.withoutChangedRows(base, draft, sent), sent);
      this.set({ panel: { ...panel, draft: sent, revision: null }, draft: next, error, ...this.keepTyped(next) });
      return this.showChangedRow();
    }
    const latest = withAllOwnRows({
      ...panel,
      draft: answer.draft,
      revision: answer.revision,
      stamp: answer.stamp,
      pending: answer.pending ?? {},
      ...(Array.isArray(answer.history) ? { history: answer.history } : {}),
    });
    this.host.keep(latest, { save: true });
    // It tells what changed only when asked.
    if (isOlder(panel)) this.refreshDue = true;
    const next = rebase(base, this.withoutChangedRows(base, draft, latest.draft), latest.draft);
    this.set({ panel: latest, draft: next, error, ...this.keepTyped(next) });
    this.showChangedRow();
  }

  private refused(why: string): void {
    // What was typed stays to be changed; a suggestion or a profile is simply not taken.
    this.drop();
    this.set({ error: why === '' ? 'This changed meanwhile. Look at it again.' : why });
  }
  /** Forgets what was asked after something that didn't work, and that the panel was to close. */
  private drop(): void {
    const waiting = this.asks;
    this.asks = [];
    for (const { done } of waiting) for (const each of done) each(false);
    this.left = null;
    if (this.state.leaving) this.set({ leaving: false });
  }

  private async send(ask: Exclude<Ask, { type: 'save' | 'take' }>): Promise<boolean> {
    const { panel, draft } = this.state;
    const answer = await this.call(ask.type === 'handOver' ? 'validate' : ask.type, {
      revision: panel?.revision,
      proposalId: panel?.pending?.id,
      draft,
      ...(ask.type === 'undo' ? { number: ask.number } : {}),
      ...(ask.type === 'saveProfile' ? { name: ask.name } : {}),
    });
    if (answer.error !== null) {
      this.drop();
      this.set({ error: answer.error.message });
      return false;
    }
    this.answered(ask, (answer.result ?? {}) as Record<string, unknown>);
    return true;
  }
  private answered(ask: Exclude<Ask, { type: 'save' | 'take' }>, answer: Record<string, unknown>): void {
    const { panel } = this.state;
    if (panel === null) return;
    switch (ask.type) {
      case 'dismiss': {
        const { stamp } = answer;
        if (!filled(stamp)) this.refreshDue = true;
        const next: Panel = { ...panel, pending: {}, ...(filled(stamp) ? { stamp } : {}) };
        this.host.keep(next, { save: false });
        this.set({ panel: next });
        return;
      }
      case 'undo':
        this.refreshDue = true;
        return;
      case 'saveProfile': {
        const next = withAllOwnRows({ ...panel, profiles: answer.profiles as Panel['profiles'] });
        // What a coordinator that isn't started yet was given stays out of the cache: the next one starts plain.
        this.host.keep(this.fresh && this.plain !== null ? { ...next, draft: this.plain } : next, { save: false });
        this.set({ panel: next });
        return;
      }
      case 'preview': {
        const { guide, worker } = answer as { guide?: string; worker?: string };
        this.set({ preview: { guide: guide ?? '', worker: worker ?? '' } });
        return;
      }
      case 'handOver': {
        const draft = answer.draft as CoordinatorDraft;
        const isPlain = same(withAllOwnRows({ ...panel, draft }).draft, this.plain);
        this.host.onDraft(isPlain ? null : draft);
        // It is with the chat now.
        this.set({ panel: { ...panel, draft: this.state.draft ?? panel.draft } });
      }
    }
  }

  // ---- What the user does ----

  /** Leaves the panel with `action` once everything is saved. What can't be saved keeps it open and says why. */
  leave(action: () => void): void {
    this.finishRow(true);
    if (this.state.panel === null) return action();
    if (this.fresh && !this.isUnsaved()) return action();
    if (this.suggestionWaits() && this.isUnsaved()) return this.suggestionFirst();
    if (this.undecided() !== null) {
      if (this.isUnsaved() && !this.fresh) void this.ask({ type: 'save' });
      return this.decideFirst();
    }
    this.left = action;
    this.set({ leaving: true });
    if (this.isUnsaved()) void this.ask({ type: this.fresh ? 'handOver' : 'save' });
    else this.next();
  }

  /** Says why something the panel's own rows asked the computer for didn't work. */
  say(error: string): void {
    this.set({ error });
  }

  /** Another page or part of the panel opens: what was typed counts. */
  turn(): void {
    this.finishRow(true);
    this.save();
  }

  /** Whether the suggestion was dismissed. */
  dismiss(): Promise<boolean> {
    return this.settle({ type: 'dismiss' });
  }
  /** Uses or dismisses the suggestion, then saves what had to wait for that. */
  private settle(ask: Ask): Promise<boolean> {
    const isNext = this.suggestionWaits() && this.isUnsaved();
    const settled = this.ask(ask);
    if (isNext) void this.ask({ type: 'save' });
    return settled;
  }
  undo(number: number): Promise<boolean> {
    return this.ask({ type: 'undo', number });
  }
  /** Saves the models, the switches and the playbook under `name`. */
  saveProfile(name: string): Promise<boolean> {
    return this.ask({ type: 'saveProfile', name });
  }
  readPlaybook(): Promise<boolean> {
    this.set({ preview: null });
    return this.ask({ type: 'preview' });
  }

  /** Takes the coordinator's suggestion. */
  useSuggestion(): void {
    const id = this.state.panel?.pending?.id;
    if (id !== undefined) this.take({ type: 'suggestion', id });
  }
  loadProfile(name: string): void {
    this.take({ type: 'profile', name });
  }
  /** Everything that Settings has too follows it again. */
  useSettings(): void {
    this.take({ type: 'settings' });
  }
  /**
   * CDXC:CoordinatorControl 2027-01-02 WHY:
   * It never goes into `draft`, where what the user types is. Put there, it took the place of words whose save was refused or still on its way, and they were gone without a trace. It waits until those are saved and is then read from what the computer answered last (`next`, `sendSave`).
   * SEE-ALSO: apps/desktop/src/app/window/coordinator_control.rs (main repo; the same).
   */
  private take(what: Take): void {
    this.finishRow(true);
    const { panel, draft } = this.state;
    if (panel === null || draft === null) return;
    if (this.fresh) {
      const next = this.withTaken(what, draft);
      if (next !== null) this.set({ draft: next });
      return this.save();
    }
    if (what.type === 'suggestion') void this.settle({ type: 'take', what });
    else if (this.suggestionWaits()) this.suggestionFirst();
    else void this.ask({ type: 'take', what });
  }

  private putConfig(patch: Partial<Config>): void {
    const { draft } = this.state;
    if (draft === null) return;
    this.set({ draft: { ...draft, config: { ...draft.config, ...patch } } });
    this.save();
  }
  /** `null` and what Settings has are Settings' own. */
  putSwitch(key: Switch | RowSwitch, on: boolean | null): void {
    const base = this.state.panel?.defaults[key] ?? false;
    this.putConfig({ [key]: on === base ? null : on });
  }
  putMode(mode: string): void {
    const { panel, draft } = this.state;
    if (panel === null || draft === null) return;
    this.putConfig({ mode: mode === playbookMode(panel, draft).base ? '' : mode });
  }
  putLowUsage(patch: Partial<OwnRows['lowUsage']>): void {
    const { panel, draft } = this.state;
    if (panel === null || draft === null) return;
    const { base } = lowUsage(panel, draft);
    const own = Object.fromEntries(
      Object.entries(patch).map(([key, value]) => [key, value === base[key as keyof typeof base] ? null : value]),
    );
    this.putConfig({ lowUsage: { ...NO_LOW_USAGE, ...draft.config.lowUsage, ...own } });
  }
  putComputerRule(id: string, rule: string | null): void {
    const { panel, draft } = this.state;
    const computer = panel?.computerRules?.find(({ serverId }) => serverId === id);
    if (draft === null) return;
    const { [id]: _, ...others } = draft.config.computerRules ?? {};
    const isSame = rule === null || computer === undefined || rule === computer.rule;
    this.putConfig({ computerRules: isSame ? others : { ...others, [id]: { name: computer.name, rule } } });
  }
  putKind(kind: WorkKind): void {
    const { panel, draft } = this.state;
    if (panel === null || draft === null) return;
    this.putConfig({ work: putKind(kindsOf(panel.shared ?? {}), draft.config.work ?? [], kind) });
  }
  dropKind(id: string): void {
    const { draft } = this.state;
    if (draft !== null) this.putConfig({ work: dropKind(draft.config.work ?? [], id) });
  }

  /** Takes a typed text into the draft; `save` follows when the user leaves its box. */
  type(path: TextPath, text: string): void {
    const { panel, draft } = this.state;
    if (panel !== null && draft !== null) this.set({ draft: withText(panel, draft, path, text) });
  }
  useBaseText(path: TextPath): void {
    const { panel } = this.state;
    if (panel === null) return;
    this.type(path, baseText(panel, path));
    this.save();
  }

  // ---- Rules and notes ----

  /** Opens the box of a rule or a note, or of a new one. */
  writeRow(list: MemoryList, was: MemoryRow | null): void {
    this.finishRow(true);
    if (this.undecided() !== null) return this.decideFirst();
    this.set({ edit: { list, was, text: was === null ? '' : wordsOf(was) } });
  }
  /** Handed to the box as it is, so it keeps its store. */
  readonly typeRow = (text: string): void => {
    const { edit } = this.state;
    if (edit !== null) this.set({ edit: { ...edit, text } });
  };
  setNewWhen(when: StandingRuleTrigger): void {
    this.set({ newWhen: when });
  }
  /**
   * Takes what was typed in a rule or a note. An emptied one is removed. A new one without a word stays open unless the
   * user goes `away`: its time may be picked first. One that was changed meanwhile isn't decided here.
   */
  finishRow(away: boolean): void {
    this.takeRow(away);
    this.showChangedRow();
  }
  private takeRow(away: boolean): void {
    const { edit, newWhen } = this.state;
    if (edit === null || edit.isChanged === true) return;
    const text = edit.text.trim();
    if (edit.was === null) {
      if (text === '' && !away) return;
      this.set({ edit: null, newWhen: 'always' });
      if (text === '') return;
      this.addRow(edit.list, isRules(edit.list) ? { id: '', when: newWhen, text, confirmed: true } : text);
      this.save();
      return;
    }
    this.set({ edit: null });
    if (wordsOf(edit.was).trim() === text) return;
    if (text === '') this.removeRow(edit.list, edit.was);
    else this.changeRow(edit.list, edit.was, (row) => (typeof row === 'string' ? text : { ...row, text }));
  }
  /** The user's words count, for a row that was changed meanwhile. One that was removed is added again. */
  keepMine(): void {
    const { edit } = this.state;
    if (edit === null) return;
    this.set({ edit: { ...edit, isChanged: false }, error: '' });
    this.finishRow(true);
  }
  /** Drops what was typed in a row that was changed meanwhile. */
  dropTyped(): void {
    this.set({ edit: null, newWhen: 'always', error: '' });
    this.showChangedRow();
  }
  setWhen(list: MemoryList, was: MemoryRow, when: StandingRuleTrigger): void {
    this.changeRow(list, was, (row) => (typeof row === 'string' ? row : { ...row, when }));
  }
  keepRow(list: MemoryList, was: MemoryRow): void {
    if (isHeard(was)) this.changeRow(list, was, (row) => (typeof row === 'string' ? row : { ...row, confirmed: true }));
  }
  removeRow(list: MemoryList, was: MemoryRow): void {
    this.takeOut(list, was);
    this.save();
  }
  /** Moves a rule or a note between this coordinator and all of the project's. */
  moveRow(list: MemoryList, was: MemoryRow): void {
    this.addRow(
      otherList(list),
      typeof was === 'string' ? was : { id: '', when: was.when, text: was.text, confirmed: true },
    );
    this.removeRow(list, was);
  }

  private putRows(list: MemoryList, rows: MemoryRow[]): void {
    const { draft } = this.state;
    if (draft !== null) this.set({ draft: { ...draft, [list]: rows as StandingRule[] & string[] } });
  }
  private addRow(list: MemoryList, row: MemoryRow): void {
    const { draft } = this.state;
    if (draft !== null) this.putRows(list, [...rowsOf(draft, list), row]);
  }
  private takeOut(list: MemoryList, was: MemoryRow): void {
    const { draft } = this.state;
    if (draft === null) return;
    const all = rowsOf(draft, list);
    const at = placeOf(all, was);
    if (at < 0) return;
    this.typed = this.typed.filter((row) => row.list !== list || !same(row.now, all[at]));
    this.putRows(list, all.filter((_, other) => other !== at));
  }
  private changeRow(list: MemoryList, was: MemoryRow, next: (row: MemoryRow) => MemoryRow): void {
    const { draft } = this.state;
    if (draft === null) return;
    const all = rowsOf(draft, list);
    const at = placeOf(all, was);
    if (at < 0) return;
    const row = all[at]!;
    const changed = next(row);
    const isTyped = (other: Typed) => other.list === list && same(other.now, row);
    if (this.typed.some(isTyped))
      this.typed = this.typed.map((other) => (isTyped(other) ? { ...other, now: changed } : other));
    else if (wordsOf(changed) !== wordsOf(row)) this.typed = [...this.typed, { list, was: row, now: changed }];
    this.putRows(list, all.map((row, other) => (other === at ? changed : row)));
    // Its time was changed while it is being written.
    const { edit } = this.state;
    if (edit !== null && edit.list === list && same(edit.was, was)) this.set({ edit: { ...edit, was: changed } });
    this.save();
  }
}
