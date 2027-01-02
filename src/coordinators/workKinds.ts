/**
 * A coordinator's kinds of work as its computer keeps them (`Kind` in the main repo's
 * server/src/coordinators/kinds.rs): the three fixed ones and the user's own, each with the models its threads start
 * on. Settings › Coordinators and a coordinator's Control panel both show them through
 * screens/settings/CoordinatorWorkKinds.tsx; here is what the two share without drawing anything.
 *
 * SEE-ALSO: CDXC:Coordinators 2027-01-02 DECISION in kinds.rs (what the user decided), and the desktop's
 * apps/desktop/src/app/window/work_kinds.rs and coordinator_control.rs, which do the same.
 */

import { currentLanguage, t } from '../i18n';
import { fill } from '../i18n/fill';
import { clockTime, dayAndClock } from '../time/clock';

/** How many models a kind of work can name (server/src/coordinators/setup_lineup.rs). */
export const MODELS_MAX = 6;

/** A saved pick as the computer's setup keeps it. */
export type WorkPick = {
  agent: string;
  agentLabel?: string;
  model: string;
  modelLabel?: string;
  effort: string;
  effortLabel?: string;
};

export type WorkKind = {
  id: string;
  name: string;
  when?: string;
  models: WorkPick[];
  /** Skips the models of the provider that did the work. */
  otherProvider?: boolean;
  /** Starts with the model that would waste most at its reset. */
  mostLeft?: boolean;
  /** '' is the coordinator's own computer; `auto`, `main` or a computer's server id. */
  computer?: string;
  /** In a Control panel: a kind that is only there, and one from Settings it leaves out. */
  only?: boolean;
  unused?: boolean;
};

/** One row, and how it stands to Settings in a Control panel; `settings` is what Settings' own models are in short. */
export type KindRow = { kind: WorkKind; only: boolean; changed: boolean; settings?: string };

/** A model that new threads skip now (server/src/coordinators/agent_room.rs `models_without_room`). */
export type NoRoom = { agent: string; model: string; until?: string | null; signedOut?: boolean };

/** The fixed kinds: the setup's key, what a request calls it, the row's title. */
export const FIXED_KINDS = [
  { id: 'large', word: 'large', title: 'Large and complex work' },
  { id: 'hard', word: 'focused', title: 'Hard, focused work' },
  { id: 'simple', word: 'simple', title: 'Simple work' },
] as const;

type Setup = {
  allKinds?: WorkKind[];
  work?: Record<string, WorkPick | undefined>;
  then?: Record<string, WorkPick[] | undefined>;
};

export const fixedKind = (id: string) => FIXED_KINDS.find((kind) => kind.id === id);

/** What a request calls the kind. */
export const kindWord = (id: string): string => fixedKind(id)?.word ?? id;

export const kindTitle = (kind: WorkKind): string => {
  const fixed = fixedKind(kind.id);
  return fixed === undefined ? kind.name : t(fixed.title);
};

/** The kinds of a setup, the fixed ones first. A Ghostex from before own kinds has `work` and `then`. */
export function kindsOf(setup: Setup): WorkKind[] {
  if (Array.isArray(setup.allKinds)) return setup.allKinds;
  return FIXED_KINDS.map(({ id, title }) => {
    const first = setup.work?.[id];
    return {
      id,
      name: title,
      models: first === undefined ? [] : [first, ...(setup.then?.[id] ?? [])].slice(0, MODELS_MAX),
    };
  });
}

/** "Claude" for "Claude CLI". */
export const agentName = (name: string): string => (name.endsWith(' CLI') ? name.slice(0, -4) : name);

/** "Opus 5.5 · High", or the agent's name when it starts on its own model. */
export function pickLabel(pick: WorkPick): string {
  // What an agent wrote down may have no names.
  const model = pick.modelLabel || pick.model || '';
  const effort = pick.effortLabel || (pick.modelLabel ? '' : pick.effort) || '';
  if (model === '') return agentName(pick.agentLabel || pick.agent);
  return effort === '' ? model : `${model} · ${effort}`;
}

export const sameModel = (one: WorkPick, two: WorkPick): boolean =>
  one.agent === two.agent && (one.model ?? '') === (two.model ?? '') && (one.effort ?? '') === (two.effort ?? '');

/** Whether both start the same models in the same order. */
const sameModels = (one: WorkKind, two: WorkKind): boolean =>
  one.models.length === two.models.length && one.models.every((model, at) => sameModel(model, two.models[at]!));

/** Whether two kinds say the same: what a Control panel's row differs in from Settings'. */
export function sameKind(one: WorkKind, two: WorkKind): boolean {
  return (
    one.unused !== true &&
    (one.when ?? '') === (two.when ?? '') &&
    (one.computer ?? '') === (two.computer ?? '') &&
    (one.otherProvider === true) === (two.otherProvider === true) &&
    (one.mostLeft === true) === (two.mostLeft === true) &&
    sameModels(one, two)
  );
}

/** The models of a kind on one line: the first two with their effort, and how many more there are. */
export function modelsInShort(kind: WorkKind): string {
  const short = kind.models.slice(0, 2).map(pickLabel).join(', ');
  return kind.models.length > 2 ? `${short} +${kind.models.length - 2}` : short;
}

/** Settings' kinds as one coordinator uses them, then those that are only there. */
export function panelRows(settings: WorkKind[], own: WorkKind[]): KindRow[] {
  const rows = settings.map((base): KindRow => {
    const instead = own.find((kind) => kind.id === base.id && kind.only !== true);
    if (instead === undefined) return { kind: base, only: false, changed: false };
    const kind = {
      ...instead,
      name: base.name,
      models: (instead.models ?? []).length === 0 ? base.models : instead.models,
    };
    const changed = !sameKind(kind, base);
    return { kind, only: false, changed, ...(sameModels(kind, base) ? {} : { settings: modelsInShort(base) }) };
  });
  // One without models of its own starts the focused work's, as its threads do.
  const focused = rows.find(({ kind }) => kind.id === 'hard')?.kind.models ?? [];
  const only = own.filter((kind) => kind.only === true);
  return [
    ...rows,
    ...only.map((kind) => ({
      kind: (kind.models ?? []).length === 0 ? { ...kind, models: focused } : kind,
      only: true,
      changed: false,
    })),
  ];
}

/** A Control panel's own rows after `kind` changed; one that says the same as Settings follows it again. */
export function putKind(settings: WorkKind[], own: WorkKind[], kind: WorkKind): WorkKind[] {
  const base = settings.find((entry) => entry.id === kind.id);
  if (kind.only !== true && base !== undefined && sameKind(kind, base)) return dropKind(own, kind.id);
  const was = own.find((entry) => entry.id === kind.id);
  if (was === undefined) return [...own, kind];
  // One that follows others' models goes on doing so until its own are picked.
  const shown = panelRows(settings, own).find((row) => row.kind.id === kind.id)?.kind;
  const follows = (was.models ?? []).length === 0 && shown !== undefined && sameModels(shown, kind);
  return own.map((entry) => (entry !== was ? entry : follows ? { ...kind, models: [] } : kind));
}

export const dropKind = (own: WorkKind[], id: string): WorkKind[] => own.filter((entry) => entry.id !== id);

export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** What a line says of a model that new threads skip now; null with room. */
export function noRoomWords(rows: readonly NoRoom[] | undefined, pick: WorkPick, now = new Date()): string | null {
  const row = rows?.find((entry) => entry.agent === pick.agent && entry.model === pick.model);
  if (row === undefined) return null;
  if (row.signedOut === true) return t('Signed out');
  const until = new Date(row.until ?? '');
  if (Number.isNaN(until.getTime())) return t('No room');
  // An answer from before its usage was reset.
  if (until <= now) return null;
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const days = (day(until) - day(now)) / 86_400_000;
  const format: Intl.DateTimeFormatOptions = days < 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' };
  const time = days === 0 ? clockTime(until) : dayAndClock(until.toLocaleDateString(currentLanguage(), format), until);
  return fill('No room until {time}', { time });
}

/** The rows a Control panel has of Settings, beside its `config.work`. */
export type OwnRows = {
  work: WorkKind[];
  lowUsage: { carryOn: boolean | null; choice: string | null; otherAgent: string | null };
  computerRules: Record<string, { name: string; rule: string }>;
  continueWorkers: boolean | null;
  closeFinished: boolean | null;
};

/**
 * `config` with the rows it has nothing for written down as such. The computer leaves them out, and reads a missing
 * `work` as an app that doesn't know it.
 */
export function withOwnRows<Config extends Partial<OwnRows>>(config: Config): Config & OwnRows {
  return {
    ...config,
    work: config.work ?? [],
    lowUsage: { carryOn: null, choice: null, otherAgent: null, ...config.lowUsage },
    computerRules: config.computerRules ?? {},
    continueWorkers: config.continueWorkers ?? null,
    closeFinished: config.closeFinished ?? null,
  };
}

export const LOW_USAGE = [
  { value: 'switch', label: 'Switch agent' },
  { value: 'ask', label: 'Ask me' },
  { value: 'stay', label: 'Wait for reset' },
] as const;

/** What a choice of `LOW_USAGE` does, as the computer's Settings say it. */
export const lowUsageWords = (choice: string): string =>
  choice === 'switch'
    ? 'Once every account of an agent has little room left, new threads start on the agent you pick below.'
    : choice === 'stay'
      ? 'New threads stay on the same agent and wait for its usage to reset.'
      : 'The coordinator asks you once before it starts new threads on another agent.';

export const COMPUTER_RULES = [
  { value: 'always', label: 'Always' },
  { value: 'away', label: "Only when I'm away" },
  { value: 'never', label: 'Never' },
] as const;

/** Where a kind's threads start, in words; '' for a computer that is no longer there. */
export function computerWords(computer: string, computers: readonly { id: string; name: string }[]): string {
  if (computer === '') return t('Default computer');
  if (computer === 'auto') return t('Any free computer');
  if (computer === 'main') return t('Main computer');
  return computers.find((row) => row.id === computer)?.name ?? t('Another computer');
}

/** The short lines under a row's title. */
export function kindNotes(kind: WorkKind, computers: readonly { id: string; name: string }[]): string[] {
  if (kind.unused === true) return [t('Not used here')];
  const notes: string[] = [];
  const when = (kind.when ?? '').trim();
  if (when !== '') notes.push(when);
  if (kind.otherProvider === true) notes.push(t('Another provider than the work'));
  if (kind.mostLeft === true && kind.models.length > 1) notes.push(t('Most left to use first'));
  if ((kind.computer ?? '') !== '') notes.push(computerWords(kind.computer ?? '', computers));
  return notes;
}
