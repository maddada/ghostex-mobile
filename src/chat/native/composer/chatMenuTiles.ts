import { ChatMenuCopy } from '../../../copy';
import { beadsOnIn } from '../../../beads/featureSwitch';
import type { GhostexMobileSummary } from '../../../contract/mobileSummary';
import { closeAfterDoneOnIn, delayedSendOnIn } from '../../../sessions/delayedActionsSwitch';
import { sessionNotesOnIn } from '../../../sessions/sessionNotesSwitch';
import { voiceAgentOnIn } from '../../../voice/featureSwitch';
import {
  assembleSessionMenu,
  BUNDLED_LAYOUT,
  tidySeparators,
  type SessionMenuLayout,
  type SessionMenuMake,
  type SessionMenuNode,
} from '../../../session-menu/layout';
import type { MenuRow } from './MenuSheet';

export const tileIds = (layout: SessionMenuLayout) =>
  layout.spots.phoneChat.flatMap((node) => ('tiles' in node ? node.tiles : []));

// A page with a one-row core keeps its original menu until edited. The app supplies both rows for an edit.
export function chatMenuLayout(source: SessionMenuLayout, editing: boolean): SessionMenuLayout {
  if (!source.spots.phoneChat) return BUNDLED_LAYOUT;
  return editing && tileIds(source).length !== 8 ? BUNDLED_LAYOUT : source;
}

export function defaultChatTiles(layout: SessionMenuLayout): string[] {
  return tileIds(chatMenuLayout(layout, true));
}

export function assignChatTile(slots: readonly string[], position: number, id: string): readonly string[] {
  const previous = slots[position];
  if (!previous || previous === id || !Object.hasOwn(ChatMenuCopy.labels, id)) return slots;
  const other = slots.indexOf(id);
  const next = [...slots];
  next[position] = id;
  if (other !== -1) next[other] = previous;
  return next;
}

const switches = new Map<string, (summary: GhostexMobileSummary) => boolean>([
  ['voiceCall', voiceAgentOnIn],
  ['note', sessionNotesOnIn],
  ['delayedSend', delayedSendOnIn],
  ['closeAfterDone', closeAfterDoneOnIn],
  ['beads', beadsOnIn],
]);

export function chatTileGroups(
  source: SessionMenuLayout,
  summaries: readonly (GhostexMobileSummary | null | undefined)[],
) {
  const layout = chatMenuLayout(source, true);
  const nodes = layout.spots.phoneChat;
  const available = (id: string) => {
    const enabled = switches.get(id);
    return Object.hasOwn(ChatMenuCopy.labels, id) && (!enabled || summaries.some((s) => s != null && enabled(s)));
  };
  const choices = (rows: SessionMenuNode[]) =>
    rows.flatMap((node) => {
      if (!('row' in node)) return [];
      if (node.row === 'chatToolbar') return ['expand', 'terminalView'];
      return available(node.row) ? [node.row] : [];
    });
  const groups: { key: string; title: string; ids: string[] }[] = [
    { key: 'defaults', title: ChatMenuCopy.defaults, ids: tileIds(layout).filter(available) },
    { key: 'menu', title: ChatMenuCopy.menu, ids: choices(nodes) },
  ];
  for (const node of nodes) {
    if (!('more' in node)) continue;
    for (const group of node.groups ?? []) {
      if ('group' in group) {
        const title = group.group === 'Write' ? ChatMenuCopy.write : ChatMenuCopy.chat;
        groups.push({ key: group.group, title, ids: choices(group.rows) });
      }
    }
  }
  return [...groups, { key: 'project', title: ChatMenuCopy.project, ids: ['projectActions'] }];
}

function withSettings(rows: SessionMenuNode[]): SessionMenuNode[] {
  const index = rows.findIndex((item) => 'row' in item && item.row === 'killSession');
  const at = index < 0 ? rows.length : index;
  return [...rows.slice(0, at), { separator: true }, { row: 'customizeMenu' }, { separator: true }, ...rows.slice(at)];
}

/** Move only the offered contribution. A toolbar can also hold Copy Report, and the coordinator place can be Unlink. */
export function placeChatTiles(
  layout: SessionMenuLayout,
  fill: (id: string) => MenuRow[],
  make: SessionMenuMake<MenuRow>,
  slots: readonly string[] | undefined,
  projectActions: MenuRow | undefined,
): MenuRow[] {
  const picked = new Map<string, MenuRow>();
  const defaults = slots === undefined ? [] : tileIds(layout);
  const moveToGroup = (node: SessionMenuNode): SessionMenuNode => {
    if (!('group' in node) || (node.group !== 'Write' && node.group !== 'Chat')) return node;
    const first = defaults.filter((id) => (id === 'attach') === (node.group === 'Write')).map((row) => ({ row }));
    return { ...node, rows: [...first, ...node.rows] };
  };
  const phoneChat = layout.spots.phoneChat.map((node): SessionMenuNode => {
    if (!('more' in node)) return node;
    return {
      more: withSettings(node.more),
      groups: node.groups === undefined ? undefined : withSettings(node.groups.map(moveToGroup)),
    };
  });

  const contribute = (place: string): MenuRow[] => {
    if (place === 'customizeMenu') {
      return [
        {
          id: 'customizeMenu',
          label: ChatMenuCopy.title,
          iconPath: 'titlebar/settings.svg',
          command: { type: 'host', action: 'customizeMenu' },
        },
      ];
    }
    const rows: MenuRow[] = fill(place).map((row) => ({
      tileKey: place,
      ...row,
      ...(place === 'coordinator' && row.children ? { id: place } : {}),
    }));
    if (!slots) return rows;
    return rows.filter((row) => {
      if (place === 'coordinator' && !row.children) return true;
      if (place === 'close' || place === 'killSession' || place === 'chatOptions') return true;
      const id = place === 'chatToolbar' ? row.id : place;
      if (typeof id !== 'string' || !slots.includes(id)) return true;
      picked.set(id, row);
      return false;
    });
  };
  const assemble = (nodes: SessionMenuNode[]) =>
    assembleSessionMenu({ ...layout, spots: { ...layout.spots, phoneChat: nodes } }, 'phoneChat', contribute, make);
  if (!slots) return assemble(phoneChat);

  // Keep the boundary until the tiles and lone rows are in place, even when every chat row has moved.
  const line = phoneChat.findIndex((row) => 'separator' in row);
  const own = assemble(phoneChat.slice(0, line).filter((row) => !('tiles' in row)));
  const session = assemble(phoneChat.slice(line + 1));
  if (projectActions) picked.set('projectActions', projectActions);
  const groups: MenuRow[] = [];
  const singles: MenuRow[] = [];
  for (const start of [0, 4]) {
    const tiles = slots.slice(start, start + 4).map((id, offset) => {
      const row = picked.get(id);
      return row ? { ...row, id, slot: start + offset + 1 } : { gap: true };
    });
    const offered = tiles.filter((tile) => 'slot' in tile);
    if (offered.length === 1) singles.push(...offered);
    else if (offered.length > 1) groups.push({ tiles });
  }
  return tidySeparators([...groups, ...own, ...singles, make.separator(), ...session], make.isSeparator);
}
