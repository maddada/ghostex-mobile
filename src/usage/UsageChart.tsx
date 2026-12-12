/**
 * Cost and Tokens' chart: one line per chosen agent over the period's buckets, in the computer's agent colours.
 * Touch only: press and drag along it to read a bucket (a line and a readout follow the finger); the readout stays
 * after the finger lifts until the next touch elsewhere (`onClearRef`) or a scroll. A mostly vertical drag that starts
 * on it still scrolls the page.
 */

import { useMemo, useRef, useState, type MutableRefObject } from 'react';
import { PanResponder, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Line, Polyline } from 'react-native-svg';

import { UsageCopy } from '../copy';
import { useAppearance, type Appearance } from '../theme/useAppearance';
import { GhostexRadii } from '../theme/palette';

import { bucketLabel, figure, sumValue, type CostView, type UsageAgentInfo, type UsageMetric } from './costSummary';

const HEIGHT = 150;
const READOUT_WIDTH = 132;

/** An agent's line colour, as its computer sent it (`UsageAgentInfo.color`); an agent with none takes `muted`. */
export function agentLineColor(agent: UsageAgentInfo, light: boolean, muted: string): string {
  if (agent.color === null) return muted;
  return light ? agent.color.light : agent.color.dark;
}

export default function UsageChart({
  view,
  metric,
  touchedRef,
  selected,
  onSelect,
}: {
  view: CostView;
  metric: UsageMetric;
  /** Set while a touch starts on the chart, so the page's touch handler keeps the readout. */
  touchedRef: MutableRefObject<boolean>;
  selected: number | null;
  onSelect: (slot: number | null) => void;
}) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const [width, setWidth] = useState(0);
  const slots = view.buckets.length;
  const series = view.agents.map((row) => ({
    agent: row.agent,
    values: row.perBucket.map((s) => sumValue(s, metric)),
  }));
  const max = Math.max(0, ...series.flatMap((s) => s.values)) * 1.08 || 1;
  const x = (slot: number) => (slots <= 1 ? width / 2 : (slot * width) / (slots - 1));
  const y = (value: number) => HEIGHT - (value / max) * (HEIGHT - 8) - 2;
  const slotAt = (at: number) => {
    if (slots === 0 || width === 0) return null;
    const ratio = Math.min(1, Math.max(0, at / width));
    return Math.round(ratio * (slots - 1));
  };
  // Where the finger came down on the chart; the drag adds to it.
  const start = useRef(0);
  const pick = useRef(onSelect);
  pick.current = onSelect;
  const slotAtRef = useRef(slotAt);
  slotAtRef.current = slotAt;
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (event) => {
          start.current = event.nativeEvent.locationX;
          pick.current(slotAtRef.current(start.current));
        },
        onPanResponderMove: (_event, gesture) => pick.current(slotAtRef.current(start.current + gesture.dx)),
        // A drag that is mostly up or down is the page's scroll.
        onPanResponderTerminationRequest: (_event, gesture) =>
          Math.abs(gesture.dy) > 12 && Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.5,
      }),
    [],
  );
  const shown = selected !== null && selected < slots ? selected : null;
  const readoutLeft =
    shown === null ? 0 : Math.min(Math.max(0, x(shown) - READOUT_WIDTH / 2), Math.max(0, width - READOUT_WIDTH));
  const grid = [0, 1, 2, 3].map((i) => 2 + (i * (HEIGHT - 8)) / 3);
  return (
    <View
      style={styles.chart}
      onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
      onTouchStart={() => {
        touchedRef.current = true;
      }}
      accessibilityLabel={UsageCopy.chartLabel}
      {...responder.panHandlers}
    >
      {width > 0 ? (
        <Svg width={width} height={HEIGHT}>
          {grid.map((gy) => (
            <Line key={gy} x1={0} x2={width} y1={gy} y2={gy} stroke={appearance.border} strokeWidth={1} />
          ))}
          {series.map((s) => (
            <Polyline
              key={s.agent.id}
              points={s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}
              fill="none"
              stroke={agentLineColor(s.agent, appearance.light, appearance.muted)}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
          {shown !== null ? (
            <>
              <Line x1={x(shown)} x2={x(shown)} y1={0} y2={HEIGHT} stroke={appearance.muted} strokeWidth={1} />
              {series.map((s) => (
                <Circle
                  key={s.agent.id}
                  cx={x(shown)}
                  cy={y(s.values[shown] ?? 0)}
                  r={4}
                  fill={agentLineColor(s.agent, appearance.light, appearance.muted)}
                  stroke={appearance.card}
                  strokeWidth={2}
                />
              ))}
            </>
          ) : null}
        </Svg>
      ) : null}
      {shown !== null ? (
        <View pointerEvents="none" style={[styles.readout, { left: readoutLeft }]}>
          <Text style={styles.readoutTitle}>{bucketLabel(view.buckets[shown] ?? '')}</Text>
          {series.map((s) => (
            <View key={s.agent.id} style={styles.readoutRow}>
              <View
                style={[styles.dot, { backgroundColor: agentLineColor(s.agent, appearance.light, appearance.muted) }]}
              />
              <Text style={styles.readoutName}>{s.agent.name}</Text>
              <Text style={styles.readoutValue}>{figure(s.values[shown] ?? 0, metric)}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const createStyles = (appearance: Appearance) =>
  StyleSheet.create({
    chart: { height: HEIGHT },
    readout: {
      position: 'absolute',
      top: 4,
      width: READOUT_WIDTH,
      padding: 8,
      gap: 3,
      borderRadius: GhostexRadii.card,
      backgroundColor: appearance.cardActive,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: appearance.border,
    },
    readoutTitle: { color: appearance.foreground, fontSize: 12, fontWeight: '700' },
    readoutRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    dot: { width: 7, height: 7, borderRadius: 4 },
    readoutName: { flex: 1, color: appearance.foreground, fontSize: 12 },
    readoutValue: { color: appearance.foreground, fontSize: 12, fontWeight: '700' },
  });
