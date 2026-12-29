/**
 * The project list as flat rows (`DrawerBlock`s from drawerModel.ts, one entry for each row on screen), so the list
 * draws only the rows in view: a project with 50 chats was one entry that drew all of them at once. Both looks of the
 * Sessions page (Settings › Sessions, `sessionsPageTop`) draw these rows. Free of React Native, so it loads in a plain
 * `bun test`.
 */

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
    | { kind: 'project'; header: ProjectHeaderItem }
    /** Ghostex AI's one row, on the computer it stands for; without a chat before its first open. */
    | { kind: 'chief'; item: SessionItem | null }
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

const sessionsOf = (card: ProjectCardBlock): SessionItem[] =>
  card.children.filter((child): child is SessionItem => child.type === 'SESSION');

/** The computer most of these chats run on; null without chats. */
export function usualComputer(items: readonly SessionItem[]): string | null {
  const counts = new Map<string, number>();
  for (const { machineId } of items) counts.set(machineId, (counts.get(machineId) ?? 0) + 1);
  let usual: string | null = null;
  for (const [machineId, count] of counts) if (usual === null || count > counts.get(usual)!) usual = machineId;
  return usual;
}

/** The cards of every project in the list, those of a closed project group aside. */
export const cardsShown = (blocks: readonly DrawerBlock[]): ProjectCardBlock[] =>
  blocks.flatMap((block) =>
    block.kind === 'project' ? [block.card] : block.kind === 'collection' ? block.projects : [],
  );

/** The chats of every open project, on whichever computer. */
export const chatsShown = (blocks: readonly DrawerBlock[]): SessionItem[] => cardsShown(blocks).flatMap(sessionsOf);

function projectRows(
  machineId: string,
  card: ProjectCardBlock,
  tileColumns: number | null,
  rail: string | undefined,
): ProjectListRow[] {
  const { header } = card;
  const place = (key: string, inGroup = false): Place => ({ key, machineId, rail, ...(inGroup ? { inGroup } : {}) });
  const chief = header.isHome === true ? (header.chiefRow ?? { machineId, item: null }) : null;
  const out: ProjectListRow[] =
    chief !== null
      ? [{ key: `chief:${header.key}`, machineId: chief.machineId, rail, kind: 'chief', item: chief.item }]
      : [{ ...place(`p:${header.key}`), kind: 'project', header }];
  if (header.collapsed) return out;
  if (chief === null && (header.extraFolders ?? []).length > 0) {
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
export function projectListRows(blocks: readonly DrawerBlock[], tileColumns: number | null): ProjectListRow[] {
  return blocks.flatMap((block): ProjectListRow[] => {
    const { machineId, listKey: key } = block;
    if (block.kind === 'project') return projectRows(machineId, block.card, tileColumns, undefined);
    if (block.kind === 'collection') {
      const rail = block.header.color;
      return [
        { key, machineId, rail, kind: 'collection', header: block.header },
        ...(block.header.collapsed
          ? []
          : block.projects.flatMap((card) => projectRows(machineId, card, tileColumns, rail))),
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
