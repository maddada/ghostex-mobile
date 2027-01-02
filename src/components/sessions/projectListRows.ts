/**
 * The project list as flat rows (`DrawerBlock`s from drawerModel.ts, one entry for each row on screen), so the list
 * draws only the rows in view: a project with 50 chats was one entry that drew all of them at once. Both looks of the
 * Sessions page (Settings › Sessions, `sessionsPageTop`) draw these rows. Free of React Native, so it loads in a plain
 * `bun test`.
 */

import type { GhostexAiStatus } from '../../contract/ghostexAiElsewhere';
import type {
  CollectionHeaderItem,
  DrawerItem,
  GroupHeaderItem,
  ProjectHeaderItem,
  SessionItem,
  SessionKindLabelItem,
  StateCardItem,
} from '../../contract/grouping';
import { tileRuns } from '../../screens/wall/layout';
import type { DrawerBlock, ProjectCardBlock } from './drawerModel';
import { projectFoldSections } from './projectFold';

/** Where a row stands: the colour of the project group around it, and whether it is in one of a project's own groups. */
type Place = { key: string; machineId: string; rail?: string; inGroup?: boolean };

export type ProjectListRow = Place &
  (
    | { kind: 'collection'; header: CollectionHeaderItem }
    /** `first`: the list starts with it. */
    | { kind: 'project'; header: ProjectHeaderItem; first: boolean }
    /** Ghostex AI's one row, on the computer it stands for; without a chat before its first open. */
    | { kind: 'chief'; item: SessionItem | null; elsewhere: GhostexAiStatus | null }
    /** A project's unfolded folders: what stands right under a header. */
    | { kind: 'underHeader'; header: ProjectHeaderItem }
    | { kind: 'group'; header: ProjectHeaderItem; item: GroupHeaderItem }
    | { kind: 'heading'; item: SessionKindLabelItem }
    | { kind: 'chat'; item: SessionItem }
    | { kind: 'tiles'; items: SessionItem[]; columns: number }
    | { kind: 'older'; item: Extract<DrawerItem, { type: 'COORDINATOR_OLDER' }> }
    | { kind: 'empty'; header: ProjectHeaderItem | null; text: string }
    | { kind: 'state'; item: StateCardItem }
  );

/** Whether a project's folder rows are unfolded (collapseStore.ts `expandedProjectFoldersByMachine`). */
export type FoldersOpen = (machineId: string, projectKey: string) => boolean;

const sessionsOf = (card: ProjectCardBlock): SessionItem[] =>
  card.children.filter((child): child is SessionItem => child.type === 'SESSION');

function projectRows(
  machineId: string,
  card: ProjectCardBlock,
  tileColumns: number | null,
  rail: string | undefined,
  first: boolean,
  foldersOpen: FoldersOpen,
): ProjectListRow[] {
  const { header } = card;
  const place = (key: string, inGroup = false): Place => ({ key, machineId, rail, ...(inGroup ? { inGroup } : {}) });
  const chief = header.isHome === true ? (header.chiefRow ?? { machineId, item: null }) : null;
  const out: ProjectListRow[] =
    chief !== null
      ? [
          {
            key: `chief:${header.key}`,
            machineId: chief.machineId,
            rail,
            kind: 'chief',
            item: chief.item,
            elsewhere: chief.elsewhere ?? null,
          },
        ]
      : [{ ...place(`p:${header.key}`), kind: 'project', header, first }];
  if (header.collapsed) return out;
  if (chief === null && (header.extraFolders ?? []).length > 0 && foldersOpen(machineId, header.projectKey)) {
    out.push({ ...place(`u:${header.key}`), kind: 'underHeader', header });
  }
  const add = (items: readonly DrawerItem[], inGroup: boolean): void => {
    const runs =
      tileColumns === null ? items.map((item) => ({ kind: 'row' as const, item })) : tileRuns(items, tileColumns);
    for (const run of runs) {
      if (run.kind === 'tiles') {
        out.push({ ...place(run.key, inGroup), kind: 'tiles', items: run.items, columns: tileColumns! });
        continue;
      }
      const { item } = run;
      if (item.type === 'SESSION') out.push({ ...place(item.key, inGroup), kind: 'chat', item });
      else if (item.type === 'COORDINATOR_OLDER') out.push({ ...place(item.key, inGroup), kind: 'older', item });
      else if (item.type === 'PROJECT_EMPTY') out.push({ ...place(item.key), kind: 'empty', header, text: item.text });
      else if (item.type === 'SESSION_KIND_LABEL') out.push({ ...place(item.key, inGroup), kind: 'heading', item });
    }
  };
  const sections = projectFoldSections(card.children);
  add(sections.own, false);
  for (const group of sections.groups) {
    out.push({ ...place(group.header.key), kind: 'group', header, item: group.header });
    if (!group.header.collapsed) add(group.rows, true);
  }
  return out;
}

/** `tileColumns`: the session wall, its sessions as tiles, this many side by side; null for rows. */
export function projectListRows(
  blocks: readonly DrawerBlock[],
  tileColumns: number | null,
  foldersOpen: FoldersOpen = () => true,
): ProjectListRow[] {
  return blocks.flatMap((block, index): ProjectListRow[] => {
    const { machineId, listKey: key } = block;
    if (block.kind === 'project')
      return projectRows(machineId, block.card, tileColumns, undefined, index === 0, foldersOpen);
    if (block.kind === 'collection') {
      const rail = block.header.color;
      return [
        { key, machineId, rail, kind: 'collection', header: block.header },
        ...(block.header.collapsed
          ? []
          : block.projects.flatMap((card) => projectRows(machineId, card, tileColumns, rail, false, foldersOpen))),
      ];
    }
    const { item } = block;
    switch (item.type) {
      case 'STATE_CARD':
        return [{ key, machineId, kind: 'state', item }];
      case 'PROJECT_EMPTY':
        return [{ key, machineId, kind: 'empty', header: null, text: item.text }];
      case 'SESSION':
        return tileColumns === null
          ? [{ key, machineId, kind: 'chat', item }]
          : [{ key, machineId, kind: 'tiles', items: [item], columns: tileColumns }];
      case 'COORDINATOR_OLDER':
        return [{ key, machineId, kind: 'older', item }];
      default:
        return [];
    }
  });
}

/** Whether two values say the same, a few levels deep. */
export function sameFields(left: unknown, right: unknown, depth = 0): boolean {
  if (Object.is(left, right)) return true;
  if (depth > 2 || left === null || right === null || typeof left !== 'object' || typeof right !== 'object')
    return false;
  const keys = Object.keys(right);
  return (
    keys.length === Object.keys(left).length &&
    keys.every((key) => sameFields(left[key as never], right[key as never], depth + 1))
  );
}

/** Whether two items of one chat draw the same row. Its session is compared by identity: it has many fields. */
export function sameSessionItem(left: SessionItem, right: SessionItem): boolean {
  return left.session === right.session && sameFields({ ...left, session: 0 }, { ...right, session: 0 });
}

function sameRow(left: ProjectListRow, right: ProjectListRow): boolean {
  if (left.kind !== right.kind || left.rail !== right.rail || left.inGroup !== right.inGroup) return false;
  if (left.kind === 'tiles' || right.kind === 'tiles') return false;
  if ((left.kind === 'chat' || left.kind === 'chief') && (right.kind === 'chat' || right.kind === 'chief')) {
    if (left.item === null || right.item === null) return left.item === right.item && sameFields(left, right);
    return sameSessionItem(left.item, right.item) && sameFields({ ...left, item: 0 }, { ...right, item: 0 });
  }
  return sameFields(left, right);
}

/** The list is built anew with every tap. Rows that say what they said before stay the same objects, so only the others are drawn again. */
export function reuseRows(
  before: readonly ProjectListRow[],
  after: readonly ProjectListRow[],
): readonly ProjectListRow[] {
  const known = new Map(before.map((row) => [`${row.machineId}:${row.key}`, row]));
  const rows = after.map((row) => {
    const old = known.get(`${row.machineId}:${row.key}`);
    return old !== undefined && sameRow(old, row) ? old : row;
  });
  return rows.length === before.length && rows.every((row, index) => row === before[index]) ? before : rows;
}
