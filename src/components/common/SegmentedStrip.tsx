/**
 * The phone's single-select "pick exactly one of N" strip: one bordered group of segments, the
 * selected one filled, scrolled sideways when it is wider than the screen (the desktop's
 * `modal_bordered_segmented_control`, which the Beads view scrolls in a narrow panel). Each segment
 * may carry a count after its label. The picked segment is scrolled into view. With `fadeInto` the ends that go on
 * fade out, so a row wider than its place shows that there is more.
 */

import { useEffect, useId, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';

import { Masked } from '../../broadcast/Masked';
import { themedStyles } from '../../chat/native/transcript/theme';
import { HorizontalFade } from '../../chat/native/transcript/verticalFade';

export type SegmentedStripItem<K extends string> = { key: K; label: string; count?: number };

export default function SegmentedStrip<K extends string>({
  items,
  selected,
  onSelect,
  accessibilityLabel,
  dense = false,
  side = 12,
  fadeInto,
}: {
  items: readonly SegmentedStripItem<K>[];
  selected: K;
  onSelect: (key: K) => void;
  accessibilityLabel: string;
  /** Narrower segments, so four short ones fit a phone's width. */
  dense?: boolean;
  /** The room before the first segment and after the last one. */
  side?: number;
  /** What the strip stands on: its ends fade into this colour while there is more on that side. */
  fadeInto?: string;
}) {
  const styles = useStyles();
  const scroll = useRef<ScrollViewInstance | null>(null);
  const offsets = useRef(new Map<string, number>());
  const id = useId();
  const [width, setWidth] = useState(0);
  const [content, setContent] = useState(0);
  const [at, setAt] = useState(0);
  useEffect(() => {
    const x = offsets.current.get(selected);
    if (x !== undefined) scroll.current?.scrollTo({ x: Math.max(0, x - FADE_WIDTH), animated: true });
  }, [selected]);
  const strip = (
    <ScrollView
      ref={scroll}
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: side }}
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      {...(fadeInto === undefined
        ? {}
        : {
            scrollEventThrottle: 16,
            onScroll: (event) => setAt(event.nativeEvent.contentOffset.x),
            onLayout: (event) => setWidth(event.nativeEvent.layout.width),
            onContentSizeChange: setContent,
          })}
    >
      <View style={styles.group}>
        {items.map((item, index) => {
          const on = item.key === selected;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              onLayout={(event) => offsets.current.set(item.key, event.nativeEvent.layout.x)}
              onPress={() => onSelect(item.key)}
              style={({ pressed }) => [
                styles.segment,
                dense && styles.dense,
                index > 0 && styles.divided,
                on && styles.selected,
                pressed && !on && styles.pressed,
              ]}
            >
              <Text style={[styles.label, on && styles.labelOn]}>
                <Masked text={item.label} />
              </Text>
              {item.count !== undefined ? <Text style={styles.count}>{item.count}</Text> : null}
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
  if (fadeInto === undefined) return strip;
  return (
    <View>
      {strip}
      {at > 0.5 ? (
        <HorizontalFade id={`${id}-left`} color={fadeInto} from={1} to={0} style={[styles.fade, styles.left]} />
      ) : null}
      {width > 0 && at < content - width - 0.5 ? (
        <HorizontalFade id={`${id}-right`} color={fadeInto} from={0} to={1} style={[styles.fade, styles.right]} />
      ) : null}
    </View>
  );
}

const FADE_WIDTH = 28;

const useStyles = themedStyles((t) => ({
  fade: { position: 'absolute', top: 0, bottom: 0, width: FADE_WIDTH },
  left: { left: 0 },
  right: { right: 0 },
  group: {
    flexDirection: 'row',
    borderRadius: 9,
    borderWidth: 1,
    borderColor: t.controlBorder,
    overflow: 'hidden',
  },
  segment: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, paddingHorizontal: 12 },
  dense: { gap: 5, paddingHorizontal: 9 },
  divided: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: t.controlBorder },
  selected: { backgroundColor: t.selectedFill },
  pressed: { backgroundColor: t.pressedFill },
  label: { color: t.muted, fontSize: 13.5, fontWeight: '500' },
  labelOn: { color: t.foreground },
  count: { color: t.muted, fontSize: 12.5 },
}));
