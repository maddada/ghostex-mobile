/**
 * How the Sessions page's rows look while their computer can't be reached (machines/awayComputers.ts): dim, and nothing
 * else. A row still opens its chat as it was last read, and its menu's top names the computer and opens the card about
 * it (screens/sessions-screen/AwayCard.tsx).
 */

import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Easing, type ViewStyle } from 'react-native';
import { create } from 'zustand';

import { MachineNoticeCopy } from '../../copy';
import { useAwayComputersStore } from '../../machines/awayComputers';
import { useMachinesStore } from '../../machines/store';
import { machineShortName } from './machineNotice';

/** Clearly behind the live chats, and still easy to read: 4.6 to 1 on both appearances. */
const DIM = 0.65;
const FADE_MS = 250;

/** The computer the card is open about; null while it is closed. */
export const useAwayCardStore = create<{ machineId: string | null }>(() => ({ machineId: null }));

/** Whether a chat's computer can't be reached, so what its row says is old. */
export const useAway = (machineId: string | undefined): boolean =>
  useAwayComputersStore((state) => machineId !== undefined && state.away[machineId] !== undefined);

/** A row's opacity: 1, fading to `DIM` while its computer is away. */
export function useAwayOpacity(away: boolean): Animated.Value {
  const opacity = useRef<Animated.Value | null>(null);
  opacity.current ??= new Animated.Value(away ? DIM : 1);
  const drawn = useRef(away);
  useEffect(() => {
    if (drawn.current === away) return;
    drawn.current = away;
    Animated.timing(opacity.current!, {
      toValue: away ? DIM : 1,
      duration: FADE_MS,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [away]);
  return opacity.current;
}

/** A row drawn elsewhere, dimmed as a chat of the list is. */
export function AwayDim({
  machineId,
  style,
  children,
}: {
  machineId: string | undefined;
  style?: ViewStyle;
  children: ReactNode;
}) {
  const opacity = useAwayOpacity(useAway(machineId));
  return <Animated.View style={[style, { opacity }]}>{children}</Animated.View>;
}

export function useCannotReach(machineId: string): string {
  const record = useMachinesStore((state) => state.machines.find((machine) => machine.id === machineId));
  return record === undefined ? '' : MachineNoticeCopy.cannotReach(machineShortName(record));
}

/** "Can't reach Studio" as VoiceOver's and TalkBack's value for a dim row; undefined while the computer answers. */
export function useAwayValue(machineId: string | undefined, away: boolean): { text: string } | undefined {
  const text = useCannotReach(machineId ?? '');
  return away ? { text } : undefined;
}

/** Whether every one of these computers can't be reached: those a project's chats run on. */
export const useAllAway = (machineIds: readonly string[]): boolean =>
  useAwayComputersStore(
    (state) => machineIds.length > 0 && machineIds.every((machineId) => state.away[machineId] !== undefined),
  );
