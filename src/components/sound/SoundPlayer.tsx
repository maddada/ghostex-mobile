/**
 * The one player of a sound on the phone, for a sound an agent made or links and wherever else a sound shows: Play, the
 * name over the line to drag, the position, the length and Download. Desktop: apps/desktop/src/app/sound_player/look.rs.
 */

import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { Path, Svg } from 'react-native-svg';

import { SoundCopy } from '../../copy/player';
import { DownloadButton } from '../common/DownloadButton';
import { colorWithOpacity } from '../../theme/palette';
import { pressSound, seekSound, useSoundStage, type SoundSource } from './soundStage';

/** The player's colours, from the surface it is on. */
export type SoundLook = {
  fill: string;
  border: string;
  foreground: string;
  muted: string;
  /** The Play button and the played part of the line. */
  accent: string;
  onAccent: string;
  error: string;
  /** Off where the name already stands beside the player. */
  showsName?: boolean;
};

/** How much of `muted` the not yet played part of the line shows, in percent. */
const UNPLAYED = 45;

/** `0:07`, `12:30`, `1:02:03`. */
export function soundClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const pad = (part: number): string => String(part).padStart(2, '0');
  const minutes = Math.floor(whole / 60);
  return minutes < 60
    ? `${minutes}:${pad(whole % 60)}`
    : `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(whole % 60)}`;
}

export function SoundPlayer({ source, look }: { source: SoundSource; look: SoundLook }) {
  const current = useSoundStage((stage) => (stage.current?.key === source.key ? stage.current : null));
  const learned = useSoundStage((stage) => stage.lengths[source.key]);
  const failure = useSoundStage((stage) => stage.failures[source.key]);
  const phase = current?.phase ?? 'still';
  const length = learned ?? (source.lengthMs === undefined ? undefined : source.lengthMs / 1000);
  const [dragged, setDragged] = useState<number | null>(null);
  const width = useRef(0);
  const live = useRef({ source, length });
  live.current = { source, length };

  const drag = useMemo(() => {
    let from = 0;
    const part = (x: number): number => (width.current <= 0 ? 0 : Math.min(1, Math.max(0, x / width.current)));
    return PanResponder.create({
      onStartShouldSetPanResponder: () => live.current.length !== undefined,
      onMoveShouldSetPanResponder: () => live.current.length !== undefined,
      // The transcript's scroll does not take the line back once it is held.
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        from = event.nativeEvent.locationX;
        setDragged(part(from));
      },
      onPanResponderMove: (_event, gesture) => setDragged(part(from + gesture.dx)),
      onPanResponderRelease: (_event, gesture) => {
        setDragged(null);
        const { source: now, length: whole } = live.current;
        if (whole !== undefined) seekSound(now, part(from + gesture.dx) * whole);
      },
      onPanResponderTerminate: () => setDragged(null),
    });
  }, []);

  const position = dragged !== null && length !== undefined ? dragged * length : (current?.position ?? 0);
  const done = length === undefined || length <= 0 ? 0 : Math.min(1, position / length);
  const label =
    phase === 'playing'
      ? SoundCopy.pause
      : phase === 'paused'
        ? SoundCopy.resume
        : phase === 'loading'
          ? SoundCopy.cancel
          : SoundCopy.play;
  const times =
    phase === 'still' && dragged === null
      ? length === undefined
        ? ''
        : soundClock(length)
      : length === undefined
        ? soundClock(position)
        : `${soundClock(position)} / ${soundClock(length)}`;
  return (
    <View style={[styles.box, { backgroundColor: look.fill, borderColor: look.border }]}>
      <View style={styles.row}>
        <Pressable
          onPress={() => pressSound(source)}
          hitSlop={8}
          style={[styles.button, { backgroundColor: look.accent }]}
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${source.name}`}
        >
          {phase === 'loading' ? (
            <ActivityIndicator size="small" color={look.onAccent} />
          ) : (
            <Svg width={16} height={16} viewBox="0 0 24 24" fill={look.onAccent}>
              {phase === 'playing' ? (
                <Path d="M6 4h4v16h-4z M14 4h4v16h-4z" />
              ) : (
                <Path d="M7 4v16l13 -8z" />
              )}
            </Svg>
          )}
        </Pressable>
        <View style={styles.middle}>
          <View style={styles.names}>
            {look.showsName === false ? (
              <View style={styles.name} />
            ) : (
              <Text style={[styles.name, { color: look.foreground }]} numberOfLines={1} ellipsizeMode="middle">
                {source.name}
              </Text>
            )}
            <Text style={[styles.times, { color: look.muted }]}>{times}</Text>
          </View>
          <View
            style={styles.touch}
            onLayout={(event) => {
              width.current = event.nativeEvent.layout.width;
            }}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={SoundCopy.position}
            accessibilityValue={{ text: times }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={(event) => {
              if (length === undefined) return;
              const step = event.nativeEvent.actionName === 'increment' ? 5 : -5;
              seekSound(source, Math.min(length, Math.max(0, position + step)));
            }}
            {...drag.panHandlers}
          >
            <View pointerEvents="none" style={[styles.line, { backgroundColor: colorWithOpacity(look.muted, UNPLAYED) }]}>
              <View style={[styles.line, { width: `${done * 100}%`, backgroundColor: look.accent }]} />
            </View>
            {phase !== 'still' || dragged !== null ? (
              <View pointerEvents="none" style={[styles.knob, { left: `${done * 100}%`, backgroundColor: look.accent }]} />
            ) : null}
          </View>
        </View>
        {source.download !== undefined ? <DownloadButton download={source.download} color={look.muted} /> : null}
      </View>
      {failure !== undefined ? (
        <Text style={[styles.failure, { color: look.error }]}>
          {failure === 'gone' ? SoundCopy.gone : SoundCopy.unreadable}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    width: '100%',
    maxWidth: 420,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    gap: 6,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  button: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  middle: { flex: 1, minWidth: 0 },
  names: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flex: 1, fontSize: 13, lineHeight: 18 },
  times: { fontSize: 12, lineHeight: 18, fontVariant: ['tabular-nums'] },
  touch: { height: 20, justifyContent: 'center' },
  line: { height: 3, borderRadius: 2 },
  knob: { position: 'absolute', width: 11, height: 11, marginLeft: -5.5, borderRadius: 6 },
  failure: { fontSize: 12, lineHeight: 16 },
});
