/**
 * What the coordinator's suggestion changes, each change in words. An older Ghostex only has the whole draft of it: then
 * it is worked out here with what was there and what comes, so nothing is used that wasn't seen.
 * SEE-ALSO: apps/desktop/src/app/window/coordinator_control/suggestion.rs (main repo; the same).
 */
import { t } from '../i18n';
import { sentText } from '../i18n/sentText';
import {
  followsSettings,
  isHeard,
  placeOf,
  ROW_SWITCHES,
  rowsOf,
  same,
  SWITCHES,
  timeLabel,
  wordsOf,
  type Config,
  type CoordinatorDraft,
  type DraftRow,
  type MemoryRow,
  type PageId,
  type Panel,
} from './controlPanel';
import {
  agentName,
  COMPUTER_RULES,
  kindNotes,
  kindTitle,
  LOW_USAGE,
  withOwnRows,
  type WorkKind,
  type WorkPick,
} from './workKinds';

export type Suggested = { text: string; page: string; words: string };

export function suggested(panel: Panel): Suggested[] {
  const { changes, draft } = panel.pending;
  if (Array.isArray(changes))
    return changes.flatMap(({ text, page, words, from, to }) => {
      // gxserver's sentence says which row it is, not what was there and what comes.
      const rows = from === undefined || to === undefined ? [] : changesTo({ ...panel, draft: alone(from) }, alone(to));
      return rows.length > 0 ? rows : [{ text: sentText(text), page, words: words ?? '' }];
    });
  return draft === undefined ? [] : changesTo(panel, draft);
}

/** One row of a draft as a whole draft with nothing beside it. */
const alone = (row: DraftRow): CoordinatorDraft => ({
  goal: '',
  instructions: '',
  memory: [],
  firstRequest: '',
  ...row,
  config: (row.config ?? {}) as Config,
});

const isBranch = (value: unknown): value is object => typeof value === 'object' && value !== null;

/** Each difference between two values as "where: before → after", for what has no words of its own. */
function raw(from: unknown, to: unknown, where: string): string[] {
  if (same(from, to)) return [];
  const name = where === '' ? '' : `${where}: `;
  const isPlain = (side: unknown) => !isBranch(side) && side !== null && side !== undefined;
  if (isPlain(from) || isPlain(to) || (!isBranch(from) && !isBranch(to))) {
    const [before, after] = [from, to].map((side) => (isBranch(side) ? JSON.stringify(side) : String(side ?? '–')));
    return [`${name}${before} → ${after}`];
  }
  const [was, now] = [from, to].map((side) => (isBranch(side) ? side : {}) as Record<string, unknown>) as [
    Record<string, unknown>,
    Record<string, unknown>,
  ];
  return [...new Set([...Object.keys(was), ...Object.keys(now)])].flatMap((key) =>
    raw(was[key], now[key], `${where} ${key}`.trim()),
  );
}

function changesTo(panel: Panel, next: CoordinatorDraft): Suggested[] {
  const { draft } = panel;
  const out: Suggested[] = [];
  const add = (page: PageId, text: string, words = '') => out.push({ text, page, words });
  const [was, now] = [draft.config, next.config];

  const texts: [PageId, string, string | null | undefined, string | null | undefined][] = [
    ['overview', 'Goal', draft.goal, next.goal],
    ['overview', 'Instructions', draft.instructions, next.instructions],
    ...[...new Set([...Object.keys(was.sections ?? {}), ...Object.keys(now.sections ?? {})])].map(
      (id): [PageId, string, string | undefined, string | undefined] => {
        const label = panel.defaults.sections.find((section) => section.id === id)?.label ?? id;
        return ['playbook', `Playbook: ${label}`, was.sections?.[id], now.sections?.[id]];
      },
    ),
    ['playbook', 'Extra rules', was.extraRules, now.extraRules],
    ['playbook', 'What every thread is told', was.workerRules, now.workerRules],
    ['playbook', 'Your own playbook', was.customPrompt, now.customPrompt],
  ];
  for (const [page, name, from, to] of texts) {
    if ((from ?? null) === (to ?? null)) continue;
    const words = to ?? '';
    const how = (to ?? null) === null ? 'as in Settings again' : words.trim() === '' ? 'removed' : 'changed';
    add(page, sentText(`${name} ${how}`), words);
  }

  for (const list of ['standingRules', 'sharedStandingRules', 'memory', 'sharedMemory'] as const) {
    const [before, after] = [rowsOf(draft, list), rowsOf(next, list)];
    const everyone = list.startsWith('shared') ? t('All coordinators in this project') : '';
    const about = (...words: string[]) => [...words, everyone].filter((part) => part !== '').join('\n');
    const time = (row: MemoryRow) => (typeof row === 'string' ? '' : timeLabel(row.when));
    const inFull = (row: MemoryRow) => `${time(row)}: ${wordsOf(row)}`;
    for (const row of after) {
      const old = before[placeOf(before, row)];
      const name = typeof row === 'string' ? 'Note' : 'Rule';
      if (old === undefined) add('memory', sentText(`${name} added: ${wordsOf(row)}`), about(time(row)));
      else if (inFull(old) !== inFull(row))
        add('memory', sentText(`Rule changed: ${wordsOf(row)}`), about(`${inFull(old)} → ${inFull(row)}`));
      else if (isHeard(old) !== isHeard(row))
        add('memory', sentText(`Rule changed: ${wordsOf(row)}`), about(...raw(!isHeard(old), !isHeard(row), 'confirmed')));
    }
    for (const row of before) {
      const name = typeof row === 'string' ? 'Note' : 'Rule';
      if (placeOf(after, row) < 0) add('memory', sentText(`${name} removed: ${wordsOf(row)}`), about(time(row)));
    }
    const places = after.map((row) => placeOf(before, row)).filter((at) => at >= 0);
    const inOrder = (all: number[]) => all.map((at) => wordsOf(before[at]!)).join(' · ');
    const sorted = [...places].sort((one, two) => one - two);
    if (!same(places, sorted)) add('memory', t('Control panel changed'), about(`${inOrder(sorted)} → ${inOrder(places)}`));
  }

  const known = new Set<string>(['profile', 'mode', 'sections', 'extraRules', 'workerRules', 'customPrompt']);
  if (followsSettings(panel)) {
    for (const key of ['work', 'lowUsage', 'computerRules']) known.add(key);
    for (const [text, words] of rowChanges(panel, next)) add('models', sentText(text), words);
  }
  // The last one is turned on in the chat alone.
  for (const { key, label } of [...SWITCHES, ...ROW_SWITCHES, { key: 'cloudSubworkers', label: 'Claude cloud subworkers' }]) {
    known.add(key);
    const [from, to] = [was, now].map((config) => (config as Record<string, unknown>)[key] ?? null);
    if (from !== to)
      add('playbook', sentText(`${label} ${to === null ? 'as in Settings again' : to === true ? 'turned on' : 'turned off'}`));
  }
  if ((was.mode ?? '') !== (now.mode ?? ''))
    add(
      'playbook',
      t(
        now.mode === 'custom'
          ? 'Your own playbook is used'
          : now.mode === 'ghostex'
            ? "Ghostex's playbook is used"
            : 'Playbook as in Settings again',
      ),
    );
  const [profile, nextProfile] = [was.profile ?? '', now.profile ?? ''];
  if (profile !== nextProfile) add('playbook', t('Control panel changed'), raw(profile || null, nextProfile || null, 'profile').join('\n'));
  const [restWas, restNow] = [was, now] as unknown as [Record<string, unknown>, Record<string, unknown>];
  for (const key of new Set([...Object.keys(restWas), ...Object.keys(restNow)])) {
    const words = known.has(key) ? [] : raw(restWas[key], restNow[key], key);
    if (words.length > 0) add('playbook', t('Control panel changed'), words.join('\n'));
  }
  // What none of them says.
  const rest = out.length > 0 ? [] : raw(draft, next, '');
  if (rest.length > 0) add('overview', t('Control panel changed'), rest.join('\n'));
  return out;
}

/** With its agent, and by its ids where the agent that suggests it gave no names. */
const pickInFull = (pick: WorkPick): string =>
  [agentName(pick.agentLabel || pick.agent), pick.modelLabel || pick.model, pick.effortLabel || pick.effort]
    .filter(Boolean)
    .join(' · ');

/** What changes in the rows of the Models page: which one, and what was there and what comes. */
function rowChanges(panel: Panel, next: CoordinatorDraft): [string, string][] {
  const [was, now] = [withOwnRows(panel.draft.config), withOwnRows(next.config)];
  const settings = t('As in Settings');
  const out: [string, string][] = [];
  const add = (text: string, from: unknown, to: unknown, words: (side: never) => string, title = '') => {
    if (same(from, to)) return;
    const [before, after] = [words(from as never), words(to as never)];
    // What differs may have no words on the row.
    const said = before === after || before === '' || after === '' ? raw(from, to, '').join('\n') : `${before} → ${after}`;
    out.push([text, title === '' ? said : `${title}: ${said}`]);
  };
  const computers = (panel.computerRules ?? []).map(({ serverId, name }) => ({ id: serverId ?? '', name }));
  for (const id of new Set([...was.work, ...now.work].map((kind) => kind.id))) {
    const [from, to] = [was, now].map((side) => side.work.find((kind) => kind.id === id));
    const known = (to ?? from)!;
    const how = known.only !== true || (from && to) ? 'changed' : to ? 'added' : 'removed';
    add(`Kind of work ${how}: ${kindTitle(known)}`, from, to, (kind: WorkKind | undefined) => {
      if (kind === undefined) return known.only === true ? t('None') : settings;
      const notes = kindNotes(kind, computers);
      if (kind.unused === true) return notes.join(' · ');
      return [...(kind.only === true ? [kind.name] : []), ...kind.models.map(pickInFull), ...notes].join(', ');
    });
  }
  const choice = (list: readonly { value: string; label: string }[]) => (value: string | null | undefined) =>
    (value ?? null) === null ? settings : t(list.find((entry) => entry.value === value)?.label ?? value!);
  const [low, lowNext] = [was.lowUsage, now.lowUsage];
  const onOff = (on: boolean | null) => (on === null ? settings : t(on ? 'On' : 'Off'));
  const agent = (id: string | null) =>
    id === null ? settings : agentName(panel.agents.find(({ agentId }) => agentId === id)?.name ?? id);
  const changed = 'When usage runs low changed';
  add(changed, low.carryOn, lowNext.carryOn, onOff, t('Go on with the next model'));
  add(changed, low.choice, lowNext.choice, choice(LOW_USAGE), t('When an agent runs low'));
  add(changed, low.otherAgent, lowNext.otherAgent, agent, t('Switch to'));
  for (const id of new Set([...Object.keys(was.computerRules), ...Object.keys(now.computerRules)])) {
    const [from, to] = [was.computerRules[id], now.computerRules[id]];
    add(`Threads on ${(to ?? from)!.name} changed`, from?.rule, to?.rule, choice(COMPUTER_RULES));
  }
  return out;
}
