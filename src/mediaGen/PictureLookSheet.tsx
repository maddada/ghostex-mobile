/** The sheet with a picture's shape and how many to make. */

import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import BottomSheet from '../components/common/BottomSheet';
import { useSheetMount } from '../components/common/useSheetMount';
import { DialogTitle } from '../components/common/dialog/DialogParts';
import WideSwitch from '../components/common/WideSwitch';
import { MediaGenCopy } from '../copy/mediaGen';
import { useAppearance, type Appearance } from '../theme/useAppearance';

/** `shape` is what the models are asked for, `null` when the model decides. */
export type PictureLook = { shape: string | null; count: number };

/** A shape, the key of its name, and how it is drawn. */
const SHAPES = [
  [null, 'anyShape', 24, 24],
  ['1:1', 'square', 24, 24],
  ['16:9', 'wide', 32, 18],
  ['9:16', 'tall', 18, 32],
  ['4:3', 'photo', 28, 21],
  ['3:4', 'portrait', 21, 28],
] as const;
const COUNTS = [1, 2, 3, 4];

/** "Wide · 2". */
export function pictureLookWords(look: PictureLook): string {
  const name = SHAPES.find(([shape]) => shape === look.shape)?.[1] ?? 'anyShape';
  return `${MediaGenCopy[name]} · ${look.count}`;
}

/** A shape's outline inside a square of `size`; dashed when the model decides. */
export function ShapeMark({ shape, size, color }: { shape: string | null; size: number; color: string }) {
  const [, , width, height] = SHAPES.find(([key]) => key === shape) ?? SHAPES[0];
  const scale = size / 32;
  return (
    <View
      style={{
        width: width * scale,
        height: height * scale,
        borderRadius: 4 * scale,
        borderWidth: 1.5,
        borderStyle: shape === null ? 'dashed' : 'solid',
        borderColor: color,
      }}
    />
  );
}

export default function PictureLookSheet(props: {
  visible: boolean;
  onClose: () => void;
  look: PictureLook;
  onLook: (look: PictureLook) => void;
}) {
  const { mounted, done } = useSheetMount(props.visible);
  if (!mounted) return null;
  return <PictureLookSheetBody {...props} onClosed={done} />;
}

function PictureLookSheetBody({
  visible,
  onClose,
  onClosed,
  look,
  onLook,
}: {
  visible: boolean;
  onClose: () => void;
  onClosed: () => void;
  look: PictureLook;
  onLook: (look: PictureLook) => void;
}) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <DialogTitle>{MediaGenCopy.shape}</DialogTitle>
      <View style={styles.shapes}>
        {SHAPES.map(([shape, name]) => {
          const on = shape === look.shape;
          return (
            <Pressable
              key={name}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => onLook({ ...look, shape })}
              style={({ pressed }) => [styles.shape, (on || pressed) && styles.shapeOn]}
            >
              <View style={styles.markRoom}>
                <ShapeMark shape={shape} size={32} color={on ? appearance.foreground : appearance.muted} />
              </View>
              <Text style={styles.name} numberOfLines={1}>
                {MediaGenCopy[name]}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={styles.heading}>{MediaGenCopy.howMany}</Text>
      <WideSwitch
        accessibilityLabel={MediaGenCopy.howMany}
        items={COUNTS.map((count) => ({ key: String(count), label: String(count) }))}
        selected={String(look.count)}
        onSelect={(count) => onLook({ ...look, count: Number(count) })}
      />
    </BottomSheet>
  );
}

const createStyles = (appearance: Appearance) =>
  StyleSheet.create({
    shapes: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 14 },
    shape: { width: '31.8%', height: 84, alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 12 },
    shapeOn: { backgroundColor: appearance.neutralFill },
    markRoom: { height: 32, justifyContent: 'center' },
    name: { color: appearance.foreground, fontSize: 14 },
    heading: {
      color: appearance.muted,
      fontSize: 13,
      fontWeight: '600',
      marginTop: 18,
      marginBottom: 8,
      marginHorizontal: 4,
    },
  });
