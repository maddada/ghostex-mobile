/**
 * A coordinator's Control panel as its computer answers it (`/api/coordinatorControlPanel`, the main repo's
 * server/src/coordinators/control.rs), and what the panel reads from it without drawing anything. What the user does
 * in it is controlPanelStore.ts; the four pages are control-panel/.
 *
 * CDXC:Coordinators 2027-01-02 DECISION: User (the proposal page's answers): "four pages" (Overview, Models, Memory,
 * Playbook), every change counts "At once, with Undo", and Goal & Instructions, Memory and the playbook, which had
 * windows of their own in the coordinator's menu, are all in here. Supersedes the eight sections with a review before
 * saving (2026-12-12).
 * SEE-ALSO: apps/desktop/src/app/window/coordinator_control.rs and coordinator_control/pages.rs (main repo), which have
 * the same pages with the same words.
 */

import { t } from '../i18n';
import { fill } from '../i18n/fill';
import { sentText } from '../i18n/sentText';
import { clockTime, shortDayAndClock } from '../time/clock';
import {
  kindsOf,
  panelRows,
  withOwnRows,
  type KindRow,
  type NoRoom,
  type OwnRows,
  type WorkKind,
} from './workKinds';

/** When a rule counts (server/src/coordinators/standing_rules.rs). */
export type StandingRuleTrigger =
  | 'always'
  | 'after-merge'
  | 'after-done'
  | 'after-approval'
  | 'before-done'
  | 'when-unowned';

export const STANDING_TRIGGERS: readonly { value: StandingRuleTrigger; label: string }[] = [
  { value: 'always', label: 'Always' },
  { value: 'after-merge', label: 'After merge to main' },
  { value: 'after-done', label: 'After any task finishes' },
  { value: 'after-approval', label: 'After your approval' },
  { value: 'before-done', label: 'Before marking done' },
  { value: 'when-unowned', label: 'When a task sits unowned' },
];

export type StandingRule = { id: string; when: StandingRuleTrigger; text: string; confirmed: boolean };

/** The switches of the Playbook page by their name in a draft's `config`. */
export const SWITCHES = [
  {
    key: 'inboxAndPages',
    label: 'Inbox and Live pages',
    help: 'Questions, results and pages for you go to your Inbox.',
  },
  { key: 'workItems', label: 'Work items', help: 'Every task you give it has a place in the Work panel.' },
  { key: 'autoHeal', label: 'Automatic recovery', help: 'Nudges a thread that stopped before it was done.' },
  {
    key: 'reminders',
    label: 'Follow-up reminders',
    help: 'Reminds the coordinator when it strays from its playbook.',
  },
  {
    key: 'blockSubagents',
    label: 'Keep work in Ghostex threads',
    help: 'Work goes to threads you can open, not to helpers inside an agent.',
  },
  {
    key: 'replyLengthCheck',
    label: 'Check reply length',
    help: 'Asks for a shorter answer when one gets too long.',
  },
  { key: 'stepLines', label: 'Updates in the chat', help: 'One line in its chat for each step and result.' },
] as const;

/** The two switches that Settings has among its rows too. */
export const ROW_SWITCHES = [
  {
    key: 'continueWorkers',
    label: 'Continue worker threads after Ghostex closes',
    help: 'Worker threads that were working when Ghostex or the computer closed continue by themselves when it starts again, compacting long ones first. Off, their coordinator asks you first with Continue and Not now.',
  },
  {
    key: 'closeFinished',
    label: 'Close finished workers',
    help: "A worker's chat closes by itself two hours after it finishes. Its coordinator first gets anything still open and asks you what it can't settle. Pinned chats and chats with unmerged work stay open, and a closed chat opens again with its history.",
  },
] as const;

export type Switch = (typeof SWITCHES)[number]['key'];
export type RowSwitch = (typeof ROW_SWITCHES)[number]['key'];

/** `null` and '' are Settings' own. */
export type Config = {
  profile: string;
  mode: string;
  sections: Record<string, string>;
  workerRules: string | null;
  customPrompt: string | null;
  extraRules: string | null;
} & Partial<OwnRows> &
  Record<Switch, boolean | null>;

export type CoordinatorDraft = {
  config: Config;
  goal: string;
  instructions: string;
  memory: string[];
  firstRequest: string;
  standingRules?: StandingRule[];
  sharedMemory?: string[];
  sharedStandingRules?: StandingRule[];
};

/** A rule, or a note as it is written. */
export type MemoryRow = StandingRule | string;
export type MemoryList = 'standingRules' | 'sharedStandingRules' | 'memory' | 'sharedMemory';

/** One change the panel lists, newest first. */
export type Change = {
  number: number;
  at: string;
  by: string;
  text: string;
  undoneAt?: string;
  canUndo?: boolean;
};
/** One switch the coordinator or the user changed, as a Ghostex from before `history` lists them. */
type SwitchChange = Omit<Change, 'text'> & { label: string; isOn: boolean };

/** A draft with only the row that changes. */
export type DraftRow = Partial<Omit<CoordinatorDraft, 'config'>> & { config?: Partial<Config> };

type Pending = {
  id?: string;
  draft?: CoordinatorDraft;
  revision?: string;
  /**
   * What it changes, each in words; absent in a Ghostex from before changes counted at once. `from` and `to` are the row
   * before and after, for the pages Models and Memory.
   */
  changes?: { text: string; page: string; words?: string; from?: DraftRow; to?: DraftRow }[];
};

export type Panel = {
  draft: CoordinatorDraft;
  /** Null right after a save that an older Ghostex didn't answer with one. */
  revision: string | null;
  profiles: Record<string, Config>;
  pending: Pending;
  defaults: Partial<Record<Switch | RowSwitch, boolean>> & {
    mode?: string;
    workerRules?: string | null;
    customPrompt?: string | null;
    extraRules?: string | null;
    sections: { id: string; label: string; body: string }[];
  };
  agents: { agentId: string; name: string; icon?: string }[];
  /** Settings' own rows; without `allKinds` on a computer with an older Ghostex. */
  shared?: {
    allKinds?: WorkKind[];
    carryOn?: boolean;
    lowUsage?: { choice?: string; otherAgent?: string | null };
  };
  /** Settings' rule for each computer. */
  computerRules?: { serverId?: string; name: string; rule: string; local?: boolean; offline?: boolean }[];
  noRoom?: NoRoom[];
  history?: Change[];
  changes?: SwitchChange[];
  stamp?: string;
  /** The rules and notes of all the project's coordinators that one that isn't started yet begins with. */
  projectShared?: Partial<Pick<CoordinatorDraft, 'sharedStandingRules' | 'sharedMemory'>>;
};

export type PageId = 'overview' | 'models' | 'memory' | 'playbook';
export const PAGES: readonly { id: PageId; title: string }[] = [
  { id: 'overview', title: 'Overview' },
  { id: 'models', title: 'Models' },
  { id: 'memory', title: 'Memory' },
  { id: 'playbook', title: 'Playbook' },
];
export const pageTitle = (id: string): string => t(PAGES.find((page) => page.id === id)?.title ?? 'Overview');

const plainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Whether two answers say the same, whatever the order of their keys. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, at) => same(item, b[at]));
  if (!plainObject(a) || !plainObject(b)) return false;
  const keys = (of: Record<string, unknown>) => Object.keys(of).filter((key) => of[key] !== undefined);
  const mine = keys(a);
  return mine.length === keys(b).length && mine.every((key) => same(a[key], b[key]));
}

/** What tells one item of a list from the others: the id of a rule or a kind of work. Null for any other. */
function ruleKey(item: unknown): string | null {
  if (!plainObject(item) || typeof item.id !== 'string') return null;
  return item.id.trim() === '' ? null : item.id.trim();
}
const sameRule = (list: unknown[], item: unknown) => {
  const wanted = ruleKey(item);
  return wanted === null ? undefined : list.find((other) => ruleKey(other) === wanted);
};

/** The user's yes to a rule it heard is for the words they saw: `merged` has others when they changed meanwhile. */
function withItsYes(merged: unknown, mine: unknown, latest: unknown): unknown {
  if (!plainObject(merged) || !plainObject(mine) || !plainObject(latest)) return merged;
  return 'confirmed' in latest && merged.text !== mine.text ? { ...merged, confirmed: latest.confirmed } : merged;
}

/** Whether a list is one choice with its order, as the models of a kind of work are: its rows have no ids to go by. */
const isOneChoice = (list: unknown[]): boolean => list.some((item) => plainObject(item) && !('id' in item));

/** `draft` with what changed from `old` to `latest` taken over wherever the user had not edited it. */
export function rebase<T>(old: unknown, draft: T, latest: T): T;
export function rebase(old: unknown, draft: unknown, latest: unknown): unknown {
  if (plainObject(draft) && plainObject(latest)) {
    const was = plainObject(old) ? old : {};
    const out: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(draft), ...Object.keys(latest)])) {
      if (!(key in draft) && key in was) continue; // Removed by the user.
      if (!(key in latest) && key in draft && same(draft[key], was[key])) continue;
      out[key] = rebase(was[key], draft[key], latest[key]);
    }
    return out;
  }
  if (same(draft, old)) return latest;
  // A list both changed: the user's, without what was taken out meanwhile and with what was added.
  if (
    Array.isArray(old) &&
    Array.isArray(draft) &&
    Array.isArray(latest) &&
    ![old, draft, latest].some(isOneChoice)
  ) {
    const has = (list: unknown[], item: unknown) => list.some((other) => same(other, item));
    return [
      ...draft
        .filter((item) => has(latest, item) || !has(old, item) || sameRule(latest, item) !== undefined)
        .map((item) => {
          const was = sameRule(old, item);
          const now = sameRule(latest, item);
          return was !== undefined && now !== undefined ? withItsYes(rebase(was, item, now), item, now) : item;
        }),
      // A rule the user removed or renamed stays that way.
      ...latest.filter(
        (item) =>
          !has(old, item) &&
          !has(draft, item) &&
          sameRule(old, item) === undefined &&
          sameRule(draft, item) === undefined,
      ),
    ];
  }
  return draft;
}

/** Whether that computer's Ghostex has the rows of Settings here. */
export const followsSettings = (panel: Panel): boolean => Array.isArray(panel.shared?.allKinds);

/** A panel's answer with the rows of Settings written down in every draft of it. */
export function withAllOwnRows(panel: Panel): Panel {
  if (!followsSettings(panel)) return panel;
  const draft = (of: CoordinatorDraft): CoordinatorDraft => ({ ...of, config: withOwnRows(of.config) });
  return {
    ...panel,
    draft: draft(panel.draft),
    pending: panel.pending?.draft === undefined ? panel.pending : { ...panel.pending, draft: draft(panel.pending.draft) },
    profiles: Object.fromEntries(
      Object.entries(panel.profiles ?? {}).map(([name, config]) => [name, withOwnRows(config)]),
    ),
  };
}

/** What a rule or a note says. */
export const wordsOf = (row: MemoryRow): string => (typeof row === 'string' ? row : row.text);
/** What it heard in the chat and the user hasn't kept yet. */
export const isHeard = (row: MemoryRow): boolean => typeof row !== 'string' && row.confirmed === false;
/** When a rule counts. */
export const timeLabel = (when: StandingRuleTrigger): string =>
  t(STANDING_TRIGGERS.find(({ value }) => value === when)?.label ?? 'Always');
export const isRules = (list: MemoryList): boolean => list.endsWith('tandingRules');
/** The list of all the project's coordinators for this one's, and the other way around. */
export const otherList = (list: MemoryList): MemoryList =>
  (
    ({
      standingRules: 'sharedStandingRules',
      sharedStandingRules: 'standingRules',
      memory: 'sharedMemory',
      sharedMemory: 'memory',
    }) as const
  )[list];
export const rowsOf = (draft: CoordinatorDraft, list: MemoryList): MemoryRow[] => draft[list] ?? [];
/** Where `row` stands in `all` now: a rule goes by its id once it has one. Under 0 when it is gone. */
export function placeOf(all: readonly MemoryRow[], row: MemoryRow): number {
  const key = ruleKey(row);
  return all.findIndex((other) => (key === null ? same(other, row) : ruleKey(other) === key));
}

/** The same one in another answer, where one that was just added has an id. */
export function foundIn(all: readonly MemoryRow[], row: MemoryRow): MemoryRow | null {
  const isNew = typeof row !== 'string' && ruleKey(row) === null;
  return all[placeOf(all, row)] ?? (isNew ? all.find((other) => wordsOf(other) === row.text) : undefined) ?? null;
}

/** The rows of one half of the Memory page: what it heard and isn't kept yet on top, then all coordinators', then its own. */
export function memoryRows(draft: CoordinatorDraft, own: 'standingRules' | 'memory'): { list: MemoryList; row: MemoryRow }[] {
  const all = [otherList(own), own].flatMap((list) => rowsOf(draft, list).map((row) => ({ list, row })));
  return [...all.filter(({ row }) => isHeard(row)), ...all.filter(({ row }) => !isHeard(row))];
}

/** What a coordinator that isn't started yet gets from its project, shown and not changed there. */
export function givenRows(panel: Panel, own: 'standingRules' | 'memory'): MemoryRow[] {
  const given = panel.projectShared;
  return (own === 'memory' ? given?.sharedMemory : given?.sharedStandingRules) ?? [];
}

/** Where a text of the panel stands in the draft. */
export type TextPath =
  | 'goal'
  | 'instructions'
  | 'firstRequest'
  | 'extraRules'
  | 'workerRules'
  | 'customPrompt'
  | `sections/${string}`;

/** The id of a part of Ghostex's playbook. */
const partOf = (path: TextPath): string | null => (path.startsWith('sections/') ? path.slice('sections/'.length) : null);
const isOwn = (path: TextPath): path is 'goal' | 'instructions' | 'firstRequest' =>
  path === 'goal' || path === 'instructions' || path === 'firstRequest';
type ConfigText = 'extraRules' | 'workerRules' | 'customPrompt';

/** The text at `path` as Settings and Ghostex have it, for one that can be changed here. */
export function baseText(panel: Panel, path: TextPath): string {
  if (isOwn(path)) return '';
  const part = partOf(path);
  if (part !== null) return panel.defaults.sections.find((section) => section.id === part)?.body ?? '';
  return panel.defaults[path as ConfigText] ?? '';
}
function ownText(draft: CoordinatorDraft, path: TextPath): string | null {
  if (isOwn(path)) return draft[path];
  const part = partOf(path);
  return (part === null ? draft.config[path as ConfigText] : draft.config.sections[part]) ?? null;
}
export const textAt = (panel: Panel, draft: CoordinatorDraft, path: TextPath): string =>
  ownText(draft, path) ?? baseText(panel, path);
export const isOwnText = (panel: Panel, draft: CoordinatorDraft, path: TextPath): boolean => {
  const own = ownText(draft, path);
  return own !== null && own.trim() !== baseText(panel, path).trim();
};
/** `draft` with a typed text. One that says what Settings says isn't its own. */
export function withText(panel: Panel, draft: CoordinatorDraft, path: TextPath, value: string): CoordinatorDraft {
  if (isOwn(path)) return { ...draft, [path]: value };
  const isSame = value.trim() === baseText(panel, path).trim();
  const part = partOf(path);
  if (part === null) return { ...draft, config: { ...draft.config, [path]: isSame ? null : value } };
  // An emptied part is Ghostex's again.
  const { [part]: _, ...sections } = draft.config.sections;
  if (!isSame && value.trim() !== '') sections[part] = value;
  return { ...draft, config: { ...draft.config, sections } };
}

/** The parts of the playbook that can be changed here, under their names. */
export function playbookParts(panel: Panel): { path: TextPath; label: string }[] {
  return [
    ...panel.defaults.sections.map(({ id, label }) => ({ path: `sections/${id}` as const, label: sentText(label) })),
    { path: 'extraRules', label: t('Extra rules') },
    { path: 'workerRules', label: t('What every thread is told') },
  ];
}

/** Ghostex's playbook or the user's own: what Settings has, and what counts here. */
export function playbookMode(panel: Panel, draft: CoordinatorDraft): { base: string; now: string } {
  const base = panel.defaults.mode === 'custom' ? 'custom' : 'ghostex';
  return { base, now: draft.config.mode === '' ? base : draft.config.mode };
}

/** Settings' kinds of work as this coordinator uses them, and those it has beside them. */
export const kindRows = (panel: Panel, draft: CoordinatorDraft): KindRow[] =>
  panelRows(kindsOf(panel.shared ?? {}), draft.config.work ?? []);

/** When usage runs low: what Settings has, what is only here (null where it is the same), and what counts. */
export function lowUsage(panel: Panel, draft: CoordinatorDraft) {
  const base = {
    carryOn: panel.shared?.carryOn !== false,
    choice: panel.shared?.lowUsage?.choice ?? 'ask',
    otherAgent: panel.shared?.lowUsage?.otherAgent ?? '',
  };
  const mine = draft.config.lowUsage;
  const own = {
    carryOn: mine?.carryOn === base.carryOn ? null : (mine?.carryOn ?? null),
    choice: mine?.choice === base.choice ? null : (mine?.choice ?? null),
    otherAgent: mine?.otherAgent === base.otherAgent ? null : (mine?.otherAgent ?? null),
  };
  return {
    base,
    own,
    now: {
      carryOn: own.carryOn ?? base.carryOn,
      choice: own.choice ?? base.choice,
      otherAgent: own.otherAgent ?? base.otherAgent,
    },
  };
}

export const hasSuggestion = (panel: Panel): boolean => typeof panel.pending?.id === 'string';
/**
 * Whether its computer has a Ghostex from before changes counted at once: it lists only the switches, and takes nothing
 * from the user while a suggestion waits.
 */
export const isOlder = (panel: Panel): boolean => !Array.isArray(panel.history);

/** A switch that isn't what Settings has. */
export const isOwnSwitch = (panel: Panel, draft: CoordinatorDraft, key: Switch | RowSwitch): boolean => {
  const own = draft.config[key];
  return typeof own === 'boolean' && own !== (panel.defaults[key] ?? false);
};

/** How many things on a page are not as in Settings, or wait for the user. */
export function differences(panel: Panel, draft: CoordinatorDraft, page: PageId): number {
  switch (page) {
    case 'overview':
      return hasSuggestion(panel) ? 1 : 0;
    case 'memory':
      return [...rowsOf(draft, 'standingRules'), ...rowsOf(draft, 'sharedStandingRules')].filter(isHeard).length;
    case 'models': {
      if (!followsSettings(panel)) return 0;
      const kinds = kindRows(panel, draft).filter((row) => row.only || row.changed).length;
      const low = Object.values(lowUsage(panel, draft).own).filter((own) => own !== null).length;
      return kinds + low + Object.keys(draft.config.computerRules ?? {}).length;
    }
    case 'playbook': {
      const keys = [...SWITCHES, ...ROW_SWITCHES].map(({ key }) => key);
      const switches = keys.filter((key) => key in panel.defaults && isOwnSwitch(panel, draft, key)).length;
      const { base, now } = playbookMode(panel, draft);
      const parts = playbookParts(panel).filter(({ path }) => isOwnText(panel, draft, path)).length;
      return switches + (now === base ? 0 : 1) + parts;
    }
  }
}

/** The latest changes, each in words; an older Ghostex lists the switches alone. */
export const latestChanges = (panel: Panel): Change[] =>
  (
    panel.history ??
    (panel.changes ?? []).map(({ label, isOn, ...change }) => ({
      ...change,
      text: `${label} turned ${isOn ? 'on' : 'off'}`,
    }))
  ).map((change) => ({ ...change, text: sentText(change.text) }));

/** When it was, on this phone's clock: the time alone today, with its day before. */
export function changeTime(at: string, now = new Date()): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  return date.toDateString() === now.toDateString() ? clockTime(date) : shortDayAndClock(date);
}

/** How many things a page has that are not as in Settings, in words; null with none. */
export function changedHere(count: number): string | null {
  if (count === 0) return null;
  return count === 1 ? t('1 thing changed here') : fill('{count} things changed here', { count });
}

/** How a message to the coordinator begins that changes its Control panel; its playbook says what to do with one. */
export const chatRequest = (): string => `${t('Change your Control panel:')} `;
