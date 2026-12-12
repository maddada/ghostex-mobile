/**
 * Cost or tokens by type: one bar split into cache read, output, cache write and input in four greys, with each
 * type's share under it (the computer's `render_by_type`; greys, not colours, as the computer draws them).
 */

import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { UsageCopy } from '../copy';
import { useAppearance, type Appearance } from '../theme/useAppearance';

import { share, type TypeKey } from './costSummary';

const DARK_GREYS = ['#ededed', '#a8a8a8', '#6e6e6e', '#454545'];
const LIGHT_GREYS = ['#1f1f1f', '#555555', '#8a8a8a', '#bdbdbd'];

export default function TypeBar({ parts }: { parts: readonly [TypeKey, number][] }) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const greys = appearance.light ? LIGHT_GREYS : DARK_GREYS;
  const whole = parts.reduce((total, [, value]) => total + value, 0);
  return (
    <View style={styles.wrap}>
      <View style={styles.bar}>
        {whole > 0
          ? parts.map(([key, value], i) =>
              value > 0 ? <View key={key} style={{ flex: value, backgroundColor: greys[i] }} /> : null,
            )
          : null}
      </View>
      <View style={styles.keys}>
        {parts.map(([key, value], i) => (
          <View key={key} style={styles.key}>
            <View style={[styles.square, { backgroundColor: greys[i] }]} />
            <Text style={styles.keyLabel}>
              {UsageCopy.type[key]} {share(value, whole)}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const createStyles = (appearance: Appearance) =>
  StyleSheet.create({
    wrap: { gap: 6 },
    bar: {
      height: 8,
      flexDirection: 'row',
      gap: 2,
      borderRadius: 4,
      overflow: 'hidden',
      backgroundColor: appearance.control,
    },
    keys: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 4 },
    key: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    square: { width: 8, height: 8, borderRadius: 2 },
    keyLabel: { color: appearance.muted, fontSize: 12 },
  });
