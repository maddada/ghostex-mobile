/**
 * What picking a main computer changes on the person's other computers, in words: read from the answer of a
 * computer's `/api/previewSettingsSync`, which works it out (server/src/settings_sync/own_report.rs in the main repo).
 *
 * CDXC:SettingsSync 2026-12-30 SEE-ALSO: the DECISION of 2026-12-28 in the main repo's
 * apps/desktop/src/app/window/settings_modal/tabs/sync/turn_on.rs, which holds here too: computers whose settings
 * differ are never overwritten silently, and nothing is asked when nothing would change. The same cases and words as
 * its confirm; keep the two alike.
 */

import { MainComputerCopy as copy } from '../copy/mainComputer';
import { t } from '../i18n';

export type SettingChange = { title: string; from: string; to: string };
export type ChangedComputer = { serverId: string; name: string; changes: SettingChange[] };

export type MainComputerQuestion = {
  serverId: string;
  name: string;
  /** What changes. */
  body: string;
  /** What isn't known about it, or empty. */
  note: string;
  /** The computers where something changes. */
  computers: ChangedComputer[];
  count: number;
};

/** A computer's answer, or why there is none: each asked one has an older Ghostex, or none could be reached. */
export type PreviewAnswer = Record<string, unknown> | 'older' | 'unreachable';

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.map(record) : []);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

type Computer = ChangedComputer & { known: boolean };

function computersOf(categories: Record<string, unknown>[]): Computer[] {
  const computers = new Map<string, Computer>();
  for (const category of categories) {
    for (const computer of list(category.computers)) {
      const serverId = text(computer.serverId);
      const entry = computers.get(serverId) ?? { serverId, name: text(computer.name) || serverId, changes: [], known: true };
      entry.changes.push(
        ...list(computer.changes).map((change) => ({
          title: text(change.title),
          from: text(change.from),
          to: text(change.to),
        })),
      );
      entry.known = entry.known && computer.known === true;
      computers.set(serverId, entry);
    }
  }
  return [...computers.values()];
}

/** The answer tells for every computer what changes there. */
export function knowsEverything(answer: Record<string, unknown>): boolean {
  const categories = list(answer.categories);
  return (
    record(answer.main).known === true &&
    categories.every((category) => category.mainKnown !== false) &&
    computersOf(categories).every((computer) => computer.known)
  );
}

/**
 * The marks of the list in `answer`, which the pick sends back (`seen`): a computer picks only while they still fit
 * what would change, else it answers with the list as it is now. Empty from a computer without marks.
 */
export function marksOf(answer: PreviewAnswer): string[] {
  if (typeof answer === 'string') return [];
  return [answer.mark, ...list(answer.categories).map((category) => category.mark)].map(text).filter((mark) => mark !== '');
}

/** The question before `computer` becomes the main one, or null when nothing would change on any computer. */
export function mainComputerQuestion(
  computer: { serverId: string; name: string },
  answer: PreviewAnswer,
): MainComputerQuestion | null {
  const { serverId, name } = computer;
  if (answer === 'older' || answer === 'unreachable') {
    const note = answer === 'older' ? copy.mainUnknown(name) : copy.unreachable;
    return { serverId, name, body: copy.follows(name), note, computers: [], count: 0 };
  }
  const categories = list(answer.categories);
  const computers = computersOf(categories);
  const changed = computers.filter((entry) => entry.changes.length > 0);
  const unknown = computers.filter((entry) => !entry.known);
  const mainKnown = record(answer.main).known === true;
  const mainSilent = mainKnown && categories.some((category) => category.mainKnown === false);
  // Put together from every computer: no list of changes, so said in words.
  const merged = categories.filter((category) => category.merged === true);
  const count = changed.reduce((sum, entry) => sum + entry.changes.length, 0);
  if (mainKnown && !mainSilent && merged.length === 0 && unknown.length === 0 && count === 0) return null;

  const names = (entries: Computer[]): string => entries.map((entry) => entry.name).join(', ');
  const body: string[] = [];
  if (!mainKnown) body.push(copy.follows(name));
  else if (count > 0) body.push(copy.changes(count, names(changed)));
  else if (!mainSilent && merged.length === 0) body.push(copy.nothingKnown);
  if (merged.length > 0) body.push(copy.merged(merged.map((category) => t(text(category.label))).join(', '), name));
  // Spaces have a backup file of their own instead (the server's spaces_bridge.rs).
  if (categories.some((category) => category.settingKey !== 'syncSpaces')) body.push(copy.keepsCopy);
  return {
    serverId,
    name,
    body: body.join(' '),
    note: !mainKnown
      ? copy.mainUnknown(name)
      : mainSilent
        ? copy.mainSilent(name)
        : unknown.length > 0
          ? copy.othersUnknown(names(unknown))
          : '',
    computers: changed.map((entry) => ({ serverId: entry.serverId, name: entry.name, changes: entry.changes })),
    count,
  };
}
