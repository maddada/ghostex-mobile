/**
 * Catch up through the Inbox of every project: which item comes next, what is skipped, put off or done, what an Undo
 * brings back, and the counts at the end. `runStore.ts` holds one and sends its answers, `screens/inbox/` draws it.
 *
 * CDXC:Inbox 2026-12-24 SEE-ALSO: the user's decisions ("Beside the list", "Stopped agents first", "just call it
 * Urgent") and the same rules are in the main repo's packages/gx-core/src/inbox_run.rs (the computer's copy). The two
 * change together.
 */

import { inboxItemKey, itemsOf, type InboxItem, type InboxList, type InboxProject } from './list';

/** What an item asks for, and the parts the start offers alone. */
export type InboxPart = 'quick' | 'page' | 'review' | 'finished';
export const INBOX_PARTS: readonly InboxPart[] = ['quick', 'page', 'review', 'finished'];

/** What became of an item in this run; every one but `later` takes it out of the Inbox. */
export type InboxMark = 'answered' | 'approved' | 'read' | 'snoozed' | 'notNeeded' | 'later';

export type InboxRunPhase = 'start' | 'item' | 'end';

export type InboxRunProject = Pick<InboxProject, 'key' | 'machineId' | 'projectId' | 'name'>;

export type InboxRunEntry = {
  key: string;
  /** Its project's key. */
  project: string;
  /** The item as the list last had it: an answered one is gone from there. */
  item: InboxItem;
  part: InboxPart;
  /** An agent has stopped until it is answered. */
  urgent: boolean;
  mark: InboxMark | null;
  /** It left the Inbox without an answer from here. */
  gone: boolean;
  /** It came in while the run was on. */
  fresh: boolean;
  /** Its page was sent, which the list can show a moment longer. */
  leaving: boolean;
  /** Its answer was taken back, which the list can miss a moment longer. */
  returning: boolean;
};

/** What is on screen: one item, or everything finished in a project as one list. */
export type InboxStepId = { item: string } | { finished: string };

/** The Urgent group (no project), or a project. */
export type InboxRunSection = { project: InboxRunProject | null; entries: InboxRunEntry[] };

/** How a section's head reads while the run is on; `done` with its words ("Done", "Later", "2 for later"). */
export type InboxSectionState = { kind: 'open' } | { kind: 'skipped' } | { kind: 'done'; words: string };

export type InboxRunStep = { id: InboxStepId; entries: InboxRunEntry[]; urgent: boolean };

type Before = {
  marks: Map<string, InboxMark | null>;
  phase: InboxRunPhase;
  current: InboxStepId | null;
  off: ReadonlySet<string>;
  only: InboxPart | null;
};

export type InboxRunUndo = {
  /** "Allow: Send the test order". */
  words: string;
  /** The host's name for what it sent, if it sent something. */
  sent: string | null;
  before: Before;
};

export type InboxTally = Record<InboxMark | 'skipped', number>;

const settles = (mark: InboxMark | null): boolean => mark !== null && mark !== 'later';
/** An item is only opened again after Later. */
const canOpen = (entry: InboxRunEntry): boolean => !entry.gone && !settles(entry.mark);

export function partOf(item: InboxItem): InboxPart {
  if (item.review !== null) return 'review';
  if (item.finished) return 'finished';
  return item.page !== null ? 'page' : 'quick';
}

const RANK: Record<InboxPart, number> = { quick: 0, page: 0, review: 1, finished: 2 };

export const sameStep = (left: InboxStepId | null, right: InboxStepId | null): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

const things = (count: number): string => `${count} ${count === 1 ? 'thing' : 'things'}`;

export class InboxRun {
  phase: InboxRunPhase = 'start';
  projects: InboxRunProject[] = [];
  entries: InboxRunEntry[] = [];
  current: InboxStepId | null = null;
  undoable: InboxRunUndo | null = null;
  /** The projects tapped off at the start or skipped since. */
  private off = new Set<string>();
  private only: InboxPart | null = null;

  /** A run over what `list` shows. One thing to go through opens right away. */
  static over(list: InboxList): InboxRun {
    const run = new InboxRun();
    run.sync(list);
    if (run.entries.length === 1) run.begin(null);
    return run;
  }

  /** A copy to change, so what is drawn never changes under it. */
  copy(): InboxRun {
    const run = new InboxRun();
    run.phase = this.phase;
    run.projects = [...this.projects];
    run.entries = this.entries.map((entry) => ({ ...entry }));
    run.current = this.current;
    run.undoable = this.undoable;
    run.off = new Set(this.off);
    run.only = this.only;
    return run;
  }

  /**
   * Takes in the list as it is now. What is read stays in place: a new item joins its project, one answered somewhere
   * else leaves, and one whose answer did not go through is open again.
   */
  sync(list: InboxList): void {
    const going = this.phase !== 'start';
    const current = this.currentKeys();
    const listed = new Set<string>();
    let last = -1;
    for (const project of list.shown) {
      const { key, machineId, projectId, name } = project;
      let at = this.projects.findIndex((own) => own.key === key);
      if (at < 0) {
        at = last + 1;
        this.projects.splice(at, 0, { key, machineId, projectId, name });
      } else {
        this.projects[at] = { key, machineId, projectId, name };
      }
      last = at;
      for (const item of itemsOf(project)) {
        const id = inboxItemKey(machineId, item);
        listed.add(id);
        const entry = this.entries.find((own) => own.key === id);
        if (entry === undefined) {
          this.entries.push({
            key: id,
            project: key,
            item,
            part: partOf(item),
            urgent: item.urgent,
            mark: null,
            gone: false,
            fresh: going,
            leaving: false,
            returning: false,
          });
          continue;
        }
        entry.item = item;
        entry.part = partOf(item);
        entry.gone = false;
        entry.returning = false;
        if (settles(entry.mark) && !entry.leaving) entry.mark = null;
      }
    }
    this.entries = this.entries.filter((entry) => {
      if (listed.has(entry.key) || entry.returning) return true;
      entry.leaving = false;
      if (settles(entry.mark)) return true;
      entry.mark = null;
      entry.gone = true;
      return current.includes(entry.key);
    });
    this.projects = this.projects.filter((project) => this.entries.some((entry) => entry.project === project.key));
    // Everything was answered elsewhere before Start was pressed.
    if (this.phase === 'start' && this.entries.length === 0) this.phase = 'end';
  }

  project(key: string): InboxRunProject | undefined {
    return this.projects.find((project) => project.key === key);
  }

  entry(key: string): InboxRunEntry | undefined {
    return this.entries.find((entry) => entry.key === key);
  }

  /** The list as it stands beside the item: Urgent, then the projects in the Sessions list's order. */
  sections(): InboxRunSection[] {
    // A project left out takes its urgent items with it, under its own row.
    const urgent = (entry: InboxRunEntry): boolean =>
      entry.urgent && this.entries.length > 1 && !this.isOff(entry.project);
    const sections: InboxRunSection[] = [];
    const stopped = this.entries.filter(urgent);
    if (stopped.length > 0) sections.push({ project: null, entries: stopped });
    for (const project of this.projects) {
      const entries = this.entries
        .filter((entry) => entry.project === project.key && !urgent(entry))
        .sort((left, right) => RANK[left.part] - RANK[right.part]);
      if (entries.length > 0) sections.push({ project, entries });
    }
    return sections;
  }

  sectionState({ project, entries }: InboxRunSection): InboxSectionState {
    if (project !== null && this.off.has(project.key)) return { kind: 'skipped' };
    if (entries.some((entry) => entry.mark === null)) return { kind: 'open' };
    const later = entries.filter((entry) => entry.mark === 'later').length;
    return { kind: 'done', words: later === 0 ? 'Done' : later === entries.length ? 'Later' : `${later} for later` };
  }

  isOff(project: string): boolean {
    return this.off.has(project);
  }

  /** Whether the run goes through this entry at all. */
  inScope(entry: InboxRunEntry): boolean {
    return !this.off.has(entry.project) && (this.only === null || this.only === entry.part);
  }

  private isLeft(entry: InboxRunEntry): boolean {
    return entry.mark === null && !entry.gone && this.inScope(entry);
  }

  /** How many are still to go through. */
  left(): number {
    return this.entries.filter((entry) => this.isLeft(entry)).length;
  }

  private projectsLeft(): InboxRunProject[] {
    return this.projects.filter((project) =>
      this.entries.some((entry) => entry.project === project.key && this.isLeft(entry)),
    );
  }

  /** How many cards are still to come after the one on screen. */
  toCome(): number {
    return this.steps().filter(
      (step) =>
        (this.current === null || !sameStep(this.current, step.id)) && step.entries.some((entry) => this.isLeft(entry)),
    ).length;
  }

  private steps(): InboxRunStep[] {
    const steps: InboxRunStep[] = [];
    for (const { project, entries } of this.sections()) {
      const urgent = project === null;
      const finished = entries.filter((entry) => entry.part === 'finished' && !urgent);
      for (const entry of entries) {
        if (!finished.includes(entry)) steps.push({ id: { item: entry.key }, entries: [entry], urgent });
      }
      const only = finished[0];
      if (only === undefined || project === null) continue;
      const id = finished.length === 1 ? { item: only.key } : { finished: project.key };
      steps.push({ id, entries: finished, urgent });
    }
    return steps;
  }

  /** What is on screen. */
  step(): InboxRunStep | null {
    const id = this.current;
    if (id === null) return null;
    const entries = this.entriesOf(id);
    const first = entries[0];
    return first === undefined ? null : { id, entries, urgent: first.urgent && this.entries.length > 1 };
  }

  private entriesOf(id: InboxStepId): InboxRunEntry[] {
    return this.entries.filter((entry) =>
      'item' in id ? entry.key === id.item : entry.project === id.finished && entry.part === 'finished',
    );
  }

  private currentKeys(): string[] {
    return this.step()?.entries.map((entry) => entry.key) ?? [];
  }

  /** What is on screen was answered, or taken back, somewhere else. */
  answeredElsewhere(): boolean {
    return this.step()?.entries.every((entry) => entry.gone) ?? false;
  }

  /** Whether tapping the entry's row, or its finished work's, opens something. */
  opens(id: InboxStepId): boolean {
    return this.entriesOf(id).some(canOpen);
  }

  /** A project tapped on or off at the start. */
  toggleProject(key: string): void {
    if (!this.off.delete(key)) this.off.add(key);
  }

  /** Start, or one part of it alone. */
  begin(only: InboxPart | null): void {
    this.only = only;
    this.current = null;
    this.advance();
  }

  /** The end's Go on: whatever is left, in every part. */
  goOn(): void {
    this.only = null;
    this.advance();
  }

  /** Opens the item of a row, wherever it is. */
  open(id: InboxStepId): void {
    if (!this.opens(id)) return;
    for (const entry of this.entriesOf(id)) {
      if (entry.mark === 'later') entry.mark = null;
      entry.fresh = false;
      this.off.delete(entry.project);
      if (this.only !== entry.part) this.only = null;
    }
    this.phase = 'item';
    this.current = id;
    this.forgetGone();
  }

  /** Goes on to the next thing that is left, starting where the reader is. */
  advance(): void {
    const steps = this.steps();
    const on = this.currentKeys();
    const at = Math.max(
      0,
      steps.findIndex((step) => step.entries.some((entry) => on.includes(entry.key))),
    );
    const next = [...steps.slice(at), ...steps.slice(0, at)].find((step) =>
      step.entries.some((entry) => this.isLeft(entry)),
    );
    this.phase = next === undefined ? 'end' : 'item';
    this.current = next?.id ?? null;
    for (const entry of this.step()?.entries ?? []) entry.fresh = false;
    this.forgetGone();
  }

  /** An item answered elsewhere leaves the list once the reader has moved on. */
  private forgetGone(): void {
    const on = this.currentKeys();
    this.entries = this.entries.filter((entry) => !entry.gone || on.includes(entry.key));
  }

  private before(entries: readonly InboxRunEntry[]): Before {
    return {
      marks: new Map(entries.map((entry) => [entry.key, entry.mark])),
      phase: this.phase,
      current: this.current,
      off: new Set(this.off),
      only: this.only,
    };
  }

  /** The entries of what is on screen that a press on it is for. */
  taken(): InboxRunEntry[] {
    return this.step()?.entries.filter(canOpen) ?? [];
  }

  /** Marks what is on screen and goes on. `label` is what was pressed; `sent` names what the host sends for it. */
  take(mark: InboxMark, label: string, sent: string | null): void {
    const taken = this.taken();
    const only = taken[0];
    if (only === undefined) return;
    const words = `${label}: ${taken.length === 1 ? only.item.title : `${taken.length} finished`}`;
    const before = this.before(taken);
    for (const entry of taken) entry.mark = mark;
    this.undoable = { words, sent, before };
    this.advance();
  }

  /** Leaves a project out of the rest of the run. */
  skip(key: string): void {
    const project = this.project(key);
    if (project === undefined) return;
    const before = this.before([]);
    this.off.add(key);
    this.undoable = { words: `Skipped ${project.name}`, sent: null, before };
    const here = this.step()?.entries.some((entry) => entry.project === key) ?? false;
    if (here || this.phase === 'end') this.advance();
  }

  /** A skipped project's row tapped: it is back in the run. */
  unskip(key: string): void {
    this.off.delete(key);
    if (this.phase === 'end') this.advance();
  }

  /** The project Skip leaves out from here, when another one is left to go on with. */
  canSkip(): InboxRunProject | null {
    const step = this.step();
    const first = step?.entries[0];
    if (step === null || first === undefined || step.urgent || this.answeredElsewhere()) return null;
    return this.projectsLeft().length > 1 ? (this.project(first.project) ?? null) : null;
  }

  /** A Live page was sent, or a change to it was asked for: it goes at once and has no Undo. */
  pageSent(pageId: string): void {
    const on = this.currentKeys();
    let here = false;
    for (const entry of this.entries) {
      if (entry.item.page?.id !== pageId || !canOpen(entry)) continue;
      here ||= on.includes(entry.key);
      entry.mark = entry.part === 'finished' ? 'read' : 'answered';
      entry.leaving = true;
    }
    if (!here) return;
    this.undoable = null;
    this.advance();
  }

  /** It did not go through after all. */
  pageNotSent(pageId: string): void {
    for (const entry of this.entries) {
      if (entry.item.page?.id !== pageId || !entry.leaving) continue;
      entry.mark = null;
      entry.leaving = false;
    }
  }

  /** Takes the last thing back, and gives what the host has to take back with it. */
  undo(): string | null {
    const undo = this.undoable;
    if (undo === null) return null;
    this.undoable = null;
    for (const entry of this.entries) {
      const mark = undo.before.marks.get(entry.key);
      if (mark === undefined) continue;
      entry.mark = mark;
      entry.returning = undo.sent !== null;
    }
    this.phase = undo.before.phase;
    this.off = new Set(undo.before.off);
    this.only = undo.before.only;
    this.current = undo.before.current;
    // What was on screen then may have been answered elsewhere since.
    if (this.phase === 'item' && this.step() === null) this.advance();
    return undo.sent;
  }

  /** The Undo of what was sent has been answered: the next list has everything again. */
  undoLanded(): void {
    for (const entry of this.entries) entry.returning = false;
  }

  /** How far the run is, from 0 to 1. */
  progress(): number {
    const all = this.entries.filter((entry) => !entry.gone && (entry.mark !== null || this.inScope(entry))).length;
    return all === 0 ? 0 : this.entries.filter((entry) => entry.mark !== null).length / all;
  }

  /** "22 things in 4 projects", "3 things in Cake orders". */
  startTitle(): string {
    const projects = this.projectsLeft();
    const [only] = projects;
    if (only === undefined) return things(this.left());
    return `${things(this.left())} in ${projects.length === 1 ? only.name : `${projects.length} projects`}`;
  }

  /** What comes first, under the title. */
  startLine(): string {
    if (this.left() === 0) return 'Tap a project to go through it.';
    const urgent = this.entries.filter((entry) => entry.urgent && this.isLeft(entry)).length;
    const many = this.projectsLeft().length > 1;
    const rest = many ? 'project by project' : 'in the list’s order';
    if (urgent === 0) return many ? 'Project by project, from the top of the list.' : 'In the list’s order.';
    return urgent === 1
      ? `First the agent that waits for you, then ${rest}.`
      : `First the ${urgent} agents that wait for you, then ${rest}.`;
  }

  /** The parts with something in them and how much, when there is more than one to choose from. */
  parts(): { part: InboxPart; count: number }[] {
    const parts = INBOX_PARTS.map((part) => ({
      part,
      count: this.entries.filter(
        (entry) => entry.part === part && entry.mark === null && !entry.gone && !this.off.has(entry.project),
      ).length,
    })).filter(({ count }) => count > 0);
    return parts.length > 1 ? parts : [];
  }

  tally(): InboxTally {
    const tally: InboxTally = { answered: 0, approved: 0, read: 0, snoozed: 0, notNeeded: 0, later: 0, skipped: 0 };
    for (const entry of this.entries) {
      if (entry.mark !== null) tally[entry.mark] += 1;
      else if (this.off.has(entry.project) && !entry.gone) tally.skipped += 1;
    }
    return tally;
  }

  /** What the run did not go through and nobody put off: the other parts, and what came in since. */
  rest(): number {
    return this.entries.filter((entry) => entry.mark === null && !entry.gone && !this.off.has(entry.project)).length;
  }

  /** The end's title, what was done, and what stays. */
  endWords(): { title: string; done: string; kept: string } {
    const tally = this.tally();
    const stays = tally.later + tally.skipped;
    const rest = this.rest();
    const title =
      rest > 0
        ? this.only !== null
          ? 'That part is done'
          : 'Something new came in'
        : stays > 0
          ? 'That was everything'
          : 'All caught up';
    const done = (
      [
        [tally.answered, 'answered'],
        [tally.approved, 'approved'],
        [tally.read, 'seen'],
        [tally.snoozed, 'snoozed'],
        [tally.notNeeded, 'dismissed'],
      ] as const
    )
      .filter(([count]) => count > 0)
      .map(([count, word]) => `${count} ${word}`)
      .join(', ');
    const why =
      tally.later > 0 && tally.skipped > 0
        ? 'skipped or kept for later'
        : tally.skipped > 0
          ? 'skipped'
          : 'kept for later';
    const kept =
      rest > 0
        ? rest === 1
          ? '1 more waits in your Inbox'
          : `${rest} more wait in your Inbox`
        : stays > 0
          ? `${stays} ${stays === 1 ? 'stays' : 'stay'} in your Inbox, ${why}`
          : '';
    return { title, done, kept };
  }

  /** Where the item is in its section: 2 of 6. */
  place(): { at: number; of: number } | null {
    const step = this.step();
    const first = step?.entries[0];
    if (step === null || first === undefined) return null;
    const mine = this.steps().filter(
      (own) => own.urgent === step.urgent && (own.urgent || own.entries[0]?.project === first.project),
    );
    const at = mine.findIndex((own) => own.entries.some((entry) => entry.key === first.key));
    return at < 0 ? null : { at: at + 1, of: mine.length };
  }
}
