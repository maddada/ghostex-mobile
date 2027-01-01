/** Whose chat is open in Gx Air: the face and the name over it, which open its details (AirDetails.tsx). */

import { useMemo, type ReactElement } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import GbotFace from '../components/sessions/GbotFace';
import { airChatOwner, buildAirList } from '../contract/airList';
import { CHIEF_LABEL } from '../contract/chief';
import { gbotColorHex, gbotMainSession } from '../contract/gbots';
import { GxAirCopy } from '../copy/gxAir';
import { useInventoryStore } from '../inventory/store';
import { ChatFace, GX_AI_COLOR, GxAiFace, ProjectFace, ghostColor } from './faces';

export type AirOwner = {
  name: string;
  /** Null for a chat of no project in the list, such as a helper's. */
  face: ((size: number, ink: string, behind: string) => ReactElement) | null;
  /** The ghost's colour, which the round talk button has too. */
  color: string | null;
};

/** `on`: Gx Air shows; without it nothing is worked out. */
export function useAirOwner(on: boolean, machineId: string | null, sessionId: string | null): AirOwner | null {
  const summary = useInventoryStore((state) =>
    on && machineId !== null ? (state.inventoriesByMachineId[machineId]?.summary ?? null) : null,
  );
  return useMemo(() => {
    if (summary === null || machineId === null || sessionId === null) return null;
    const session = summary.sessions.find((entry) => entry.sessionId === sessionId);
    if (session?.isChief === true) {
      return {
        name: CHIEF_LABEL,
        color: GX_AI_COLOR,
        face: (size, ink, behind) => <GxAiFace ink={ink} behind={behind} size={size} />,
      };
    }
    const bot = summary.projects.find((project) => project.projectId === session?.projectId)?.gbotsBot;
    if (session !== undefined && bot !== undefined) {
      const color = gbotColorHex(bot.color, bot.colorHex);
      return {
        name: gbotMainSession(summary, bot.id) === session ? bot.name : session.displayTitle,
        color,
        face: (size) => (
          <GbotFace face={bot.face} picture={bot.picture} color={color} paused={bot.paused === true} size={size} />
        ),
      };
    }
    const sources = [{ machineId, machineName: '', connected: true, summary }];
    const list = buildAirList(sources, { nowMs: 0, selectedSessionKey: null, archiveAfterDays: null });
    const owner = airChatOwner(list, `${machineId}:${sessionId}`);
    if (owner === null) return session === undefined ? null : { name: session.displayTitle, face: null, color: null };
    const { project, chat } = owner;
    const big = summary.gxAirShowBig ?? 'ghost';
    // The main coordinator stands for its project, so it goes by the project's name.
    const isMain = project.main?.key === chat.key;
    return {
      name: isMain ? project.title : chat.title,
      color: ghostColor(project),
      face: isMain
        ? (size, _ink, behind) => <ProjectFace project={project} big={big} behind={behind} size={size} />
        : (size) => <ChatFace project={project} sessionId={sessionId} size={size} />,
    };
  }, [summary, machineId, sessionId]);
}

export function AirChatHeader({
  owner,
  fallbackName,
  ink,
  behind,
  onPress,
}: {
  owner: AirOwner | null;
  /** Until its computer's list has the chat. */
  fallbackName: string;
  ink: string;
  behind: string;
  onPress: () => void;
}) {
  const name = owner?.name ?? fallbackName;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityHint={GxAirCopy.detailsHint}
      onPress={onPress}
      style={({ pressed }) => [styles.header, pressed ? styles.pressed : null]}
    >
      {owner?.face == null ? null : <View style={styles.face}>{owner.face(28, ink, behind)}</View>}
      <Text style={[styles.name, { color: ink }]} numberOfLines={1}>
        {name}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 44,
    paddingHorizontal: 6,
  },
  pressed: { opacity: 0.6 },
  // Room for the small one of the two, which stands out at the bottom right.
  face: { marginRight: 4 },
  name: { flexShrink: 1, fontSize: 17, fontWeight: '600' },
});
