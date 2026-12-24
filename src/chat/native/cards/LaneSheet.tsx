/**
 * What the lane half of the where pill opens in Ghostex Flow's layout (`WherePill.tsx`): the lane's name and Space, a
 * row per fact about it, its coordinator's opening that chat, and Move this chat to another lane, whose list takes the
 * sheet's place (screens/sessions-screen/lanes.ts does the move, with Undo).
 */

import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { useSidebarInk } from '../../../components/sessions/rows';
import { LaneCopy } from '../../../copy';
import { countSectionSessions } from '../../../contract/grouping';
import type { GhostexSession } from '../../../contract/mobileSummary';
import { useInventoryStore } from '../../../inventory/store';
import { computerShortName } from '../../../machines/computerShortNames';
import { useComputerIconsStore } from '../../../machines/computerIcons';
import { machineNameById } from '../../../machines/store';
import { LaneNameDialog } from '../../../screens/sessions-screen/LaneOverlays';
import {
  canMoveToLane,
  isOneChat,
  laneChoices,
  runLaneChange,
  spaceOfNewLane,
  type LaneChange,
} from '../../../screens/sessions-screen/lanes';
import { sessionTitle } from '../../../screens/sessions-screen/session-actions';
import type { ChatLane } from '../../../sessions/shownLanes';
import { orderedSpaces } from '../../../spaces/spaceFilter';
import { Glyph, type GlyphName } from '../composer/icons';
import { Sheet } from '../composer/Sheet';
import { useTranscriptTheme } from '../transcript/theme';
import { useWhereStyles } from './WherePill';

export function LaneSheet({
  at,
  open,
  onClose,
}: {
  at: ChatLane | null;
  open: boolean;
  onClose: () => void;
}): ReactElement {
  const styles = useWhereStyles();
  const P = useTranscriptTheme();
  const ink = useSidebarInk();
  const [page, setPage] = useState<'lane' | 'move' | 'name'>('lane');
  useEffect(() => {
    if (!open) setPage('lane');
  }, [open]);
  const facts = useMemo(() => (open && at !== null ? laneFacts(at) : null), [open, at]);
  const session = at?.session ?? null;
  const shown = at?.shown ?? null;
  const lane = at?.lane ?? null;
  const movable = shown !== null && session !== null && canMoveToLane(shown.list, session);

  const row = (icon: GlyphName, label: string, value: string, detail = '', color?: string, onPress?: () => void) => {
    const line = (
      <>
        <Glyph name={icon} size={15} color={color ?? P.cardMuted} />
        <Text style={styles.rowLabel} numberOfLines={1}>
          {label}
        </Text>
        <View style={styles.rowValue}>
          <Text style={styles.value} numberOfLines={1}>
            {value}
          </Text>
          {detail.length > 0 ? (
            <Text style={styles.detail} numberOfLines={1}>
              {detail}
            </Text>
          ) : null}
        </View>
        {onPress === undefined ? null : <Glyph name="chevron-right" size={14} color={P.cardMuted} />}
      </>
    );
    return (
      <View key={label} style={styles.row}>
        {onPress === undefined ? (
          <View style={styles.rowLine}>{line}</View>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={onPress}
            style={({ pressed }) => [styles.rowLine, pressed && styles.rowPressed]}
          >
            {line}
          </Pressable>
        )}
      </View>
    );
  };
  const pick = (key: string, icon: GlyphName, label: string, onPress: () => void, color?: string) => (
    <View key={key} style={styles.row}>
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [styles.rowLine, pressed && styles.rowPressed]}
      >
        <Glyph name={icon} size={16} color={color ?? P.cardMuted} />
        <Text style={styles.value} numberOfLines={1}>
          {label}
        </Text>
      </Pressable>
    </View>
  );
  const run = (change: LaneChange): void => {
    onClose();
    if (shown !== null) void runLaneChange(shown.computer, change);
  };

  const details = (): ReactElement[] => {
    if (lane === null || facts === null || shown === null) return [];
    const { lead } = lane;
    const leadAt = lead === null ? undefined : shown.list.origins.get(lead);
    const coordinator = lead !== null && leadAt !== undefined && !isOneChat(lane);
    return [
      ...(coordinator
        ? [
            row('coordinator-crown-points', LaneCopy.coordinator, sessionTitle(lead), '', ink.mainCrown, () => {
              onClose();
              if (leadAt.session.sessionId !== session?.sessionId || leadAt.session.projectId !== session.projectId) {
                shown.open(leadAt.machineId, leadAt.session);
              }
            }),
          ]
        : []),
      ...(facts.projects.length > 0
        ? [row('folder', facts.projects.length > 1 ? LaneCopy.projects : LaneCopy.project, facts.projects.join(', '))]
        : []),
      row('message-circle', LaneCopy.chats, String(facts.chats.length), stateOf(facts.chats, shown.list.summary.capabilities)),
      ...(facts.threads.length > 0
        ? [row('stack', LaneCopy.threads, String(facts.threads.length), stateOf(facts.threads, shown.list.summary.capabilities))]
        : []),
      row(
        'device-desktop',
        facts.computers.length > 1 ? LaneCopy.computers : LaneCopy.computer,
        facts.computers.join(', '),
      ),
    ];
  };

  const moves = (): ReactElement[] => {
    if (shown === null || session === null) return [];
    const machineId = [...shown.list.origins.values()].find((origin) => origin.session === session)?.machineId ?? '';
    const summary = useInventoryStore.getState().inventoriesByMachineId[machineId]?.summary ?? null;
    const choices = laneChoices(shown.list, session, summary);
    const chat = session.globalRef;
    return [
      ...choices.lanes.map((choice) =>
        pick(
          `lane:${choice.lane.id}`,
          'coordinator-crown-points',
          choice.lane.name,
          () => run({ do: 'add', lane: choice.lane.id, chat }),
          choice.lead === null ? undefined : ink.mainCrown,
        ),
      ),
      ...(choices.loose ? [pick('loose', 'message-circle', LaneCopy.noProject, () => run({ do: 'loose', chat }))] : []),
      ...(choices.own ? [pick('own', 'layout-columns', LaneCopy.ownLane, () => run({ do: 'own', chat }))] : []),
      pick('new', 'plus', LaneCopy.newLane, () => setPage('name')),
    ];
  };

  const listed = page !== 'lane' && movable;
  return (
    <Sheet
      visible={open && at !== null}
      onClose={onClose}
      title={listed || lane === null ? LaneCopy.moveToLane : lane.lane.name}
      subtitle={
        listed || lane === null
          ? LaneCopy.onlyItsPlace
          : facts?.space == null
            ? LaneCopy.lane
            : LaneCopy.laneIn(facts.space)
      }
      {...(listed && lane !== null ? { onBack: () => setPage('lane') } : {})}
    >
      <ScrollView style={styles.body}>
        {listed || lane === null ? moves() : details()}
        {!listed && lane !== null && movable
          ? pick('move', 'switch-horizontal', LaneCopy.moveChat, () => setPage('move'))
          : null}
      </ScrollView>
      {page === 'name' && session !== null ? (
        <LaneNameDialog
          renames={undefined}
          moves={sessionTitle(session)}
          onCancel={() => setPage('move')}
          onName={(name) =>
            run({ do: 'new', name, chat: session.globalRef, space: spaceOfNewLane(facts?.spaceId ?? '') })
          }
        />
      ) : null}
    </Sheet>
  );
}

type LaneFacts = {
  space: string | null;
  spaceId: string;
  projects: string[];
  chats: GhostexSession[];
  threads: GhostexSession[];
  computers: string[];
};

function laneFacts({ shown, lane }: ChatLane): LaneFacts | null {
  if (lane === null) return null;
  const { summary, origins } = shown.list;
  const rows = summary.sessions.filter((session) => session.projectId === lane.lane.id);
  const crowned = lane.lead !== null && !isOneChat(lane) ? lane.lead : null;
  const others = rows.filter((session) => session !== crowned);
  const ids = new Set(rows.map((session) => origins.get(session)?.machineId ?? ''));
  const { facts } = useComputerIconsStore.getState();
  const space = orderedSpaces(summary.sidebarSpaces).find(({ memberProjectIds }) =>
    memberProjectIds.includes(lane.lane.id),
  );
  return {
    space: space?.name ?? null,
    spaceId: space?.spaceId ?? '',
    projects: lane.lane.projects.map((project) => project.label).filter((label) => label.length > 0),
    chats: others.filter((session) => !isThread(session)),
    threads: others.filter(isThread),
    computers: [...ids]
      .filter((id) => id.length > 0)
      .map((id) => computerShortName(machineNameById(id), facts[id]?.shortName)),
  };
}

/** Under another chat of its lane (a link to one elsewhere is not in this list). */
function isThread(session: GhostexSession): boolean {
  return session.coordinatorSessionId.length > 0 || session.leadSessionId.length > 0;
}

/** What is going on among `sessions`, the waiting ones first. */
function stateOf(sessions: readonly GhostexSession[], capabilities: Parameters<typeof countSectionSessions>[1]): string {
  const counts = countSectionSessions(sessions, capabilities);
  const waiting = counts.questionCount + counts.approvalCount + counts.attentionCount;
  if (waiting > 0) return LaneCopy.waiting(waiting);
  return counts.workingCount > 0 ? LaneCopy.working(counts.workingCount) : '';
}
