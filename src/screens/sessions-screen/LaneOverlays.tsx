/** The sheets of the list by lanes: a lane's menu, Move to lane, and a lane's name (./lanes.ts does what they say). */

import { useState, type ReactElement } from 'react';

import PromptDialog from '../../components/common/PromptDialog';
import ContextMenu, { type ContextMenuItem } from '../../components/sessions/ContextMenu';
import {
  CoordinatorGlyph,
  MessageGlyph,
  MessagePlusGlyph,
  PencilGlyph,
  PlusGlyph,
  TrashGlyph,
} from '../../components/sessions/icons';
import { useSidebarInk } from '../../components/sessions/rows';
import { LaneCopy } from '../../copy';
import type { MergedComputers } from '../../contract/mergedComputers';
import type { GhostexMobileSummary } from '../../contract/mobileSummary';
import type { MachineRecord } from '../../machines/store';
import { LayoutBoardSplitGlyph } from '../../session-menu/glyphs';
import { useAppearance } from '../../theme/useAppearance';
import { laneChoices, type LaneChange } from './lanes';
import { NONE, sessionTitle, type Overlay } from './session-actions';

const ICON = 14;

export function LaneOverlays({
  overlay,
  setOverlay,
  list,
  spaceId,
  summaryOf,
  machineOf,
  change,
  onNewChat,
}: {
  overlay: Overlay;
  setOverlay: (overlay: Overlay) => void;
  /** The list by lanes; null while the list is Classic's. */
  list: MergedComputers | null;
  /** Where a new lane goes; undefined for no Space. */
  spaceId: string | undefined;
  summaryOf: (machineId: string) => GhostexMobileSummary | null;
  machineOf: (machineId: string) => MachineRecord | null;
  change: (change: LaneChange) => void;
  onNewChat: (lane: Extract<Overlay, { kind: 'laneMenu' }>) => void;
}): ReactElement | null {
  const ink = useSidebarInk();
  const appearance = useAppearance();
  if (list === null) return null;
  const close = (): void => setOverlay(NONE);
  const run = (next: LaneChange): void => {
    close();
    change(next);
  };

  if (overlay.kind === 'laneMenu') {
    const { lane } = overlay.header;
    if (lane === undefined) return null;
    const { info, lead } = lane;
    const items: ContextMenuItem[] = [
      {
        kind: 'item',
        key: 'new-chat',
        label: LaneCopy.newChatHere,
        icon: <MessagePlusGlyph size={ICON} color={appearance.foreground} />,
        onPress: () => onNewChat(overlay),
      },
      ...(info.elsewhere === true
        ? []
        : [
            {
              kind: 'item' as const,
              key: 'rename',
              label: LaneCopy.rename,
              icon: <PencilGlyph size={ICON} color={appearance.foreground} />,
              onPress: () => setOverlay({ kind: 'laneName', lane: info }),
            },
          ]),
      ...(lead === null
        ? []
        : [
            { kind: 'separator', key: 'lead-line' } as const,
            {
              kind: 'item' as const,
              key: 'lead',
              label: LaneCopy.coordinator,
              submenu: true,
              icon: <CoordinatorGlyph size={ICON} color={appearance.foreground} />,
              onPress: () => {
                const machine = machineOf(lead.machineId);
                if (machine !== null) setOverlay({ kind: 'sessionMenu', ctx: { machine, item: lead }, menuPath: [] });
              },
            },
          ]),
      ...(info.made === true && info.own !== true
        ? [
            { kind: 'separator', key: 'delete-line' } as const,
            {
              kind: 'item' as const,
              key: 'delete',
              label: LaneCopy.deleteLane,
              destructive: true,
              confirm: true,
              icon: <TrashGlyph size={ICON} color={appearance.danger} />,
              onPress: () => run({ do: 'delete', lane: info.id }),
            },
          ]
        : []),
    ];
    return <ContextMenu visible title={info.name} subtitle={LaneCopy.lane} items={items} onClose={close} />;
  }

  if (overlay.kind === 'moveToLane') {
    const { session } = overlay.ctx.item;
    const chat = session.globalRef;
    const choices = laneChoices(list, session, summaryOf(overlay.ctx.machine.id));
    const items: ContextMenuItem[] = [
      ...choices.lanes.map(({ lane, lead }): ContextMenuItem => ({
        kind: 'item',
        key: `lane:${lane.id}`,
        label: lane.name,
        icon: <CoordinatorGlyph size={ICON} color={lead === null ? ink.muted : ink.mainCrown} />,
        onPress: () => run({ do: 'add', lane: lane.id, chat }),
      })),
      ...(choices.lanes.length > 0 ? [{ kind: 'separator', key: 'line' } as const] : []),
      ...(choices.loose
        ? [
            {
              kind: 'item' as const,
              key: 'loose',
              label: LaneCopy.noProject,
              icon: <MessageGlyph size={ICON} color={appearance.foreground} />,
              onPress: () => run({ do: 'loose', chat }),
            },
          ]
        : []),
      ...(choices.own
        ? [
            {
              kind: 'item' as const,
              key: 'own',
              label: LaneCopy.ownLane,
              icon: <LayoutBoardSplitGlyph size={ICON} color={appearance.foreground} />,
              onPress: () => run({ do: 'own', chat }),
            },
          ]
        : []),
      {
        kind: 'item',
        key: 'new',
        label: LaneCopy.newLane,
        icon: <PlusGlyph size={ICON} color={appearance.foreground} />,
        onPress: () => setOverlay({ kind: 'laneName', chat, title: sessionTitle(session) }),
      },
    ];
    return (
      <ContextMenu visible title={LaneCopy.moveToLane} subtitle={LaneCopy.onlyItsPlace} items={items} onClose={close} />
    );
  }

  if (overlay.kind !== 'laneName') return null;
  const { lane, chat, title } = overlay;
  return (
    <LaneNameDialog
      key={lane?.id ?? 'new'}
      renames={lane?.name}
      moves={title}
      onCancel={close}
      onName={(name) =>
        run(lane === undefined ? { do: 'new', name, chat, space: spaceId } : { do: 'rename', lane: lane.id, name })
      }
    />
  );
}

/** Asks for the name of a new lane, or a new one for a lane. */
export function LaneNameDialog({
  renames,
  moves,
  onName,
  onCancel,
}: {
  /** The name it has; a new lane has none. */
  renames: string | undefined;
  /** The chat that goes into the new lane. */
  moves: string | undefined;
  onName: (name: string) => void;
  onCancel: () => void;
}): ReactElement {
  const [error, setError] = useState<string | null>(null);
  return (
    <PromptDialog
      visible
      title={renames === undefined ? LaneCopy.newLane : LaneCopy.renameLane}
      body={moves === undefined ? undefined : LaneCopy.movesIn(moves)}
      placeholder={LaneCopy.laneName}
      initialValue={renames ?? ''}
      error={error}
      confirmLabel={renames === undefined ? LaneCopy.create : LaneCopy.rename}
      onSubmit={(value) => {
        const name = value.trim();
        if (name.length === 0) setError(LaneCopy.enterName);
        else if (name === renames) onCancel();
        else onName(name);
      }}
      onCancel={onCancel}
    />
  );
}
